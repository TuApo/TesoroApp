'use strict';
/* Solo la lógica pura del receptor. El SDK CAF no existe fuera de un equipo Cast. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { motivoRechazo, decidirApertura, NS } = require('../receptor/receptor.js');

test('el namespace coincide con el del cliente', () => {
  assert.equal(NS, require('../index').NS_TURNOS);
});

test('solo abre /tv en IP privada', () => {
  for (const u of ['http://192.168.1.10:8787/tv/?tipo=CHROMECAST&pantalla=A', 'http://10.0.0.1/tv', 'https://172.16.0.1/tv/x']) {
    assert.equal(motivoRechazo(u), null, u);
  }
  for (const u of ['http://example.com/tv/', 'http://8.8.8.8/tv/', 'http://127.0.0.1/tv/', 'http://10.0.0.1/admin', 'javascript:alert(1)', 'http://u:p@10.0.0.1/tv', 'http://10.0.0.1/tvx', 'undefined', 'http://10.0.0.256/tv']) {
    assert.notEqual(motivoRechazo(u), null, u);
  }
});

test('receptor https con nodo http no intenta iframe (contenido mixto)', () => {
  assert.equal(decidirApertura('https:', 'http://10.0.0.1/tv/'), 'NAVEGACION');
  assert.equal(decidirApertura('https:', 'https://10.0.0.1/tv/'), 'IFRAME');
  assert.equal(decidirApertura('http:', 'http://10.0.0.1/tv/'), 'IFRAME');
});

// Ejecuta la rama de navegador con document y SDK falsos. Comprueba nuestra lógica; el
// comportamiento real de CAF y del navegador del equipo queda para el piloto.
function cargarEnNavegadorFalso({ protocolo = 'https:', conSdk = true, ultima = null, temporizadorInmediato = false } = {}) {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const elementos = { pantalla: { style: {} }, mensaje: { style: {} } };
  const salida = { enviados: [], escuchas: {}, inicio: null, reemplazos: [], elementos };
  const almacen = new Map(ultima ? [['tuapo.cast.ultimaUrl', ultima]] : []);
  const contexto = {
    addCustomMessageListener: (ns, f) => { salida.escuchas[ns] = f; },
    sendCustomMessage: (ns, id, m) => salida.enviados.push({ ns, id, m }),
    start: (o) => { salida.inicio = o; },
  };
  const entorno = {
    URL,
    // La navegación se pospone 500 ms y el límite del iframe 10 s: solo el primero corre de inmediato.
    setTimeout: (f, ms) => { if (ms === 500 || temporizadorInmediato) f(); return 1; },
    clearTimeout: () => {},
    document: { getElementById: (id) => elementos[id] },
    location: { protocol: protocolo },
    window: { location: { replace: (u) => salida.reemplazos.push(u) } },
    localStorage: { getItem: (k) => almacen.get(k) ?? null, setItem: (k, v) => almacen.set(k, v) },
  };
  if (conSdk) {
    entorno.cast = { framework: {
      CastReceiverContext: { getInstance: () => contexto },
      CastReceiverOptions: function CastReceiverOptions() {},
      system: { MessageType: { JSON: 'JSON' } },
    } };
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../receptor/receptor.js'), 'utf8'), entorno);
  return salida;
}

test('arranca CAF con el namespace y sin cargar reproductores', () => {
  const s = cargarEnNavegadorFalso();
  assert.equal(s.inicio.customNamespaces[NS], 'JSON');
  assert.equal(s.inicio.disableIdleTimeout, true);
  assert.equal(s.inicio.skipPlayersLoad, true);
  assert.equal(s.inicio.maxInactivity, undefined);
});

test('receptor https + nodo http: acusa NAVEGACION y navega', () => {
  const s = cargarEnNavegadorFalso();
  const url = 'http://10.0.0.1:8787/tv/?pantalla=A';
  s.escuchas[NS]({ senderId: 'e', data: { type: 'CARGAR_URL', requestId: 7, url } });
  assert.equal(s.enviados[0].m.type, 'URL_ABIERTA');
  assert.equal(s.enviados[0].m.modo, 'NAVEGACION');
  assert.equal(s.enviados[0].m.requestId, 7);
  assert.equal(s.reemplazos[0], url);
});

test('receptor http: iframe que no carga a tiempo informa URL_ERROR', () => {
  const s = cargarEnNavegadorFalso({ protocolo: 'http:', temporizadorInmediato: true });
  const url = 'http://10.0.0.1:8787/tv/';
  s.escuchas[NS]({ senderId: 'e', data: { type: 'CARGAR_URL', requestId: 1, url } });
  assert.equal(s.elementos.pantalla.src, url);
  assert.equal(s.enviados[0].m.type, 'URL_ERROR');
});

test('receptor http: acusa IFRAME al cargar y no recarga la misma URL', () => {
  const s = cargarEnNavegadorFalso({ protocolo: 'http:' });
  const url = 'http://10.0.0.1:8787/tv/';
  const f = s.elementos.pantalla;
  s.escuchas[NS]({ senderId: 'e', data: { type: 'CARGAR_URL', requestId: 1, url } });
  assert.equal(s.enviados.length, 0, 'sin acuse antes de cargar');
  f.onload();
  assert.equal(s.enviados[0].m.modo, 'IFRAME');
  assert.equal(f.style.display, 'block');
  f.src = 'marca';
  s.escuchas[NS]({ senderId: 'e', data: { type: 'CARGAR_URL', requestId: 2, url } });
  assert.equal(f.src, 'marca', 'no recarga');
  assert.equal(s.enviados[1].m.requestId, 2);
});

test('rechaza URL externa sin tocar la pantalla', () => {
  const s = cargarEnNavegadorFalso({ protocolo: 'http:' });
  s.escuchas[NS]({ senderId: 'e', data: { type: 'CARGAR_URL', requestId: 1, url: 'https://example.com/tv/' } });
  assert.equal(s.enviados[0].m.type, 'URL_RECHAZADA');
  assert.equal(s.elementos.pantalla.src, undefined);
});

test('sin SDK: lo dice en pantalla, sin afirmar que funcione', () => {
  const s = cargarEnNavegadorFalso({ conSdk: false });
  assert.match(s.elementos.mensaje.textContent, /No cargó el SDK/);
});

test('sin SDK, con receptor http y última URL: intenta reabrirla', () => {
  const s = cargarEnNavegadorFalso({ conSdk: false, protocolo: 'http:', ultima: 'http://10.0.0.1/tv/' });
  assert.equal(s.elementos.pantalla.src, 'http://10.0.0.1/tv/');
});
