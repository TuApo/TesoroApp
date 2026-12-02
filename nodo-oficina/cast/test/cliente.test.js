'use strict';
/*
 * Estas pruebas validan el protocolo contra un SIMULADOR PROPIO, no contra Google.
 * Pasarlas NO significa que el adaptador funcione con un Chromecast real.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearCast, esIpv4Privada, validarUrlPantalla } = require('../index');
const { ServidorFalso, generarCertificado, NS } = require('./servidor-falso');

const APP = 'ABCD1234';
const URL_TV = 'http://192.168.1.10:8787/tv/?pantalla=PAN1';
const TIEMPOS = {
  conexionMs: 1000, peticionMs: 1000, latidoMs: 50, inactividadMs: 200, namespaceMs: 300,
  sondeoNamespaceMs: 20, confirmacionMs: 200, esperaInicialMs: 20, esperaMaxMs: 80, estabilidadMs: 5000, detenerMs: 300,
};

const certificado = generarCertificado();

function hasta(condicion, ms = 3000) {
  return new Promise((resolver, rechazar) => {
    const inicio = Date.now();
    const i = setInterval(() => {
      if (condicion()) { clearInterval(i); resolver(); }
      else if (Date.now() - inicio > ms) { clearInterval(i); rechazar(new Error(`condición no cumplida: ${condicion}`)); }
    }, 5);
  });
}

async function entorno(t, opcionesServidor) {
  const servidor = await new ServidorFalso(certificado, opcionesServidor).iniciar();
  const errores = [];
  const eventos = [];
  const cast = crearCast({ appId: APP, tiempos: TIEMPOS, permitirLoopbackSoloPruebas: true });
  cast.on('error', (e) => errores.push(e));
  cast.on('reconectando', (d) => eventos.push(d));
  t.after(async () => {
    await cast.detener();
    await servidor.cerrar();
  });
  const lanzar = (url = URL_TV) => cast.lanzar({ ip: '127.0.0.1', puerto: servidor.puerto, urlPantalla: url });
  return { servidor, cast, errores, eventos, lanzar };
}

test('handshake: CONNECT antes de todo, luego GET_STATUS', async (t) => {
  const { servidor, lanzar } = await entorno(t);
  await lanzar();
  const [primero, segundo] = servidor.mensajes;
  assert.deepEqual([primero.namespace, primero.destino, primero.datos.type], [NS.conexion, 'receiver-0', 'CONNECT']);
  assert.deepEqual([segundo.namespace, segundo.datos.type], [NS.receptor, 'GET_STATUS']);
});

test('LAUNCH lleva el appId y envía la URL por el namespace propio tras conectar al transporte', async (t) => {
  const { servidor, cast, lanzar } = await entorno(t);
  const r = await lanzar();
  assert.deepEqual(r, { confirmada: true, modo: 'IFRAME' });
  assert.equal(servidor.de('LAUNCH')[0].datos.appId, APP);

  const conexionTransporte = servidor.mensajes.findIndex((m) => m.datos.type === 'CONNECT' && m.destino === 'transporte-1');
  const carga = servidor.mensajes.findIndex((m) => m.datos.type === 'CARGAR_URL');
  assert.ok(conexionTransporte > 0 && carga > conexionTransporte);
  const enviado = servidor.mensajes[carga];
  assert.equal(enviado.namespace, NS.turnos);
  assert.equal(enviado.destino, 'transporte-1');
  assert.equal(new URL(enviado.datos.url).searchParams.get('tipo'), 'CHROMECAST');
  assert.equal(new URL(enviado.datos.url).searchParams.get('pantalla'), 'PAN1');

  const e = cast.estado();
  assert.equal(e.estado, 'ACTIVO');
  assert.equal(e.urlConfirmada, true);
  assert.equal(e.sessionId, 'sesion-1');
  assert.equal(e.experimental, true);
  assert.equal(e.requiereInternet, 'SIN_CONFIRMAR');
});

test('heartbeat: envía PING periódicos y contesta PING con PONG', async (t) => {
  const { servidor, lanzar } = await entorno(t, {
    alConectar: (s, srv) => setTimeout(() => srv.enviar(s, 'receiver-0', 'sender-0', NS.latido, { type: 'PING' }), 30),
  });
  await lanzar();
  await hasta(() => servidor.de('PING').length >= 3 && servidor.de('PONG').length >= 1);
  assert.equal(servidor.de('PING')[0].destino, 'receiver-0');
});

test('sin PONG corta por latido perdido y reconecta', async (t) => {
  const { servidor, errores, lanzar } = await entorno(t, { responderLatido: false });
  await lanzar();
  await hasta(() => errores.some((e) => e.codigo === 'LATIDO_PERDIDO') && servidor.conexiones >= 2);
});

test('desconexión: reconecta con espera creciente, reengancha la sesión sin relanzar', async (t) => {
  const { servidor, cast, eventos, lanzar } = await entorno(t);
  await lanzar();
  servidor.cortarConexiones();
  await hasta(() => servidor.conexiones >= 2 && cast.estado().estado === 'ACTIVO');
  assert.equal(servidor.de('LAUNCH').length, 1, 'no debe recargar el receptor');
  assert.equal(servidor.de('CARGAR_URL').length, 2);
  servidor.cortarConexiones();
  await hasta(() => servidor.conexiones >= 3 && cast.estado().estado === 'ACTIVO');
  assert.deepEqual(eventos.map((e) => e.esperaMs), [20, 40]);
});

test('la espera crece hasta el máximo con el equipo apagado y se recupera al volver', async (t) => {
  const { servidor, cast, eventos, lanzar } = await entorno(t);
  const puerto = servidor.puerto;
  await lanzar();
  await new Promise((r) => { servidor.servidor.close(r); servidor.cortarConexiones(); });
  await hasta(() => eventos.length >= 4);
  assert.deepEqual(eventos.slice(0, 4).map((e) => e.esperaMs), [20, 40, 80, 80]);
  const nuevo = await new ServidorFalso(certificado).iniciar(puerto);
  t.after(() => nuevo.cerrar());
  await hasta(() => cast.estado().estado === 'ACTIVO');
  assert.equal(nuevo.de('LAUNCH').length, 1, 'equipo reiniciado sin app: se relanza');
  await cast.detener();
});

test('si el receptor termina por su cuenta, relanza con espera', async (t) => {
  const { servidor, cast, lanzar } = await entorno(t);
  await lanzar();
  servidor.app = null;
  servidor.difundirEstado();
  await hasta(() => servidor.de('LAUNCH').length === 2 && cast.estado().estado === 'ACTIVO');
  assert.equal(cast.estado().sessionId, 'sesion-2');
});

test('otra app ocupa el equipo: no se la arrebata y retoma al quedar libre', async (t) => {
  const { servidor, cast, lanzar } = await entorno(t);
  const desplazado = [];
  cast.on('desplazado', (d) => desplazado.push(d));
  await lanzar();
  servidor.app = { appId: 'CC1AD845', displayName: 'Otra', sessionId: 'x', transportId: 'y', namespaces: [] };
  servidor.difundirEstado();
  await hasta(() => cast.estado().estado === 'DESPLAZADO');
  assert.equal(desplazado[0].appId, 'CC1AD845');
  assert.equal(servidor.de('LAUNCH').length, 1);
  servidor.app = null;
  servidor.difundirEstado();
  await hasta(() => cast.estado().estado === 'ACTIVO');
  assert.equal(servidor.de('LAUNCH').length, 2);
});

test('detener: STOP, CLOSE y sin reconexión', async (t) => {
  const { servidor, cast, errores, lanzar } = await entorno(t);
  await lanzar();
  await cast.detener();
  assert.equal(servidor.de('STOP')[0].datos.sessionId, 'sesion-1');
  await hasta(() => servidor.de('CLOSE').length >= 1);
  const conexiones = servidor.conexiones;
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(servidor.conexiones, conexiones);
  assert.equal(cast.estado().estado, 'INACTIVO');
  assert.deepEqual(errores, []);
});

test('rechaza IP pública sin abrir conexión', async (t) => {
  const { servidor } = await entorno(t);
  const cast = crearCast({ appId: APP });
  for (const ip of ['8.8.8.8', '172.32.0.1', '11.0.0.1', '169.254.1.1', '127.0.0.1', 'chromecast.local', '::1', 'fc00::1', '010.0.0.1', '']) {
    await assert.rejects(cast.lanzar({ ip, urlPantalla: URL_TV }), { codigo: 'IP_NO_PRIVADA' }, ip);
  }
  assert.equal(servidor.conexiones, 0);
});

test('reconoce los rangos privados y sus bordes', () => {
  for (const ip of ['10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.0.1']) assert.ok(esIpv4Privada(ip), ip);
  for (const ip of ['9.255.255.255', '172.15.0.1', '172.32.0.1', '192.167.0.1', '192.169.0.1', '256.0.0.1']) assert.ok(!esIpv4Privada(ip), ip);
});

test('rechaza URL de pantalla ajena a /tv en IP privada', () => {
  const privada = esIpv4Privada;
  for (const url of ['http://example.com/tv/', 'http://8.8.8.8/tv/', 'http://10.0.0.1/admin', 'file:///tv/', 'http://u:p@10.0.0.1/tv/', 'http://10.0.0.1/tvx', 'nada']) {
    assert.throws(() => validarUrlPantalla(url, privada), { codigo: 'URL_INVALIDA' }, url);
  }
  assert.match(validarUrlPantalla('http://10.0.0.1:8787/tv', privada), /tipo=CHROMECAST/);
  assert.match(validarUrlPantalla('http://10.0.0.1/tv/?tipo=OTRO', privada), /tipo=OTRO/);
});

test('appId inválido se rechaza al crear', () => {
  assert.throws(() => crearCast({ appId: 'corto' }), { codigo: 'APP_ID_INVALIDO' });
  assert.throws(() => crearCast({}), { codigo: 'APP_ID_INVALIDO' });
});

test('marco malformado: longitud absurda corta, avisa y reconecta', async (t) => {
  let veces = 0;
  const { servidor, cast, errores, lanzar } = await entorno(t, {
    alConectar: (s) => {
      if (++veces === 2) s.write(Buffer.from([0x7f, 0xff, 0xff, 0xff]));
    },
  });
  await lanzar();
  servidor.cortarConexiones();
  await hasta(() => errores.some((e) => e.codigo === 'MARCO_MALFORMADO'));
  await hasta(() => servidor.conexiones >= 3 && cast.estado().estado === 'ACTIVO');
  assert.equal(cast.estado().ultimoError.codigo, 'MARCO_MALFORMADO');
});

test('protobuf basura y JSON inválido cuentan como malformados', async (t) => {
  for (const [nombre, envenenar] of [
    ['protobuf', (s) => s.write(Buffer.from([0, 0, 0, 2, 0x0b, 0x00]))],
    ['json', (s) => s.write(require('../castmessage').codificarMarco({
      origen: 'receiver-0', destino: 'sender-0', namespace: NS.receptor, carga: 'no-json',
    }))],
  ]) {
    await t.test(nombre, async (st) => {
      const { servidor, errores, lanzar } = await entorno(st);
      await lanzar();
      for (const s of servidor.sockets) envenenar(s);
      await hasta(() => errores.some((e) => e.codigo === 'MARCO_MALFORMADO') && servidor.conexiones >= 2);
    });
  }
});

test('LAUNCH_ERROR: lanzar rechaza con el código y sigue reintentando', async (t) => {
  const { servidor, errores, lanzar } = await entorno(t, { rechazarLanzamiento: true });
  await assert.rejects(lanzar(), { codigo: 'LAUNCH_ERROR' });
  await hasta(() => servidor.de('LAUNCH').length >= 2);
  assert.ok(errores.some((e) => e.codigo === 'LAUNCH_ERROR'));
});

test('el receptor nunca publica el namespace: error claro', async (t) => {
  const { lanzar } = await entorno(t, { sinNamespace: true });
  await assert.rejects(lanzar(), { codigo: 'NAMESPACE_AUSENTE' });
});

test('URL enviada sin acuse: no se marca como confirmada', async (t) => {
  const { cast, errores, lanzar } = await entorno(t, { respuestaUrl: null });
  const r = await lanzar();
  assert.equal(r.confirmada, false);
  assert.equal(cast.estado().urlConfirmada, false);
  assert.equal(cast.estado().estado, 'ACTIVO');
  assert.ok(errores.some((e) => e.codigo === 'SIN_CONFIRMACION'));
});

test('URL rechazada por el receptor es definitiva: no reintenta', async (t) => {
  const { servidor, cast, lanzar } = await entorno(t, { respuestaUrl: { type: 'URL_RECHAZADA', motivo: 'no' } });
  await assert.rejects(lanzar(), { codigo: 'URL_RECHAZADA' });
  const conexiones = servidor.conexiones;
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(servidor.conexiones, conexiones);
  assert.equal(cast.estado().estado, 'ERROR');
});

test('modo NAVEGACION: al reconectar no reenvía ni relanza la misma sesión', async (t) => {
  const { servidor, cast, lanzar } = await entorno(t, { respuestaUrl: { type: 'URL_ABIERTA', modo: 'NAVEGACION' } });
  await lanzar();
  assert.equal(cast.estado().modoApertura, 'NAVEGACION');
  servidor.app.namespaces = [];
  servidor.cortarConexiones();
  await hasta(() => servidor.conexiones >= 2 && cast.estado().estado === 'ACTIVO');
  assert.equal(servidor.de('LAUNCH').length, 1);
  assert.equal(servidor.de('CARGAR_URL').length, 1);
});

test('lanzar explícito sobre sesión sin canal: STOP y LAUNCH', async (t) => {
  const { servidor, cast, lanzar } = await entorno(t, { respuestaUrl: { type: 'URL_ABIERTA', modo: 'NAVEGACION' } });
  await lanzar();
  servidor.app.namespaces = [];
  await lanzar();
  assert.equal(servidor.de('STOP').length, 1);
  assert.equal(servidor.de('LAUNCH').length, 2);
  assert.equal(cast.estado().sessionId, 'sesion-2');
});

test('sin oyente de error el proceso no se cae', async (t) => {
  const servidor = await new ServidorFalso(certificado).iniciar();
  const cast = crearCast({ appId: APP, tiempos: TIEMPOS, permitirLoopbackSoloPruebas: true });
  t.after(async () => { await cast.detener(); await servidor.cerrar(); });
  await cast.lanzar({ ip: '127.0.0.1', puerto: servidor.puerto, urlPantalla: URL_TV });
  for (const s of servidor.sockets) s.write(Buffer.from([0, 0, 0, 0]));
  await hasta(() => cast.estado().ultimoError && cast.estado().ultimoError.codigo === 'MARCO_MALFORMADO');
});
