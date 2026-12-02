// Almacén del motor de sincronización (proceso principal). Contrato:
// microservices/PLAN-OFFLINE-ESCRITORIO-MOVIL.md §2-§4. Base propia, separada de tesoro_offline.db:
// ninguna ruta de limpieza de esa base (logout, 401, «Limpiar caché») llega hasta aquí.
//
// El renderer sólo cruza `sync:llamar`; las reglas del I1 se aplican en este archivo para que un
// renderer con un bug no pueda saltárselas.

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const ESQUEMA = `
  CREATE TABLE IF NOT EXISTS operaciones (
    secuencia INTEGER PRIMARY KEY AUTOINCREMENT,
    op_id TEXT NOT NULL UNIQUE,
    usuario_id TEXT,
    caso_id TEXT,
    estado TEXT NOT NULL,
    sello TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_usuario ON operaciones(usuario_id);
  CREATE INDEX IF NOT EXISTS idx_ops_caso ON operaciones(caso_id);
  CREATE TABLE IF NOT EXISTS archivos_ref (op_id TEXT NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY (op_id, sha256));
  CREATE INDEX IF NOT EXISTS idx_ref_sha ON archivos_ref(sha256);
  CREATE TABLE IF NOT EXISTS archivos (
    sha256 TEXT PRIMARY KEY, bytes INTEGER NOT NULL, tipo TEXT NOT NULL, origen TEXT NOT NULL, caso_id TEXT,
    creado_ms INTEGER NOT NULL, subido_ms INTEGER, visto_ms INTEGER, ultimo_uso_ms INTEGER NOT NULL, obsoleto INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS kv (clave TEXT PRIMARY KEY, sello TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS lectura (
    usuario TEXT NOT NULL, conjunto TEXT NOT NULL, entidad TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
    caso_id TEXT, generacion INTEGER NOT NULL, recibido_ms INTEGER NOT NULL, sello TEXT NOT NULL,
    PRIMARY KEY (usuario, entidad, id)
  );
  CREATE INDEX IF NOT EXISTS idx_lectura_conjunto ON lectura(usuario, conjunto);
  CREATE INDEX IF NOT EXISTS idx_lectura_caso ON lectura(usuario, caso_id);
`;

// Llaves AES-256 envueltas por safeStorage (DPAPI en Windows). Nunca se sobrescribe una llave: si la
// vigente no se puede abrir (cambio de clave de Windows, perfil restaurado) se agrega otra. Lo sellado
// con la vieja queda como ilegible y se conserva, por si la llave vuelve a abrirse.
function crearCifrador({ safeStorage, dir }) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Este equipo no ofrece cifrado del sistema: no se guarda información sensible sin cifrar');
  }
  const ruta = path.join(dir, 'tuapo_sync_llaves.json');
  let envueltas = {};
  if (fs.existsSync(ruta)) envueltas = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  const abiertas = new Map();
  for (const [kid, b64] of Object.entries(envueltas)) {
    try { abiertas.set(kid, Buffer.from(safeStorage.decryptString(Buffer.from(b64, 'base64')), 'base64')); } catch { /* se conserva */ }
  }
  let vigente = Object.keys(envueltas).reverse().find(k => abiertas.has(k));
  if (!vigente) {
    vigente = `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
    const llave = crypto.randomBytes(32);
    envueltas[vigente] = safeStorage.encryptString(llave.toString('base64')).toString('base64');
    abiertas.set(vigente, llave);
    escribirAtomico(ruta, Buffer.from(JSON.stringify(envueltas)));
  }
  return {
    cifrar(claro, aad) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', abiertas.get(vigente), iv);
      c.setAAD(Buffer.from(aad));
      const ct = Buffer.concat([c.update(claro), c.final()]);
      return Buffer.concat([Buffer.from(`v1.${vigente}.`), iv, c.getAuthTag(), ct]);
    },
    descifrar(sello, aad) {
      const b = Buffer.from(sello);
      const fin = b.indexOf(0x2e, 3);
      const kid = b.subarray(3, fin).toString();
      const llave = abiertas.get(kid);
      if (!llave) throw new Error(`Falta la llave ${kid}`);
      const iv = b.subarray(fin + 1, fin + 13);
      const tag = b.subarray(fin + 13, fin + 29);
      const d = crypto.createDecipheriv('aes-256-gcm', llave, iv);
      d.setAAD(Buffer.from(aad));
      d.setAuthTag(tag);
      return Buffer.concat([d.update(b.subarray(fin + 29)), d.final()]);
    },
  };
}

function escribirAtomico(ruta, datos) {
  const tmp = `${ruta}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, datos);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, ruta);
}

function esBorradoServidor(op) {
  return ['D', 'DELETE', 'BORRAR', 'TOMBSTONE'].includes(String(op).toUpperCase());
}

function casoDeCambio(c) {
  const v = c.datos && c.datos.caso_id;
  // El servidor devuelve en `caso_id` el id local con que nació el caso; las hijas traen el mismo.
  if (c.entidad === 'caso' || c.entidad === 'proceso') return v === null || v === undefined ? c.id : String(v);
  return v === null || v === undefined ? null : String(v);
}

const SHA_VALIDO = /^[0-9a-f]{64}$/;

// `bd` expone run/get/all/exec con promesas: sqlite3 en la app, node:sqlite en las pruebas.
function crearMotor({ bd, cifrador, dirArchivos, medirEspacio }) {
  let cola = Promise.resolve();
  const serial = (trabajo) => {
    const r = cola.then(trabajo, trabajo);
    cola = r.catch(() => undefined);
    return r;
  };
  const enTransaccion = async (trabajo) => {
    await bd.exec('BEGIN IMMEDIATE');
    try {
      const r = await trabajo();
      await bd.exec('COMMIT');
      return r;
    } catch (e) {
      try { await bd.exec('ROLLBACK'); } catch { /* ya revertida */ }
      throw e;
    }
  };
  const sellar = (valor, aad) => cifrador.cifrar(Buffer.from(JSON.stringify(valor)), aad).toString('base64');
  const abrirSello = (sello, aad) => JSON.parse(cifrador.descifrar(Buffer.from(sello, 'base64'), aad).toString());
  const rutaArchivo = (sha) => {
    if (!SHA_VALIDO.test(sha)) throw new Error('sha256 inválido');
    return path.join(dirArchivos, `${sha}.enc`);
  };

  let ilegibles = 0;

  const leerOps = async (where, params) => {
    const filas = await bd.all(`SELECT secuencia, op_id, sello FROM operaciones ${where} ORDER BY secuencia`, params);
    const ops = [];
    for (const f of filas) {
      try { ops.push({ ...abrirSello(f.sello, `op:${f.op_id}`), secuencia: f.secuencia }); } catch { /* cuenta en ilegibles */ }
    }
    return ops;
  };
  const filaArchivo = (f) => f && ({ ...f, obsoleto: !!f.obsoleto });

  const metodos = {
    async abrir() {
      await bd.exec(ESQUEMA);
      fs.mkdirSync(dirArchivos, { recursive: true });
      let recuperadas = 0;
      await enTransaccion(async () => {
        for (const f of await bd.all(`SELECT op_id, sello FROM operaciones WHERE estado = 'ENVIANDO'`, [])) {
          const aad = `op:${f.op_id}`;
          try {
            const op = abrirSello(f.sello, aad);
            op.estado = 'PENDIENTE';
            await bd.run(`UPDATE operaciones SET estado = 'PENDIENTE', sello = ? WHERE op_id = ?`, [sellar(op, aad), f.op_id]);
            recuperadas++;
          } catch {
            // Ilegible: sólo cambia la columna visible; el sello se conserva intacto.
            await bd.run(`UPDATE operaciones SET estado = 'PENDIENTE' WHERE op_id = ?`, [f.op_id]);
          }
        }
      });
      ilegibles = 0;
      for (const f of await bd.all('SELECT op_id, sello FROM operaciones', [])) {
        try { abrirSello(f.sello, `op:${f.op_id}`); } catch { ilegibles++; }
      }
      return { recuperadas, ilegibles };
    },

    agregar(op) {
      return enTransaccion(async () => {
        const r = await bd.run(
          'INSERT INTO operaciones (op_id, usuario_id, caso_id, estado, sello) VALUES (?, ?, ?, ?, ?)',
          [op.op_id, op.usuario_id, op.caso_id, op.estado, sellar(op, `op:${op.op_id}`)],
        );
        for (const a of op.archivos || []) {
          await bd.run('INSERT OR IGNORE INTO archivos_ref (op_id, sha256) VALUES (?, ?)', [op.op_id, a.sha256]);
        }
        return { ...op, secuencia: r.lastID };
      });
    },

    async obtener(opId) {
      return (await leerOps('WHERE op_id = ?', [opId]))[0] || null;
    },

    listar(f = {}) {
      const cond = [];
      const params = [];
      if (f.usuario_id) { cond.push('usuario_id = ?'); params.push(f.usuario_id); }
      if (f.caso_id) { cond.push('caso_id = ?'); params.push(f.caso_id); }
      if (f.estados) { cond.push(`estado IN (${f.estados.map(() => '?').join(',')})`); params.push(...f.estados); }
      return leerOps(cond.length ? `WHERE ${cond.join(' AND ')}` : '', params);
    },

    actualizar(ops) {
      return enTransaccion(async () => {
        for (const op of ops) {
          // Una CONFIRMADA no retrocede por un acuse tardío.
          await bd.run(
            `UPDATE operaciones SET estado = ?, sello = ? WHERE op_id = ? AND (estado <> 'CONFIRMADA' OR ? = 'CONFIRMADA')`,
            [op.estado, sellar(op, `op:${op.op_id}`), op.op_id, op.estado],
          );
        }
      });
    },

    borrarConfirmada(opId) {
      return enTransaccion(async () => {
        const r = await bd.run(`DELETE FROM operaciones WHERE op_id = ? AND estado = 'CONFIRMADA'`, [opId]);
        if (!r.changes) return false;
        await bd.run('DELETE FROM archivos_ref WHERE op_id = ?', [opId]);
        return true;
      });
    },

    async guardarArchivo(datos, meta) {
      const bytes = Buffer.from(datos);
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      const ruta = rutaArchivo(sha256);
      const ya = await bd.get('SELECT * FROM archivos WHERE sha256 = ?', [sha256]);
      if (ya && fs.existsSync(ruta)) {
        if (meta.origen === 'CAPTURA' && ya.origen === 'BAJADA') {
          await bd.run(`UPDATE archivos SET origen = 'CAPTURA', caso_id = COALESCE(?, caso_id) WHERE sha256 = ?`, [meta.caso_id, sha256]);
          return filaArchivo(await bd.get('SELECT * FROM archivos WHERE sha256 = ?', [sha256]));
        }
        return filaArchivo(ya);
      }
      escribirAtomico(ruta, cifrador.cifrar(bytes, `archivo:${sha256}`));
      const ahora = Date.now();
      await bd.run(
        `INSERT OR REPLACE INTO archivos (sha256, bytes, tipo, origen, caso_id, creado_ms, subido_ms, visto_ms, ultimo_uso_ms, obsoleto)
         VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, 0)`,
        [sha256, bytes.length, meta.tipo, meta.origen, meta.caso_id, ahora, ahora],
      );
      return filaArchivo(await bd.get('SELECT * FROM archivos WHERE sha256 = ?', [sha256]));
    },

    async leerArchivo(sha256) {
      const ruta = rutaArchivo(sha256);
      if (!fs.existsSync(ruta)) return null;
      return new Uint8Array(cifrador.descifrar(fs.readFileSync(ruta), `archivo:${sha256}`));
    },

    async obtenerArchivo(sha256) {
      return filaArchivo(await bd.get('SELECT * FROM archivos WHERE sha256 = ?', [sha256])) || null;
    },

    async listarArchivos() {
      return (await bd.all('SELECT * FROM archivos', [])).map(filaArchivo);
    },

    async marcarArchivo(sha256, c) {
      const permitidos = ['subido_ms', 'visto_ms', 'ultimo_uso_ms', 'obsoleto'].filter(k => c[k] !== undefined);
      if (!permitidos.length) return;
      await bd.run(
        `UPDATE archivos SET ${permitidos.map(k => `${k} = ?`).join(', ')} WHERE sha256 = ?`,
        [...permitidos.map(k => (k === 'obsoleto' ? (c[k] ? 1 : 0) : c[k])), sha256],
      );
    },

    async borrarArchivo(sha256) {
      const a = await bd.get('SELECT * FROM archivos WHERE sha256 = ?', [sha256]);
      if (!a) return false;
      const ref = await bd.get(
        `SELECT 1 AS si FROM archivos_ref r JOIN operaciones o ON o.op_id = r.op_id WHERE r.sha256 = ? AND o.estado <> 'CONFIRMADA' LIMIT 1`,
        [sha256],
      );
      if (ref || ilegibles > 0) return false;
      if (a.origen === 'CAPTURA' && !(a.subido_ms && a.visto_ms && a.visto_ms > a.subido_ms)) return false;
      const ruta = rutaArchivo(sha256);
      if (fs.existsSync(ruta)) fs.unlinkSync(ruta);
      await bd.run('DELETE FROM archivos WHERE sha256 = ?', [sha256]);
      return true;
    },

    async kvLeer(clave) {
      const f = await bd.get('SELECT sello FROM kv WHERE clave = ?', [clave]);
      return f ? abrirSello(f.sello, `kv:${clave}`) : null;
    },

    async kvEscribir(clave, valor) {
      await bd.run('INSERT OR REPLACE INTO kv (clave, sello) VALUES (?, ?)', [clave, sellar(valor, `kv:${clave}`)]);
    },

    espacioLibre() { return medirEspacio(); },
    async ilegibles() { return ilegibles; },

    lecturaAplicar(usuario, conjunto, cambios, generacion, ahoraMs) {
      return enTransaccion(async () => {
        for (const c of cambios) {
          if (esBorradoServidor(c.op)) {
            await bd.run('DELETE FROM lectura WHERE usuario = ? AND entidad = ? AND id = ?', [usuario, c.entidad, c.id]);
            continue;
          }
          const previa = await bd.get('SELECT version FROM lectura WHERE usuario = ? AND entidad = ? AND id = ?', [usuario, c.entidad, c.id]);
          if (c.version !== null && previa && previa.version > c.version) continue;
          if (c.version !== null && previa && previa.version === c.version) {
            await bd.run('UPDATE lectura SET generacion = ? WHERE usuario = ? AND entidad = ? AND id = ?', [generacion, usuario, c.entidad, c.id]);
            continue;
          }
          const version = c.version === null ? (previa ? previa.version : 0) : c.version;
          const fila = { caso_id: casoDeCambio(c), datos: c.datos || {} };
          await bd.run(
            `INSERT OR REPLACE INTO lectura (usuario, conjunto, entidad, id, version, caso_id, generacion, recibido_ms, sello)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [usuario, conjunto, c.entidad, c.id, version, fila.caso_id, generacion, ahoraMs, sellar(fila.datos, `lectura:${usuario}:${c.entidad}:${c.id}`)],
          );
        }
      });
    },

    async lecturaConsultar(usuario, f = {}) {
      const cond = ['usuario = ?'];
      const params = [usuario];
      if (f.conjunto) { cond.push('conjunto = ?'); params.push(f.conjunto); }
      if (f.entidad) { cond.push('entidad = ?'); params.push(f.entidad); }
      if (f.caso_id) { cond.push('caso_id = ?'); params.push(f.caso_id); }
      const filas = await bd.all(`SELECT * FROM lectura WHERE ${cond.join(' AND ')}`, params);
      const salida = [];
      for (const x of filas) {
        try {
          salida.push({
            conjunto: x.conjunto, entidad: x.entidad, id: x.id, version: x.version, caso_id: x.caso_id,
            generacion: x.generacion, recibido_ms: x.recibido_ms, datos: abrirSello(x.sello, `lectura:${usuario}:${x.entidad}:${x.id}`),
          });
        } catch { /* copia del servidor: se vuelve a bajar con el siguiente snapshot */ }
      }
      return salida;
    },

    async lecturaObtener(usuario, entidad, id) {
      return (await metodos.lecturaConsultar(usuario, { entidad })).find(x => x.id === id) || null;
    },

    async lecturaPurgar(usuario, o = {}) {
      const cond = ['usuario = ?'];
      const params = [usuario];
      if (o.conjunto) { cond.push('conjunto = ?'); params.push(o.conjunto); }
      if (o.caso_id) { cond.push('caso_id = ?'); params.push(o.caso_id); }
      if (o.generacion_menor_que !== undefined) { cond.push('generacion < ?'); params.push(o.generacion_menor_que); }
      if (o.excepto_casos && o.excepto_casos.length) {
        cond.push(`(caso_id IS NULL OR caso_id NOT IN (${o.excepto_casos.map(() => '?').join(',')}))`);
        params.push(...o.excepto_casos);
      }
      return (await bd.run(`DELETE FROM lectura WHERE ${cond.join(' AND ')}`, params)).changes;
    },
  };

  return {
    llamar(metodo, args) {
      if (!Object.prototype.hasOwnProperty.call(metodos, metodo)) {
        return Promise.reject(new Error(`Método de sync desconocido: ${metodo}`));
      }
      return serial(() => metodos[metodo](...args));
    },
  };
}

function envolverSqlite3(db) {
  return {
    run: (sql, params) => new Promise((ok, mal) => db.run(sql, params, function (e) { e ? mal(e) : ok({ lastID: this.lastID, changes: this.changes }); })),
    get: (sql, params) => new Promise((ok, mal) => db.get(sql, params, (e, f) => (e ? mal(e) : ok(f)))),
    all: (sql, params) => new Promise((ok, mal) => db.all(sql, params, (e, f) => (e ? mal(e) : ok(f)))),
    exec: (sql) => new Promise((ok, mal) => db.exec(sql, e => (e ? mal(e) : ok()))),
    cerrar: () => new Promise(ok => db.close(() => ok())),
  };
}

// Se registra el handler de inmediato; cada llamada espera a que el motor esté abierto.
function registrarSync({ app, ipcMain, logger, assertSender }) {
  const { safeStorage } = require('electron');
  const dir = app.getPath('userData');
  let bdAbierta = null;

  const motor = (async () => {
    // Aquí dentro: si el binario no carga, cada llamada falla y la app lo muestra, sin tumbar el arranque.
    const sqlite3 = require('sqlite3');
    const cifrador = crearCifrador({ safeStorage, dir });
    const db = new sqlite3.Database(path.join(dir, 'tuapo_sync.db'));
    bdAbierta = envolverSqlite3(db);
    await bdAbierta.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    return crearMotor({
      bd: bdAbierta,
      cifrador,
      dirArchivos: path.join(dir, 'tuapo-sync-archivos'),
      medirEspacio: async () => {
        const s = await fs.promises.statfs(dir);
        return s.bavail * s.bsize;
      },
    });
  })();
  motor.catch(e => { try { logger.error(`electron-sync: ${e.message}`); } catch { /* noop */ } });

  ipcMain.handle('sync:llamar', async (event, metodo, ...args) => {
    assertSender(event);
    return (await motor).llamar(metodo, args);
  });
  app.on('will-quit', () => { if (bdAbierta) void bdAbierta.cerrar(); });
}

module.exports = { registrarSync, crearMotor, crearCifrador, envolverSqlite3 };
