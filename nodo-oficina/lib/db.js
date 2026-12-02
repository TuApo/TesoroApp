'use strict';
/**
 * SQLite del nodo (WAL) con una sola interfaz asíncrona.
 *
 * En producción manda `sqlite3` (la dependencia del .exe). En este repositorio el binario de
 * node_modules es de Windows, así que en Linux se cae a `node:sqlite` si el otro no carga.
 * NODO_SQLITE3_PATH permite probar con un sqlite3 de otra carpeta.
 *
 * Las transacciones se serializan con una cola: sqlite3 comparte conexión, y una sentencia
 * ajena colada entre BEGIN y COMMIT quedaría dentro de la transacción de otro.
 * AsyncLocalStorage sabe si el código corre dentro de una, para no bloquearse contra sí mismo.
 */
const { AsyncLocalStorage } = require('node:async_hooks');

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS kv (clave TEXT PRIMARY KEY, valor TEXT);

-- Espejo de la nube: una fila por objeto, con el JSON tal como llegó.
CREATE TABLE IF NOT EXISTS catalogo (
  entidad TEXT NOT NULL, id TEXT NOT NULL, clave TEXT, datos TEXT NOT NULL,
  PRIMARY KEY (entidad, id));
CREATE INDEX IF NOT EXISTS ix_catalogo_clave ON catalogo (entidad, clave);

-- pii: documento, nombre, teléfono y correo cifrados (ver cifrado.js).
CREATE TABLE IF NOT EXISTS turno (
  id TEXT PRIMARY KEY, oficina_id TEXT NOT NULL, servicio_id TEXT NOT NULL, fecha TEXT NOT NULL,
  estado TEXT NOT NULL, numero INTEGER, creado_en TEXT, llamado_en TEXT, atendido_por TEXT,
  origen TEXT NOT NULL DEFAULT 'NUBE', datos TEXT NOT NULL, pii TEXT);
CREATE INDEX IF NOT EXISTS ix_turno_cola ON turno (oficina_id, fecha, estado);
CREATE INDEX IF NOT EXISTS ix_turno_usuario ON turno (atendido_por, estado);

CREATE TABLE IF NOT EXISTS turno_evento (
  id INTEGER PRIMARY KEY AUTOINCREMENT, turno_id TEXT NOT NULL, tipo TEXT NOT NULL, de_estado TEXT,
  a_estado TEXT, usuario_ref TEXT, usuario_nombre TEXT, punto_id TEXT, detalle TEXT, creado_en TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_evento_turno ON turno_evento (turno_id);

-- El contador propio del nodo (§4.2): nunca baja, sobrevive a reinicios.
CREATE TABLE IF NOT EXISTS contador_nodo (
  servicio_id TEXT NOT NULL, fecha TEXT NOT NULL, ultimo INTEGER NOT NULL,
  PRIMARY KEY (servicio_id, fecha));

-- I1: nada se borra sin confirmación. payload va cifrado: turno.crear lleva el documento.
CREATE TABLE IF NOT EXISTS op_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, op_id TEXT NOT NULL UNIQUE, tipo TEXT NOT NULL, caso_id TEXT,
  depende_de TEXT NOT NULL DEFAULT '[]', capturado_en TEXT NOT NULL, usuario_id TEXT, usuario_nombre TEXT, dispositivo_id TEXT,
  hash_payload TEXT NOT NULL, payload TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'PENDIENTE',
  respuesta TEXT, intentos INTEGER NOT NULL DEFAULT 0, confirmada_en TEXT);
CREATE INDEX IF NOT EXISTS ix_op_estado ON op_log (estado, seq);

CREATE TABLE IF NOT EXISTS equipo (
  id TEXT PRIMARY KEY, nombre TEXT, token_hash TEXT NOT NULL UNIQUE, creado_en TEXT NOT NULL, ultimo_uso TEXT, revocado_en TEXT);
CREATE TABLE IF NOT EXISTS pin_emparejar (pin TEXT PRIMARY KEY, expira INTEGER NOT NULL);

-- Doble toque del kiosco: misma clave, mismo tiquete.
CREATE TABLE IF NOT EXISTS idempotencia (clave TEXT PRIMARY KEY, respuesta TEXT NOT NULL, creado INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS media_archivo (
  media_id TEXT PRIMARY KEY, sha256 TEXT, bytes INTEGER, mime TEXT, estado TEXT NOT NULL, error TEXT);

CREATE TABLE IF NOT EXISTS pantalla_estado (pantalla_id TEXT PRIMARY KEY, recibido INTEGER NOT NULL, datos TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reproductor (
  reproductor_id TEXT PRIMARY KEY, codigo TEXT UNIQUE, tipo TEXT, version TEXT, resolucion TEXT, pantalla_id TEXT, visto INTEGER NOT NULL);

-- Comandos a pantallas: se entregan hasta que llega su acuse en el latido (§6.5).
CREATE TABLE IF NOT EXISTS comando (
  id TEXT PRIMARY KEY, pantalla_id TEXT NOT NULL, tipo TEXT NOT NULL, args TEXT NOT NULL, creado INTEGER NOT NULL, acusado INTEGER);
CREATE INDEX IF NOT EXISTS ix_comando_pantalla ON comando (pantalla_id, acusado);
`;

function cargarDriver() {
  const ruta = process.env.NODO_SQLITE3_PATH;
  if (process.env.NODO_SQLITE_DRIVER !== 'node') {
    try { return { nombre: 'sqlite3', mod: require(ruta || 'sqlite3') }; } catch (e) { if (ruta) throw e; }
  }
  // node:sqlite existe desde Node 22.5. Electron 34 (Node 20) no lo tiene: allí tiene que cargar sqlite3.
  const { emitWarning } = process;
  process.emitWarning = () => {};
  try { return { nombre: 'node:sqlite', mod: require('node:sqlite') }; } finally { process.emitWarning = emitWarning; }
}

function abrirNodeSqlite(mod, archivo) {
  const c = new mod.DatabaseSync(archivo);
  return {
    run: async (sql, p = []) => { const r = c.prepare(sql).run(...p); return { cambios: Number(r.changes), id: Number(r.lastInsertRowid) }; },
    get: async (sql, p = []) => { const r = c.prepare(sql).get(...p); return r === undefined ? undefined : { ...r }; },
    all: async (sql, p = []) => c.prepare(sql).all(...p).map((r) => ({ ...r })),
    exec: async (sql) => { c.exec(sql); },
    close: async () => { c.close(); },
  };
}

function abrirSqlite3(mod, archivo) {
  return new Promise((ok, mal) => {
    const c = new mod.Database(archivo, (e) => {
      if (e) return mal(e);
      ok({
        run: (sql, p = []) => new Promise((a, b) => c.run(sql, p, function (err) { err ? b(err) : a({ cambios: this.changes, id: this.lastID }); })),
        get: (sql, p = []) => new Promise((a, b) => c.get(sql, p, (err, r) => (err ? b(err) : a(r)))),
        all: (sql, p = []) => new Promise((a, b) => c.all(sql, p, (err, r) => (err ? b(err) : a(r)))),
        exec: (sql) => new Promise((a, b) => c.exec(sql, (err) => (err ? b(err) : a()))),
        close: () => new Promise((a, b) => c.close((err) => (err ? b(err) : a()))),
      });
    });
  });
}

async function abrirDb(archivo) {
  const driver = cargarDriver();
  const base = driver.nombre === 'sqlite3' ? await abrirSqlite3(driver.mod, archivo) : abrirNodeSqlite(driver.mod, archivo);
  await base.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=OFF;');
  await base.exec(ESQUEMA);

  const dentro = new AsyncLocalStorage();
  let cola = Promise.resolve();
  const enCola = (fn) => {
    const r = cola.then(fn, fn);
    cola = r.then(() => {}, () => {});
    return r;
  };
  const operar = (fn) => (dentro.getStore() ? fn() : enCola(fn));

  return {
    driver: driver.nombre,
    run: (s, p) => operar(() => base.run(s, p)),
    get: (s, p) => operar(() => base.get(s, p)),
    all: (s, p) => operar(() => base.all(s, p)),
    exec: (s) => operar(() => base.exec(s)),
    /** Ejecuta fn de forma atómica: el negocio y su op_log se guardan juntos o no se guardan (I3). */
    transaccion(fn) {
      if (dentro.getStore()) return fn();
      return enCola(() => dentro.run(true, async () => {
        await base.exec('BEGIN IMMEDIATE');
        try {
          const r = await fn();
          await base.exec('COMMIT');
          return r;
        } catch (e) {
          try { await base.exec('ROLLBACK'); } catch { /* la conexión ya deshizo */ }
          throw e;
        }
      }));
    },
    cerrar: () => enCola(() => base.close()),
    async kvGet(clave) {
      const r = await this.get('SELECT valor FROM kv WHERE clave=?', [clave]);
      return r ? r.valor : null;
    },
    kvSet(clave, valor) {
      return this.run('INSERT INTO kv(clave,valor) VALUES(?,?) ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor',
        [clave, valor == null ? null : String(valor)]);
    },
  };
}

module.exports = { abrirDb };
