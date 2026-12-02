// electron-nodo.js y csp-electron.js sin Electron. Uso: node --test scripts/electron-nodo.test.cjs
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { registrarNodo, crearAlmacen, normalizarUrl, urlDeBaliza } = require('../electron-nodo');
const { parchear, FUENTE } = require('./csp-electron');

const silencio = { warn() {}, error() {}, info() {} };
const SELLO = 'sellado:';
const cifrado = (disponible = true) => ({
  isEncryptionAvailable: () => disponible,
  encryptString: (t) => Buffer.from(SELLO + t),
  decryptString: (b) => b.toString().replace(SELLO, ''),
});

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodo-test-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

class WebContentsFalso extends EventEmitter {
  constructor() { super(); this.enviados = []; }
  isDestroyed() { return false; }
  send(canal, datos) { this.enviados.push({ canal, datos }); }
  getURL() { return 'file:///app/index.html#/pantalla'; }
  setWindowOpenHandler() {}
  print(o, cb) { this.impreso = o; cb(!this.fallaImpresion, this.fallaImpresion); }
}

function electronFalso(disponible = true) {
  const ventanas = [];
  class BrowserWindow extends EventEmitter {
    constructor(o) { super(); this.opciones = o; this.webContents = new WebContentsFalso(); this.cerrada = false; ventanas.push(this); }
    setMenu() {}
    loadFile(f, o) { this.cargado = o.hash; }
    loadURL(u) { this.cargado = u; }
    isDestroyed() { return this.cerrada; }
    close() { this.cerrada = true; this.emit('closed'); }
  }
  return {
    ventanas,
    BrowserWindow,
    Menu: { setApplicationMenu() {} },
    safeStorage: cifrado(disponible),
    powerSaveBlocker: { start: () => 1, stop() {} },
  };
}

function montar({ sonda = async () => false, modulo, disponible = true, principal = null, guardaSalida } = {}) {
  const handlers = new Map();
  const electron = electronFalso(disponible);
  const registro = { mostrada: 0 };
  const api = registrarNodo({
    app: { getPath: () => dir },
    ipcMain: { handle: (c, f) => handlers.set(c, f) },
    logger: silencio,
    assertSender: (e) => { if (e.rechazar) throw new Error('Unauthorized IPC sender'); },
    electron,
    seguridad: { openExternalIfSafe() {} },
    sondear: sonda,
    cargarNodo: () => {
      if (!modulo) throw Object.assign(new Error("Cannot find module './nodo-oficina/electron'"), { code: 'MODULE_NOT_FOUND' });
      return modulo;
    },
    mostrarVentana: () => { registro.mostrada++; },
    ventanaPrincipal: () => principal,
    guardaSalida,
    dirApp: '/app',
  });
  const wc = new WebContentsFalso();
  const ipc = (canal, ...args) => handlers.get(canal)({ sender: wc }, ...args);
  return { api, ipc, wc, electron, handlers, registro };
}

const pausa = () => new Promise((r) => setImmediate(r));

test('normalizarUrl deja sólo el origen http(s)', () => {
  assert.equal(normalizarUrl('http://192.168.1.20:8787/'), 'http://192.168.1.20:8787');
  assert.equal(normalizarUrl('file:///etc/passwd'), null);
  assert.equal(normalizarUrl('javascript:alert(1)'), null);
  assert.equal(normalizarUrl('http://a:b@10.0.0.1:8787'), null);
  assert.equal(normalizarUrl(null), null);
});

test('urlDeBaliza compone con la forma real de onNodo', () => {
  assert.equal(urlDeBaliza({ ip: '10.0.0.5', puerto: 8787, modo: 'NUBE', nodo_id: 'n1' }), 'http://10.0.0.5:8787');
  assert.equal(urlDeBaliza({ ip: '10.0.0.5' }), 'http://10.0.0.5:8787');
  assert.equal(urlDeBaliza({}), null);
});

test('el token persiste cifrado y vuelve al reabrir', () => {
  const a = crearAlmacen({ dir, safeStorage: cifrado(), logger: silencio });
  a.actualizar({ url: 'http://10.0.0.5:8787' });
  a.guardarToken('secreto-del-equipo');
  const crudo = fs.readFileSync(path.join(dir, 'tuapo_nodo.json'), 'utf8');
  assert.ok(!crudo.includes('secreto-del-equipo'));
  const b = crearAlmacen({ dir, safeStorage: cifrado(), logger: silencio });
  assert.equal(b.token, 'secreto-del-equipo');
  assert.equal(b.url, 'http://10.0.0.5:8787');
});

test('sin cifrado del sistema el token queda en memoria y nunca en disco', () => {
  const avisos = [];
  const a = crearAlmacen({ dir, safeStorage: cifrado(false), logger: { warn: (m) => avisos.push(m) } });
  a.guardarToken('secreto-del-equipo');
  assert.equal(a.token, 'secreto-del-equipo');
  assert.equal(avisos.length, 1);
  assert.ok(!fs.readFileSync(path.join(dir, 'tuapo_nodo.json'), 'utf8').includes('secreto'));
  assert.equal(crearAlmacen({ dir, safeStorage: cifrado(false), logger: silencio }).token, null);
});

test('un sobre que no abre no se pierde ni tumba el arranque', () => {
  crearAlmacen({ dir, safeStorage: cifrado(), logger: silencio }).guardarToken('x');
  const roto = { ...cifrado(), decryptString: () => { throw new Error('DPAPI'); } };
  const b = crearAlmacen({ dir, safeStorage: roto, logger: silencio });
  assert.equal(b.token, null);
  b.actualizar({ url: 'http://10.0.0.5:8787' });
  assert.equal(crearAlmacen({ dir, safeStorage: cifrado(), logger: silencio }).token, 'x');
});

test('un archivo corrupto parte de cero', () => {
  fs.writeFileSync(path.join(dir, 'tuapo_nodo.json'), '{no es json');
  assert.equal(crearAlmacen({ dir, safeStorage: cifrado(), logger: silencio }).url, null);
});

test('sin nodo-oficina la app sigue: activar da error claro y no guarda es_servidor', async () => {
  const { ipc, api } = montar();
  await pausa();
  const r = await ipc('nodo:activar-servidor', true);
  assert.equal(r.ok, false);
  assert.match(r.error, /nodo-oficina/);
  const e = await ipc('nodo:estado');
  assert.equal(e.es_servidor, false);
  assert.equal(e.servidor_activo, false);
  assert.equal(e.modo_ventana, 'normal');
  assert.equal(e.nombre_equipo, os.hostname());
  await api.detener();
});

test('si la tarea programada ya responde no arranca otro', async () => {
  let arrancados = 0;
  const modulo = { arrancarNodo: async () => { arrancados++; return { url: 'x', detener() {} }; }, escucharBaliza: () => () => {} };
  const { ipc, api } = montar({ sonda: async () => true, modulo });
  await pausa();
  const r = await ipc('nodo:activar-servidor', true);
  assert.deepEqual(r, { ok: true, url: 'http://127.0.0.1:8787' });
  assert.equal(arrancados, 0);
  const e = await ipc('nodo:estado');
  assert.equal(e.servidor_activo, true);
  // Apagar no puede con la tarea: se dice, no se finge.
  const a = await ipc('nodo:activar-servidor', false);
  assert.equal(a.ok, false);
  assert.match(a.error, /tarea programada/);
  await api.detener();
});

test('arranca, persiste y al reabrir vuelve a arrancar sin que nadie pida', async () => {
  let vivos = 0;
  let responde = false;
  const modulo = {
    arrancarNodo: async ({ dirDatos }) => {
      assert.ok(dirDatos.startsWith(dir));
      vivos++; responde = true;
      return { url: 'http://192.168.1.20:8787', detener() { vivos--; responde = false; } };
    },
    escucharBaliza: () => () => {},
  };
  const sonda = async () => responde;
  const uno = montar({ sonda, modulo });
  await pausa();
  assert.deepEqual(await uno.ipc('nodo:activar-servidor', true), { ok: true, url: 'http://192.168.1.20:8787' });
  await uno.api.detener();
  assert.equal(vivos, 0);

  const dos = montar({ sonda, modulo });
  await pausa();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(vivos, 1);
  const e = await dos.ipc('nodo:estado');
  assert.equal(e.es_servidor, true);
  assert.equal(e.servidor_activo, true);
  await dos.ipc('nodo:activar-servidor', false);
  assert.equal(vivos, 0);
  assert.equal((await dos.ipc('nodo:estado')).url, null);
  await dos.api.detener();
});

test('la baliza actualiza la url, emite y queda guardada; el servidor activo la ignora', async () => {
  let onNodo;
  const modulo = { escucharBaliza: (o) => { onNodo = o.onNodo; return () => {}; } };
  const { ipc, wc, api } = montar({ modulo });
  await pausa();
  await ipc('nodo:guardar-conexion', { url: 'http://192.168.1.2:8787', token_equipo: 't', secreto_baliza: 's' });
  await ipc('nodo:estado');
  onNodo({ ip: '192.168.1.30', puerto: 8787 });
  assert.equal((await ipc('nodo:estado')).url, 'http://192.168.1.30:8787');
  assert.equal(wc.enviados.at(-1).canal, 'nodo:cambio');
  assert.equal(wc.enviados.at(-1).datos.url, 'http://192.168.1.30:8787');
  const veces = wc.enviados.length;
  onNodo({ ip: '192.168.1.30', puerto: 8787 });
  assert.equal(wc.enviados.length, veces, 'repetida no emite');
  await api.detener();
  assert.equal(crearAlmacen({ dir, safeStorage: cifrado(), logger: silencio }).url, 'http://192.168.1.30:8787');
});

test('el secreto de baliza va cifrado, arranca la baliza y vuelve al abrir la app', async () => {
  const llamadas = [];
  let parados = 0;
  const modulo = { escucharBaliza: (o) => { llamadas.push(o.secreto); return () => { parados++; }; } };
  const uno = montar({ modulo });
  await pausa();
  assert.deepEqual(llamadas, [], 'sin emparejar no escucha');
  await uno.ipc('nodo:guardar-conexion', { url: 'http://10.0.0.2:8787', token_equipo: 't', secreto_baliza: 'clave-de-oficina' });
  assert.deepEqual(llamadas, ['clave-de-oficina']);
  assert.ok(!fs.readFileSync(path.join(dir, 'tuapo_nodo.json'), 'utf8').includes('clave-de-oficina'));
  assert.ok(!('secreto_baliza' in await uno.ipc('nodo:estado')), 'nunca cruza al renderer');
  // Sin el campo se conserva y no reinicia; con otro valor, reinicia.
  await uno.ipc('nodo:guardar-conexion', { url: 'http://10.0.0.3:8787', token_equipo: 't' });
  assert.equal(llamadas.length, 1);
  await uno.ipc('nodo:guardar-conexion', { url: 'http://10.0.0.3:8787', token_equipo: 't', secreto_baliza: 'otra' });
  assert.deepEqual(llamadas, ['clave-de-oficina', 'otra']);
  assert.equal(parados, 1);
  await uno.api.detener();
  assert.equal(parados, 2);

  const dos = montar({ modulo });
  await pausa();
  assert.equal(llamadas.at(-1), 'otra');
  await dos.ipc('nodo:guardar-conexion', { url: 'http://10.0.0.3:8787', token_equipo: 't', secreto_baliza: null });
  assert.equal(parados, 3);
  await dos.api.detener();
  assert.equal(crearAlmacen({ dir, safeStorage: cifrado(), logger: silencio }).secretoBaliza, null);
});

test('sin cifrado el secreto de baliza queda en memoria', async () => {
  const llamadas = [];
  const modulo = { escucharBaliza: (o) => { llamadas.push(o.secreto); return () => {}; } };
  const { ipc, api } = montar({ modulo, disponible: false });
  await ipc('nodo:guardar-conexion', { url: 'http://10.0.0.2:8787', token_equipo: null, secreto_baliza: 'clave' });
  assert.deepEqual(llamadas, ['clave']);
  assert.ok(!fs.readFileSync(path.join(dir, 'tuapo_nodo.json'), 'utf8').includes('clave"'));
  await api.detener();
});

test('guardar conexión valida entradas', async () => {
  const { ipc, api } = montar();
  await assert.rejects(() => Promise.resolve().then(() => ipc('nodo:guardar-conexion', { url: 'file:///x', token_equipo: null })));
  await assert.rejects(() => Promise.resolve().then(() => ipc('nodo:guardar-conexion', { url: 'http://a:8787', token_equipo: 7 })));
  await ipc('nodo:guardar-conexion', { url: 'http://192.168.1.2:8787', token_equipo: 'tok' });
  const e = await ipc('nodo:estado');
  assert.equal(e.url, 'http://192.168.1.2:8787');
  assert.equal(e.token_equipo, 'tok');
  await api.detener();
});

test('todo handler rechaza un sender no autorizado', async () => {
  const { handlers, api } = montar();
  assert.deepEqual([...handlers.keys()].sort(), ['kiosco:imprimir', 'kiosco:salir', 'nodo:abrir-kiosco', 'nodo:abrir-pantalla', 'nodo:activar-servidor', 'nodo:estado', 'nodo:guardar-conexion', 'nodo:recargar']);
  for (const f of handlers.values()) assert.throws(() => f({ rechazar: true, sender: new WebContentsFalso() }), /Unauthorized/);
  await api.detener();
});

test('el modo lo da el webContents que pregunta y sobrevive al reinicio', async () => {
  const principal = { closed: 0, isDestroyed: () => false, close() { this.closed++; } };
  const uno = montar({ principal });
  assert.deepEqual(await uno.ipc('nodo:abrir-kiosco', 'ABC-1'), { ok: true });
  const win = uno.electron.ventanas[0];
  assert.equal(win.cargado, '/kiosco/ABC-1');
  assert.equal(win.opciones.kiosk, true);
  assert.equal(win.opciones.webPreferences.autoplayPolicy, 'no-user-gesture-required');
  assert.equal(win.opciones.webPreferences.sandbox, true);
  assert.equal(win.opciones.webPreferences.contextIsolation, true);
  assert.equal(win.opciones.webPreferences.nodeIntegration, false);
  assert.equal(principal.closed, 1);

  const h = uno.handlers.get('nodo:estado');
  assert.equal(h({ sender: win.webContents }).modo_ventana, 'kiosco');
  assert.equal(h({ sender: uno.wc }).modo_ventana, 'normal');

  const dos = montar();
  assert.equal(dos.api.abrirVentanaGuardada(), true);
  assert.equal(dos.electron.ventanas[0].cargado, '/kiosco/ABC-1');
  await uno.api.detener();
  await dos.api.detener();
});

test('kiosco rechaza códigos inválidos y sin código guardado', async () => {
  const { ipc, electron, api } = montar();
  assert.equal((await ipc('nodo:abrir-kiosco')).ok, false);
  assert.equal((await ipc('nodo:abrir-kiosco', '../../evil')).ok, false);
  assert.equal(electron.ventanas.length, 0);
  await api.detener();
});

test('Ctrl+Shift+Q vuelve a la principal, olvida el modo y respeta el gancho del PIN', async () => {
  let permite = false;
  const { ipc, electron, registro, api } = montar({ guardaSalida: async () => permite });
  await ipc('nodo:abrir-pantalla');
  const win = electron.ventanas[0];
  assert.equal(win.cargado, '/pantalla');
  const tecla = () => win.webContents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'Q', control: true, shift: true });
  tecla();
  await pausa();
  assert.equal(win.cerrada, false);
  assert.equal(registro.mostrada, 0);
  permite = true;
  tecla();
  await pausa();
  assert.equal(win.cerrada, true);
  assert.equal(registro.mostrada, 1);
  assert.equal(api.ventanaModo(), null);
  assert.equal(crearAlmacen({ dir, safeStorage: cifrado(), logger: silencio }).modo, 'normal');
  await api.detener();
});

test('la navegación a otro origen se bloquea en las ventanas de modo', async () => {
  const { ipc, electron, api } = montar();
  await ipc('nodo:abrir-pantalla');
  let bloqueada = false;
  electron.ventanas[0].webContents.emit('will-navigate', { preventDefault() { bloqueada = true; } }, 'https://evil.example/');
  assert.equal(bloqueada, true);
  await api.detener();
});

test('kiosco:imprimir imprime en silencio, en ventana oculta sin scripts, y la cierra', async () => {
  const { ipc, electron, api } = montar();
  assert.deepEqual(await ipc('kiosco:imprimir', { html: '<b>A-012</b>', impresora: 'POS-80' }), { ok: true });
  const win = electron.ventanas[0];
  assert.equal(win.opciones.show, false);
  assert.equal(win.opciones.webPreferences.javascript, false);
  assert.deepEqual(win.webContents.impreso, { silent: true, printBackground: true, deviceName: 'POS-80' });
  assert.ok(decodeURIComponent(win.cargado).includes('<b>A-012</b>'));
  assert.equal(win.cerrada, true);
  // Sin indicar impresora usa la guardada; el texto va escapado.
  assert.deepEqual(await ipc('kiosco:imprimir', { texto: 'A<1>' }), { ok: true });
  assert.equal(electron.ventanas[1].webContents.impreso.deviceName, 'POS-80');
  assert.ok(decodeURIComponent(electron.ventanas[1].cargado).includes('A&lt;1&gt;'));
  assert.equal((await ipc('kiosco:imprimir', {})).ok, false);
  assert.equal(electron.ventanas.length, 2);
  await api.detener();
});

test('kiosco:salir sólo vale desde la ventana kiosco y no pasa por el gancho', async () => {
  const { ipc, electron, handlers, registro, api } = montar({ guardaSalida: async () => false });
  await ipc('nodo:abrir-kiosco', 'K1');
  assert.equal((await ipc('kiosco:salir')).ok, false);
  const win = electron.ventanas[0];
  assert.deepEqual(await handlers.get('kiosco:salir')({ sender: win.webContents }), { ok: true });
  assert.equal(win.cerrada, true);
  assert.equal(registro.mostrada, 1);
  assert.equal(crearAlmacen({ dir, safeStorage: cifrado(), logger: silencio }).modo, 'normal');
  await api.detener();
});

const csp = (cuerpo) => `<!-- connect-src nada --><meta http-equiv="Content-Security-Policy" content="${cuerpo}" />`;

test('el parche agrega el nodo a las tres directivas y no toca el resto', () => {
  const r = parchear(csp(`default-src 'self'; connect-src 'self' https://a; img-src 'self'; media-src 'self'; frame-src 'self';`));
  assert.ok(r.includes(`connect-src 'self' https://a ${FUENTE};`));
  assert.ok(r.includes(`img-src 'self' ${FUENTE};`));
  assert.ok(r.includes(`media-src 'self' ${FUENTE};`));
  assert.ok(r.includes(`frame-src 'self';`));
  assert.ok(r.includes('<!-- connect-src nada -->'));
});

test('el parche es idempotente', () => {
  const uno = parchear(csp(`connect-src 'self'; img-src 'self'; media-src 'self'`));
  assert.equal(parchear(uno), uno);
});

test('el parche falla si no encuentra lo que busca', () => {
  assert.throws(() => parchear('<html></html>'), /meta/);
  assert.throws(() => parchear(csp(`connect-src 'self'; img-src 'self'`)), /media-src/);
  assert.throws(() => parchear(csp(`x-connect-src 'self'; img-src 'self'; media-src 'self'`)), /connect-src/);
});

test('el parche funciona sobre el src/index.html real, en varias líneas', () => {
  const real = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
  const r = parchear(real);
  for (const d of ['connect-src', 'img-src', 'media-src']) {
    assert.match(r, new RegExp(`${d} [^;]*http://\\*:8787;`));
  }
  assert.equal(r.length, real.length + 3 * (FUENTE.length + 1));
  assert.doesNotMatch(r.replace(/\s+/g, ' '), /default-src [^;]*8787/);
});
