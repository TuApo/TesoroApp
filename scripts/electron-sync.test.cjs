// Prueba electron-sync.js contra SQLite de verdad (node:sqlite, porque el sqlite3 de node_modules se
// compila para Electron). Sin Electron. Uso: node --test scripts/electron-sync.test.cjs
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { crearMotor, crearCifrador } = require('../electron-sync');

const safeStorageFalso = (opciones = {}) => ({
  isEncryptionAvailable: () => opciones.disponible ?? true,
  encryptString: (t) => Buffer.from(`sellado:${t}`),
  decryptString: (b) => {
    if (opciones.rota) throw new Error('DPAPI rechazó el blob');
    return b.toString().replace('sellado:', '');
  },
});

function bdNode(ruta) {
  const db = new DatabaseSync(ruta);
  db.exec('PRAGMA journal_mode = WAL');
  return {
    db,
    run: async (sql, p = []) => {
      const r = db.prepare(sql).run(...p);
      return { lastID: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    get: async (sql, p = []) => db.prepare(sql).get(...p),
    all: async (sql, p = []) => db.prepare(sql).all(...p),
    exec: async (sql) => db.exec(sql),
  };
}

const op = (id, extra = {}) => ({
  op_id: id, tipo: 't', caso_id: 'c', depende_de: [], base_version: null, capturado_en: '', usuario_id: 'u1', dispositivo_id: 'd',
  hash_payload: 'h', payload: { cedula: '1099999001' }, archivos: [], estado: 'PENDIENTE', creado_ms: 1, actualizado_ms: 1, intentos: 0,
  proximo_intento_ms: 0, enviada: false, confirmado_ms: null, error: null, respuesta: null, vista: null, ...extra,
});

let dir;
let bd;
let llamar;

function montar(safe = safeStorageFalso()) {
  bd = bdNode(path.join(dir, 'sync.db'));
  const motor = crearMotor({
    bd, cifrador: crearCifrador({ safeStorage: safe, dir }), dirArchivos: path.join(dir, 'archivos'), medirEspacio: async () => 12345,
  });
  llamar = (m, ...a) => motor.llamar(m, a);
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-test-'));
  montar();
  await llamar('abrir');
});

afterEach(() => {
  bd.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function reiniciar(safe) {
  bd.db.close();
  montar(safe);
  return llamar('abrir');
}

test('orden monótono y datos que sobreviven al reinicio', async () => {
  const a = await llamar('agregar', op('a'));
  const b = await llamar('agregar', op('b'));
  assert.ok(b.secuencia > a.secuencia);
  await reiniciar();
  assert.deepEqual((await llamar('listar', {})).map(o => o.op_id), ['a', 'b']);
});

test('ENVIANDO vuelve a PENDIENTE al arrancar', async () => {
  await llamar('agregar', op('a'));
  await llamar('actualizar', [op('a', { estado: 'ENVIANDO' })]);
  const info = await reiniciar();
  assert.equal(info.recuperadas, 1);
  assert.equal((await llamar('obtener', 'a')).estado, 'PENDIENTE');
});

test('I1: borrarConfirmada niega todo lo que no sea CONFIRMADA', async () => {
  await llamar('agregar', op('a'));
  for (const estado of ['BORRADOR', 'PENDIENTE', 'ENVIANDO', 'PENDIENTE_VALIDACION', 'BLOQUEADA', 'CONFLICTO', 'RECHAZADA']) {
    await llamar('actualizar', [op('a', { estado })]);
    assert.equal(await llamar('borrarConfirmada', 'a'), false, estado);
    assert.ok(await llamar('obtener', 'a'));
  }
  await llamar('actualizar', [op('a', { estado: 'CONFIRMADA' })]);
  assert.equal(await llamar('borrarConfirmada', 'a'), true);
  assert.equal(await llamar('obtener', 'a'), null);
});

test('CONFIRMADA no retrocede', async () => {
  await llamar('agregar', op('a', { estado: 'CONFIRMADA' }));
  await llamar('actualizar', [op('a', { estado: 'PENDIENTE', intentos: 9 })]);
  const o = await llamar('obtener', 'a');
  assert.equal(o.estado, 'CONFIRMADA');
  assert.equal(o.intentos, 0);
});

test('I1: un archivo referenciado o sin prueba no se borra', async () => {
  const datos = Buffer.from('HUELLA-SECRETA');
  const a = await llamar('guardarArchivo', datos, { tipo: 'HUELLA', origen: 'CAPTURA', caso_id: 'c' });
  assert.equal(a.sha256, crypto.createHash('sha256').update(datos).digest('hex'));
  await llamar('agregar', op('a', { archivos: [{ sha256: a.sha256, tipo: 'HUELLA', bytes: datos.length }] }));

  assert.equal(await llamar('borrarArchivo', a.sha256), false, 'referenciado y sin subir');
  await llamar('marcarArchivo', a.sha256, { subido_ms: 10, visto_ms: 20 });
  assert.equal(await llamar('borrarArchivo', a.sha256), false, 'referenciado por una PENDIENTE');
  assert.deepEqual(Buffer.from(await llamar('leerArchivo', a.sha256)), datos);

  await llamar('actualizar', [op('a', { estado: 'CONFIRMADA' })]);
  await llamar('marcarArchivo', a.sha256, { visto_ms: 10 });
  assert.equal(await llamar('borrarArchivo', a.sha256), false, 'visto antes de subir');
  await llamar('marcarArchivo', a.sha256, { visto_ms: 20 });
  assert.equal(await llamar('borrarArchivo', a.sha256), true);
  assert.equal(await llamar('leerArchivo', a.sha256), null);
});

test('I7: ni la base ni el disco guardan texto claro', async () => {
  await llamar('agregar', op('a'));
  await llamar('kvEscribir', 'lapidas', [{ cedula: '1099999001' }]);
  await llamar('lecturaAplicar', 'u1', 'casos', [{ entidad: 'caso', id: 'x', op: 'U', version: 1, datos: { nombre: 'Persona Prueba' } }], 1, 1);
  await llamar('guardarArchivo', Buffer.from('HUELLA-SECRETA'), { tipo: 'HUELLA', origen: 'CAPTURA', caso_id: 'c' });
  bd.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const todo = [];
  const recorrer = (d) => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) recorrer(p);
      else todo.push(fs.readFileSync(p));
    }
  };
  recorrer(dir);
  const crudo = Buffer.concat(todo).toString('latin1');
  for (const claro of ['1099999001', 'HUELLA-SECRETA', 'Persona Prueba']) assert.ok(!crudo.includes(claro), claro);
});

test('una fila alterada queda ilegible, se conserva y frena el borrado de archivos', async () => {
  await llamar('agregar', op('a'));
  await llamar('agregar', op('b'));
  const f = await llamar('guardarArchivo', Buffer.from('x'), { tipo: 'DOC', origen: 'BAJADA', caso_id: null });
  await bd.run(`UPDATE operaciones SET sello = 'dGFtcGVyZWQ=' WHERE op_id = 'a'`);
  const info = await reiniciar();
  assert.equal(info.ilegibles, 1);
  assert.equal(await llamar('ilegibles'), 1);
  assert.deepEqual((await llamar('listar', {})).map(o => o.op_id), ['b']);
  assert.equal((await bd.get(`SELECT COUNT(*) AS n FROM operaciones`)).n, 2);
  assert.equal(await llamar('borrarArchivo', f.sha256), false);
});

test('llave ilegible (cambio de clave de Windows): no se sobrescribe, se agrega otra y se conserva', async () => {
  await llamar('agregar', op('a'));
  const rutaLlaves = path.join(dir, 'tuapo_sync_llaves.json');
  const antes = JSON.parse(fs.readFileSync(rutaLlaves, 'utf8'));

  const info = await reiniciar(safeStorageFalso({ rota: true }));
  assert.equal(info.ilegibles, 1);
  const despues = JSON.parse(fs.readFileSync(rutaLlaves, 'utf8'));
  for (const k of Object.keys(antes)) assert.equal(despues[k], antes[k]);
  assert.equal(Object.keys(despues).length, Object.keys(antes).length + 1);
  assert.equal((await bd.get(`SELECT COUNT(*) AS n FROM operaciones`)).n, 1);
});

test('la vieja se vuelve a abrir si la llave reaparece', async () => {
  await llamar('agregar', op('a'));
  await reiniciar(safeStorageFalso({ rota: true }));
  const info = await reiniciar();
  assert.equal(info.ilegibles, 0);
  assert.ok(await llamar('obtener', 'a'));
});

test('sin cifrado del sistema no se guarda nada en claro: falla', () => {
  assert.throws(() => crearCifrador({ safeStorage: safeStorageFalso({ disponible: false }), dir }), /cifrado/);
});

test('lectura: versiones, generaciones y purga respetando excepciones', async () => {
  const c = (id, version, datos = {}) => ({ entidad: 'caso', id, op: 'U', version, datos });
  await llamar('lecturaAplicar', 'u1', 'casos', [c('a', 5, { n: 'nuevo' }), c('a', 3, { n: 'viejo' }), c('b', 1), c('p', 1)], 1, 100);
  assert.equal((await llamar('lecturaObtener', 'u1', 'caso', 'a')).datos.n, 'nuevo');
  await llamar('lecturaAplicar', 'u1', 'casos', [c('a', 5)], 2, 200);
  const a = await llamar('lecturaObtener', 'u1', 'caso', 'a');
  assert.equal(a.generacion, 2);
  assert.equal(a.recibido_ms, 100, 'la misma versión no reinicia la gracia');
  await llamar('lecturaAplicar', 'u1', 'casos', [{ entidad: 'caso', id: 'a', op: 'D', version: 6 }], 2, 200);
  assert.equal(await llamar('lecturaObtener', 'u1', 'caso', 'a'), null);
  assert.equal(await llamar('lecturaPurgar', 'u1', { conjunto: 'casos', generacion_menor_que: 2, excepto_casos: ['p'] }), 1);
  assert.deepEqual((await llamar('lecturaConsultar', 'u1', {})).map(x => x.id), ['p']);
  assert.equal((await llamar('lecturaConsultar', 'u2', {})).length, 0);
});

test('version null (fuente sin versionar) sobrescribe; proceso cuenta como caso', async () => {
  await llamar('lecturaAplicar', 'u1', 'casos', [{ entidad: 'biometria', id: '5', op: 'U', version: null, datos: { d: 1 } }], 1, 1);
  await llamar('lecturaAplicar', 'u1', 'casos', [{ entidad: 'biometria', id: '5', op: 'U', version: null, datos: { d: 2 } }], 1, 2);
  assert.equal((await llamar('lecturaObtener', 'u1', 'biometria', '5')).datos.d, 2);
  await llamar('lecturaAplicar', 'u1', 'casos', [{ entidad: 'proceso', id: '7', op: 'U', version: 1, datos: {} }], 1, 1);
  assert.equal((await llamar('lecturaObtener', 'u1', 'proceso', '7')).caso_id, '7');
});

test('método desconocido y sha malicioso se rechazan', async () => {
  await assert.rejects(llamar('exec', 'DROP TABLE operaciones'), /desconocido/);
  await assert.rejects(llamar('leerArchivo', '../../etc/passwd'), /inválido/);
});

test('escrituras concurrentes se serializan', async () => {
  await Promise.all(Array.from({ length: 30 }, (_, i) => llamar('agregar', op(`o${i}`))));
  assert.equal((await llamar('listar', {})).length, 30);
});

test('espacio libre viene del proceso principal', async () => {
  assert.equal(await llamar('espacioLibre'), 12345);
});
