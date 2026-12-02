'use strict';
/** API compatible, seguridad, emparejamiento, media, baliza y bundle (§5, §6, §10). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const {
  montar, aIsla, K, escucharSse, esperar, clienteDe, dirTmp, IDS, CODIGO_PANTALLA, CODIGO_KIOSCO,
} = require('./ayuda');
const { SimuladorNube } = require('./simulador-nube');
const { ipPrivada, crearCifrador, ahoraConZona } = require('../lib/util');
const { firmarBaliza, verificarBaliza, iniciarBaliza, escucharBaliza } = require('../lib/baliza');
const { faltaParaFinalizar, recortarNombre } = require('../lib/motor');

const PUB = '/api/v1/public/turnos';
const OPS = '/api/v1/turnos';

// Claves exactas de TurnoOut: si Java agrega o renombra algo, esta prueba lo pide.
const CAMPOS_TURNO = [
  'id', 'oficina_id', 'servicio_id', 'servicio_nombre', 'servicio_color', 'fecha', 'numero', 'codigo', 'estado', 'prioridad', 'canal', 'documento', 'nombre', 'telefono', 'correo',
  'empresa_usuaria_ref', 'empresa_usuaria_nombre', 'punto_id', 'punto_nombre', 'punto_tipo', 'asignado_punto_id', 'asignado_punto_nombre', 'asignado_usuario_ref', 'asignado_usuario_nombre',
  'persona_ref', 'persona_origen', 'atendido_por', 'atendido_por_nombre', 'area_id', 'area_nombre', 'area_referencia', 'creado_en', 'llamado_en', 'iniciado_en', 'finalizado_en', 'espera_seg',
  'atencion_seg', 'llamadas', 'motivo', 'observaciones', 'clasificacion', 'clasificacion_nombre', 'devuelto_en', 'devuelto_motivo', 'devoluciones', 'agendado_para', 'confirmado_en',
  'formulario_estado', 'formulario_paso', 'formulario_etiqueta', 'formulario_url', 'formulario_listo', 'escalado_en', 'escalado_motivo', 'remoto', 'atendido_desde_oficina_id',
  'atendido_desde_oficina_nombre', 'video_estado', 'delante', 'espera_estimada_min',
];

test('el JSON de TurnoOut lleva exactamente los campos de TurnoDtos, en snake_case', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const r = await m.cliente.post(`${OPS}/oficinas/${IDS.oficina}/turnos`, { servicio_id: IDS.servicioA, documento: '123', nombre: 'CAMILO ANDRES HERRERA GOMEZ' });
  assert.equal(r.status, 201);
  assert.deepEqual(Object.keys(r.json.turno).sort(), [...CAMPOS_TURNO].sort());
  assert.deepEqual(Object.keys(r.json).sort(), ['area_nombre', 'area_referencia', 'escalado_a', 'escalado_motivo', 'mensaje', 'oficina_codigo', 'oficina_nombre', 'servicio_nombre', 'turno', 'url_seguimiento'].sort());
  assert.equal(r.json.turno.canal, 'RECEPCION');
  assert.match(r.json.turno.creado_en, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/, 'LocalDateTime sin zona, como Jackson');
  assert.equal(r.json.turno.nombre, 'CAMILO ANDRES HERRERA GOMEZ');

  const v = await m.cliente.get(`${PUB}/pantalla/${CODIGO_PANTALLA}`);
  const enTv = v.json.en_espera[0];
  assert.deepEqual(Object.keys(enTv).sort(), [...CAMPOS_TURNO].sort());
  assert.equal(enTv.documento, null);
  assert.equal(enTv.nombre, 'CAMILO H.', 'recortado como en aDtoPublico');
  assert.equal(enTv.telefono, null);
});

test('la pantalla responde la forma de VistaPantallaOut, con su diseño y su configuración de la foto', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const v = await m.cliente.get(`${PUB}/pantalla/${CODIGO_PANTALLA.toLowerCase()}`);
  assert.equal(v.status, 200);
  for (const c of ['pantalla_id', 'nombre', 'layout', 'orientacion', 'tema', 'estilo_json', 'mostrar_reloj', 'mostrar_croquis', 'sonido', 'voz', 'voz_plantilla', 'turnos_visibles', 'oficina_id', 'oficina_nombre', 'en_curso', 'en_espera', 'piezas', 'croquis', 'diseno', 'voz_marca', 'avisos', 'generado_en']) {
    assert.ok(c in v.json, `falta ${c}`);
  }
  assert.equal((await m.cliente.get(`${PUB}/pantalla/NO-EXISTE`)).status, 404);
  assert.equal((await m.cliente.get(`${PUB}/pantalla/${CODIGO_PANTALLA}/diseno`)).json.origen, 'NINGUNO');
  assert.deepEqual((await m.cliente.get(`${PUB}/pantalla/${CODIGO_PANTALLA}/avisos`)).json, []);
  assert.equal((await m.cliente.get(`${PUB}/pantalla/${CODIGO_PANTALLA}/piezas`)).json.length, 1);
});

test('§6.6 en ISLA se saltan YouTube y Vimeo; en NUBE no', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const yt = { id: 'y', tipo: 'YOUTUBE', url: 'https://youtu.be/x', activo: true };
  assert.equal(m.nodo.motor.piezasVigentes([yt], 'NUBE').length, 1);
  assert.equal(m.nodo.motor.piezasVigentes([yt], 'ISLA').length, 0);
});

test('SSE: conectado, latido y evento con la misma forma de EventoHub', async (t) => {
  const m = await montar({ opciones: { sseLatidoMs: 40 } });
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const s = escucharSse(`${m.nodo.url}${PUB}/pantalla/${CODIGO_PANTALLA}/eventos`);
  await esperar(() => s.eventos.find((e) => e.nombre === 'latido'), 3000, 'latido');
  assert.deepEqual(s.eventos[0], { nombre: 'conectado', datos: { ok: true } });
  assert.equal(typeof s.eventos.find((e) => e.nombre === 'latido').datos.t, 'number');
  s.cerrar();

  const asesor = escucharSse(`${m.nodo.url}${OPS}/eventos/mios`, { 'X-Token-Equipo': m.token, 'X-Usuario-Id': IDS.asesor });
  await esperar(() => asesor.eventos.length, 3000, 'conexión del asesor');
  await aIsla(m);
  await m.cliente.post(`${OPS}/atencion/abrir`, { punto_id: IDS.punto1 });
  const k = await K(m.cliente, 'sse');
  await m.cliente.post(`${OPS}/atencion/llamar`, { punto_id: IDS.punto1, turno_id: k.json.turno_id });
  const ev = await esperar(() => asesor.eventos.find((e) => e.nombre === 'turno-llamado'), 3000, 'turno-llamado del asesor');
  assert.equal(ev.datos.codigo, 'A-501');
  asesor.cerrar();
});

test('la TV recibe cada rellamado con `llamadas` mayor, en ISLA y en NUBE; /logos sirve el logo por defecto', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const logo = await fetch(`${m.nodo.url}/logos/logo_alianza.svg`);
  assert.equal(logo.status, 200);
  assert.match(logo.headers.get('content-type'), /svg/);

  const tv = escucharSse(`${m.nodo.url}${PUB}/pantalla/${CODIGO_PANTALLA}/eventos`);
  t.after(() => tv.cerrar());
  const llamadasDe = (codigo) => tv.eventos.filter((e) => e.nombre === 'turno-llamado' && e.datos.codigo === codigo).map((e) => e.datos.llamadas);

  // NUBE: el asesor llama en la nube; el nodo lo saca del espejo al ver que `llamadas` cambió.
  const n = await K(m.cliente, 'tv-nube');
  for (let i = 1; i <= 2; i += 1) {
    m.sim.moverEnNube(n.json.turno_id, { estado: 'LLAMADO', llamadas: i, punto_id: IDS.punto1 });
    await m.nodo.modos.traerCambios();
  }
  await esperar(() => llamadasDe(n.json.codigo).length >= 2, 3000, 'rellamado en NUBE');
  assert.deepEqual(llamadasDe(n.json.codigo), [1, 2]);
  m.sim.moverEnNube(n.json.turno_id, { estado: 'FINALIZADO' });
  await m.nodo.modos.traerCambios();

  await aIsla(m);
  await m.cliente.post(`${OPS}/atencion/abrir`, { punto_id: IDS.punto1 });
  const k = await K(m.cliente, 'tv-isla');
  for (let i = 0; i < 3; i += 1) await m.cliente.post(`${OPS}/atencion/llamar`, { punto_id: IDS.punto1, turno_id: k.json.turno_id });
  await esperar(() => llamadasDe(k.json.codigo).length >= 3, 3000, 'rellamados en ISLA');
  assert.deepEqual(llamadasDe(k.json.codigo), [1, 2, 3]);
});

test('máquina de estados: las reglas de TurnoService, con sus mensajes', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const c = m.cliente;
  const otro = clienteDe(m.nodo.url, m.token);
  const comoDos = { 'X-Usuario-Id': IDS.asesor2 };

  assert.equal((await c.post(`${OPS}/atencion/abrir`, { punto_id: 'no-existe' })).status, 404);
  assert.equal((await c.post(`${OPS}/atencion/abrir`, { punto_id: IDS.punto1 })).json.punto_nombre, 'Módulo 1');
  const a = await K(c, 'm1');
  const b = await K(c, 'm2');
  const ocupado = await otro.post(`${OPS}/atencion/abrir`, { punto_id: IDS.punto1 }, comoDos);
  assert.equal(ocupado.status, 409);
  assert.equal(ocupado.json.message, 'El puesto lo tiene abierto Asesora Uno');

  assert.equal((await c.post(`${OPS}/atencion/iniciar/${a.json.turno_id}`)).json.message, 'El turno no esta llamado');
  const ll = await c.post(`${OPS}/atencion/llamar`, { punto_id: IDS.punto1 });
  assert.equal(ll.json.id, a.json.turno_id, 'la cola por orden de llegada');
  assert.equal(ll.json.llamadas, 1);

  const sinCerrar = await c.post(`${OPS}/atencion/llamar`, { punto_id: IDS.punto1 });
  assert.equal(sinCerrar.status, 409);
  assert.equal(sinCerrar.json.message, `Ya tiene el turno ${a.json.codigo} sin cerrar`);
  const re = await c.post(`${OPS}/atencion/llamar`, { punto_id: IDS.punto1, turno_id: a.json.turno_id });
  assert.equal(re.json.llamadas, 2, 'rellamado');

  const ajeno = await otro.post(`${OPS}/atencion/iniciar/${a.json.turno_id}`, {}, comoDos);
  assert.equal(ajeno.status, 403);
  assert.equal(ajeno.json.message, 'El turno lo esta atendiendo Asesora Uno');

  const ap = await c.post(`${OPS}/atencion/aplazar/${a.json.turno_id}`, { motivo: 'Un momento' });
  assert.equal(ap.json.estado, 'EN_ESPERA');
  assert.equal(ap.json.prioridad, 'PREFERENCIAL', 'no se castiga');
  assert.equal(ap.json.devoluciones, 1);
  assert.equal(ap.json.atendido_por, null);

  const sig = await c.post(`${OPS}/atencion/llamar`, { punto_id: IDS.punto1 });
  assert.equal(sig.json.id, a.json.turno_id, 'el preferencial va primero');
  const dev = await c.post(`${OPS}/atencion/cerrar-puesto`);
  assert.equal(dev.json.sin_puesto, true);
  assert.equal((await c.get(`${OPS}/turnos/${a.json.turno_id}`)).json.devoluciones, 2, 'cerrar puesto lo devuelve');

  assert.equal((await c.post(`${OPS}/atencion/cerrar`, { turno_id: b.json.turno_id, resultado: 'RARO' })).json.message, 'Resultado no valido');
  const np = await c.post(`${OPS}/atencion/cerrar`, { turno_id: b.json.turno_id, resultado: 'NO_SE_PRESENTO', motivo: 'Se fue' });
  assert.equal(np.json.estado, 'NO_SE_PRESENTO', 'no exige clasificación');
  assert.equal(np.json.clasificacion, null);
  assert.ok(np.json.espera_seg != null);

  const cn = await c.post(`${OPS}/turnos/${a.json.turno_id}/cancelar`, { motivo: 'Desistió' });
  assert.equal(cn.json.estado, 'CANCELADO');
  assert.equal((await c.post(`${OPS}/turnos/${a.json.turno_id}/cancelar`, {})).json.message, 'El turno ya no esta en espera');

  const eventos = await c.get(`${OPS}/turnos/${a.json.turno_id}/eventos`);
  assert.deepEqual(eventos.json.map((e) => e.tipo), ['CREADO', 'LLAMADO', 'RELLAMADO', 'APLAZADO', 'LLAMADO', 'DEVUELTO', 'CANCELADO']);

  // Reglas puras contra ReglasCierreTest.
  assert.equal(faltaParaFinalizar('ATENDIDO', null, null, new Set()), 'Para finalizar hay que elegir una clasificación y dejar una nota de lo que se hizo');
  assert.equal(faltaParaFinalizar('ATENDIDO', 'X', 'ab', new Set(['X'])), 'Para finalizar hay que dejar una nota de lo que se hizo');
  assert.equal(faltaParaFinalizar('CANCELADO', null, null, new Set()), null);
  assert.equal(recortarNombre('CAMILO HERRERA'), 'CAMILO H.');
  assert.equal(recortarNombre('CAMILO'), 'CAMILO');
});

test('escalado, cupo, documento obligatorio y turno reservado (las reglas de emisión)', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const k = await m.cliente.post(`${OPS}/oficinas/${IDS.oficina}/turnos`, { servicio_id: IDS.servicioA });
  assert.equal(k.json.escalado_a, 'Jefa Prueba', 'sin nadie en turno queda a cargo del jefe');
  assert.match(k.json.mensaje, /quedó a cargo de Jefa Prueba/);
  assert.equal(k.json.turno.asignado_usuario_ref, IDS.jefe);

  const s = await m.nodo.motor.uno('servicio', IDS.servicioB);
  await m.nodo.motor.guardarCat('servicio', s.id, { ...s, cupo_diario: 1, requiere_documento: true, verificar_formulario: true });
  const sinDoc = await m.cliente.post(`${OPS}/oficinas/${IDS.oficina}/turnos`, { servicio_id: IDS.servicioB });
  assert.equal(sinDoc.status, 400);
  const ok = await m.cliente.post(`${OPS}/oficinas/${IDS.oficina}/turnos`, { servicio_id: IDS.servicioB, documento: '1' });
  assert.equal(ok.json.turno.formulario_estado, 'DESCONOCIDO', '§4.5 sin contratación: nunca bloquea');
  assert.equal(ok.json.turno.formulario_etiqueta, 'Formulario sin verificar');
  const lleno = await m.cliente.post(`${OPS}/oficinas/${IDS.oficina}/turnos`, { servicio_id: IDS.servicioB, documento: '2' });
  assert.equal(lleno.status, 409);
  assert.equal(lleno.json.message, 'Se agotaron los turnos de hoy para Contratación');
});

test('§5 edición en cualquier modo: 503 SOLO_CON_INTERNET; sin token en lectura de asesor: 401', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  for (const [metodo, ruta] of [['post', `${OPS}/oficinas`], ['post', `${OPS}/vistas`], ['put', `${OPS}/servicios/${IDS.servicioA}`], ['get', `${OPS}/vistas`], ['post', `${OPS}/oficinas/${IDS.oficina}/apoyo`]]) {
    const r = await m.cliente[metodo](ruta);
    assert.equal(r.status, 503, ruta);
    assert.equal(r.json.codigo, 'SOLO_CON_INTERNET', ruta);
  }
  const anon = clienteDe(m.nodo.url);
  assert.equal((await anon.get(`${OPS}/oficinas/${IDS.oficina}/cola`)).status, 401);
  assert.equal((await anon.post(`${OPS}/atencion/llamar`, { punto_id: IDS.punto1 })).status, 401);
  assert.equal((await m.cliente.post(`${OPS}/atencion/llamar`, { punto_id: IDS.punto1 }, { 'X-Usuario-Id': '' })).status, 401, 'con equipo pero sin usuario');
});

test('§10 identidad: JWT se lee sin validar pero exige equipo; cada operación queda con usuario y equipo', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const jwt = `x.${Buffer.from(JSON.stringify({ sub: IDS.asesor2 })).toString('base64url')}.y`;
  const r = await fetch(`${m.nodo.url}${OPS}/atencion/abrir`, {
    method: 'POST',
    headers: { 'X-Token-Equipo': m.token, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ punto_id: IDS.punto1 }),
  });
  assert.equal(r.status, 200);
  const op = await m.nodo.db.get("SELECT usuario_id, usuario_nombre, dispositivo_id FROM op_log WHERE tipo='puesto.abrir'");
  assert.equal(op.usuario_id, IDS.asesor2);
  assert.equal(op.usuario_nombre, 'Asesor Dos');
  assert.equal(op.dispositivo_id, m.equipoId);
  const sinEquipo = await fetch(`${m.nodo.url}${OPS}/atencion/abrir`, { method: 'POST', headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(sinEquipo.status, 401, 'un JWT sin equipo no entra');
  assert.equal((await m.cliente.post(`${OPS}/atencion/llamar`, { punto_id: IDS.punto2 }, { 'X-Usuario-Id': 'fuera-del-roster', 'X-Usuario-Nombre': 'Rol%20Fuera' })).status, 404, 'fuera del roster opera (no hay turnos), §9.2');
});

test('§5 emparejar con PIN, un solo uso; revocar corta; con sesión admin de la nube también empareja', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const panel = (await m.cliente.get('/api/v1/nodo/panel')).json;
  assert.match(panel.pin_emparejamiento, /^\d{6}$/);
  const anon = clienteDe(m.nodo.url);
  assert.equal((await anon.post('/api/v1/nodo/equipos/emparejar', { pin: '000000', nombre: 'x' })).status, 401);
  const e = await anon.post('/api/v1/nodo/equipos/emparejar', { pin: panel.pin_emparejamiento, nombre: 'Recepción' });
  assert.equal(e.status, 201);
  assert.ok(e.json.token_equipo && e.json.equipo_id);
  assert.equal(e.json.secreto_baliza, m.sim.secretoOficina, 'el de oficina, nunca el del nodo');
  assert.equal((await anon.post('/api/v1/nodo/equipos/emparejar', { pin: panel.pin_emparejamiento, nombre: 'y' })).status, 401, 'un solo uso');
  const pc = clienteDe(m.nodo.url, e.json.token_equipo);
  assert.equal((await pc.get(`${OPS}/oficinas/${IDS.oficina}/cola`)).status, 200);
  assert.equal((await anon.post(`/api/v1/nodo/equipos/${e.json.equipo_id}/revocar`)).status, 200);
  assert.equal((await pc.get(`${OPS}/oficinas/${IDS.oficina}/cola`)).status, 401);
  const conJwt = await anon.post('/api/v1/nodo/equipos/emparejar', { nombre: 'z' }, { Authorization: 'Bearer admin-de-prueba' });
  assert.equal(conJwt.status, 201);
  assert.equal((await anon.post('/api/v1/nodo/equipos/emparejar', { nombre: 'z' }, { Authorization: 'Bearer otra' })).status, 401);
  const db = await m.nodo.db.get('SELECT token_hash FROM equipo LIMIT 1');
  assert.ok(!db.token_hash.includes(e.json.token_equipo), 'el token no se guarda en claro');
});

test('§8.1 info sin token y sin PII; panel desde otra IP exige token; CORS file:// y :8787', async (t) => {
  const m = await montar({ opciones: { ipDe: () => '192.168.1.50' } });
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const anon = clienteDe(m.nodo.url);
  const i = await anon.get('/api/v1/nodo/info', { Origin: 'null' });
  assert.equal(i.status, 200);
  assert.equal(i.json.modo, 'NUBE');
  assert.equal(i.json.oficina_nombre, 'Oficina Prueba');
  assert.equal(i.headers.get('access-control-allow-origin'), 'null');
  assert.equal((await anon.get('/api/v1/nodo/panel')).status, 401);
  assert.equal((await anon.post('/api/v1/nodo/registrar', { codigo: 'x' })).status, 403, 'registrar solo desde el propio equipo');
  const pre = await fetch(`${m.nodo.url}${OPS}/atencion/llamar`, {
    method: 'OPTIONS', headers: { Origin: 'http://192.168.1.10:8787', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-token-equipo', 'Access-Control-Request-Private-Network': 'true' },
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'http://192.168.1.10:8787');
  assert.match(pre.headers.get('access-control-allow-headers'), /X-Token-Equipo/);
  assert.equal(pre.headers.get('access-control-allow-private-network'), 'true');
  const ajena = await fetch(`${m.nodo.url}/api/v1/nodo/info`, { headers: { Origin: 'https://malo.example' } });
  assert.equal(ajena.headers.get('access-control-allow-origin'), null);
});

test('§10 IP no privada: se corta la conexión sin responder; las privadas sí', async (t) => {
  let ip = '181.49.0.10';
  const m = await montar({ opciones: { ipDe: () => ip } });
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await assert.rejects(fetch(`${m.nodo.url}/api/v1/nodo/info`));
  ip = '10.0.0.5';
  assert.equal((await fetch(`${m.nodo.url}/api/v1/nodo/info`)).status, 200);
  for (const pub of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '11.0.0.1', '::ffff:8.8.8.8', '2001:4860::1', '', null, 'basura']) assert.equal(ipPrivada(pub), false, String(pub));
  for (const pri of ['10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.1', '127.0.0.1', '169.254.1.1', '::1', 'fe80::1', 'fd00::1', '::ffff:192.168.1.5']) assert.equal(ipPrivada(pri), true, pri);
});

test('§10 límite de peticiones en la superficie pública', async (t) => {
  const m = await montar({ opciones: { limitePublico: 3 } });
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const r = [];
  for (let i = 0; i < 5; i += 1) r.push((await m.cliente.post(`${PUB}/kiosco/${CODIGO_KIOSCO}/latido`)).status);
  assert.deepEqual(r, [200, 200, 200, 429, 429]);
});

test('§3 PII cifrada en reposo: el documento no aparece en claro en el archivo de la base', async (t) => {
  const m = await montar();
  t.after(async () => { await m.sim.detener(); });
  await aIsla(m);
  const k = await K(m.cliente, 'pii', { documento: '9988776655' });
  await m.nodo.db.exec('PRAGMA wal_checkpoint(FULL)');
  const dir = m.dir;
  const crudo = Buffer.concat(fs.readdirSync(dir).filter((f) => f.startsWith('nodo.db')).map((f) => fs.readFileSync(path.join(dir, f))));
  assert.ok(!crudo.includes('9988776655'));
  assert.ok(!crudo.includes('Asesora Uno'), '§10: el roster también');
  assert.equal((await m.nodo.motor.turno(k.json.turno_id)).documento, '9988776655', 'se puede leer con la llave');
  const c = crearCifrador(crypto.randomBytes(32));
  assert.throws(() => c.descifrar(crearCifrador(crypto.randomBytes(32)).cifrar('x')), 'con otra llave no abre');
  await m.nodo.detener();
});

test('§6.6 media por sha256: baja, verifica, sirve con Range; reanuda; sha malo no se sirve; límite de disco', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const ruta = `${PUB}/media/${IDS.mediaImagen}/archivo`;
  const r = await fetch(`${m.nodo.url}${ruta}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(r.headers.get('accept-ranges'), 'bytes');
  assert.equal((await r.arrayBuffer()).byteLength, 50000);

  const parcial = await fetch(`${m.nodo.url}${ruta}`, { headers: { Range: 'bytes=100-199' } });
  assert.equal(parcial.status, 206);
  assert.equal(parcial.headers.get('content-range'), 'bytes 100-199/50000');
  assert.equal((await parcial.arrayBuffer()).byteLength, 100);

  await aIsla(m);
  assert.equal((await fetch(`${m.nodo.url}${ruta}`)).status, 200, 'sigue sin internet');
  assert.equal((await fetch(`${m.nodo.url}${PUB}/media/${crypto.randomUUID()}/archivo`)).status, 404);
  m.sim.restaurar();
  await m.nodo.modos.latir();

  // Reanudar: ya hay la mitad en .part; solo se pide el resto.
  const buf = crypto.randomBytes(40000);
  m.sim.agregarMedia('m-reanuda', buf, 'video/mp4', 'Video');
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  fs.writeFileSync(path.join(m.dir, 'media', `${sha}.part`), buf.subarray(0, 20000));
  await m.nodo.espejo.refrescarMedia();
  assert.ok(fs.existsSync(path.join(m.dir, 'media', sha)));
  assert.equal((await fetch(`${m.nodo.url}${PUB}/media/m-reanuda/archivo`)).headers.get('content-type'), 'video/mp4');

  // Corrupto: declara un sha que no es.
  m.sim.media.get('m-reanuda').sha256 = 'f'.repeat(64);
  await m.nodo.espejo.refrescarMedia();
  const res = await m.nodo.espejo.resumenMedia();
  assert.ok(res.faltantes.some((f) => f.media_id === 'm-reanuda' && f.estado === 'ERROR'));
  assert.ok(!fs.existsSync(path.join(m.dir, 'media', `${'f'.repeat(64)}`)));

  // Límite: lo que no cabe no se baja, y queda dicho.
  const big = crypto.randomBytes(1000);
  m.sim.agregarMedia('m-grande', big, 'image/png', 'Grande');
  m.nodo.espejo.limiteBytes = 1;
  await m.nodo.espejo.refrescarMedia();
  const e = (await m.nodo.espejo.resumenMedia()).faltantes.find((f) => f.media_id === 'm-grande');
  assert.equal(e.estado, 'EXCEDE_LIMITE');
  assert.ok((await m.cliente.get('/api/v1/nodo/panel')).json.media.excede_limite >= 1);
  assert.ok((await m.cliente.get('/api/v1/nodo/preparar')).json.excede_limite >= 1);
});

test('§6.5 emparejar televisor: mismo código hasta asignarse, luego ASIGNADO; comandos con acuse', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const tv = { reproductor_id: 'tv-1', tipo: 'NAVEGADOR', version: '1', resolucion: '1920x1080' };
  const a = await m.cliente.post(`${PUB}/reproductores/emparejar`, tv);
  assert.equal(a.json.estado, 'PENDIENTE');
  assert.match(a.json.codigo_emparejamiento, /^[A-HJ-NP-Z2-9]{6}$/, 'sin 0/O ni 1/I');
  assert.equal((await m.cliente.post(`${PUB}/reproductores/emparejar`, tv)).json.codigo_emparejamiento, a.json.codigo_emparejamiento);
  assert.equal((await m.cliente.post(`${OPS}/reproductores/asignar`, { codigo_emparejamiento: 'NOPE99', pantalla_id: IDS.pantalla })).status, 404);
  assert.equal((await m.cliente.post(`${OPS}/reproductores/asignar`, { codigo_emparejamiento: a.json.codigo_emparejamiento, pantalla_id: IDS.pantalla })).status, 200);
  const b = await m.cliente.post(`${PUB}/reproductores/emparejar`, tv);
  assert.equal(b.json.estado, 'ASIGNADO');
  assert.equal(b.json.codigo_pantalla, CODIGO_PANTALLA);

  const sse = escucharSse(`${m.nodo.url}${PUB}/pantalla/${CODIGO_PANTALLA}/eventos`);
  await esperar(() => sse.eventos.length, 3000, 'SSE');
  assert.equal((await m.cliente.post(`${OPS}/pantallas/${IDS.pantalla}/comando`, { comando: 'explotar' })).status, 400);
  const c = await m.cliente.post(`${OPS}/pantallas/${IDS.pantalla}/comando`, { comando: 'identificar' });
  assert.equal(c.status, 202);
  const ev = await esperar(() => sse.eventos.find((e) => e.nombre === 'comando'), 3000, 'comando');
  assert.equal(ev.datos.tipo, 'identificar');
  assert.equal(ev.datos.args.nombre, 'Sala');
  assert.equal(ev.datos.codigo_publico, CODIGO_PANTALLA);
  const pend = (await m.cliente.get(`${PUB}/pantalla/${CODIGO_PANTALLA}/comandos?reproductor_id=tv-1`)).json.comandos;
  assert.equal(pend.length, 1);
  await m.cliente.post(`${PUB}/pantalla/${CODIGO_PANTALLA}/latido`, { comandos_ok: [c.json.id] });
  assert.equal((await m.cliente.get(`${PUB}/pantalla/${CODIGO_PANTALLA}/comandos`)).json.comandos.length, 0, 'acusado');

  // Comando que baja de la nube con el latido.
  m.sim.comandosPendientes.push({ id: crypto.randomUUID(), tipo: 'recargar', args: {}, pantalla_id: IDS.pantalla, codigo_publico: CODIGO_PANTALLA });
  await m.nodo.modos.latir();
  await esperar(() => sse.eventos.find((e) => e.nombre === 'comando' && e.datos.tipo === 'recargar'), 3000, 'comando de la nube');
  sse.cerrar();
});

test('§9.2 un código del TV sube en el latido y la asignación hecha en la web baja en la respuesta', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const tv = { reproductor_id: 'tv-web', tipo: 'ANDROID_TV', version: '1', resolucion: '1280x720' };
  const a = await m.cliente.post(`${PUB}/reproductores/emparejar`, tv);
  await m.nodo.modos.latir();
  assert.deepEqual(m.sim.latidos.at(-1).emparejamientos, [{ codigo_emparejamiento: a.json.codigo_emparejamiento, ...tv }]);

  m.sim.asignaciones.push({ codigo_emparejamiento: a.json.codigo_emparejamiento, reproductor_id: 'tv-web', pantalla_id: IDS.pantalla, codigo_pantalla: CODIGO_PANTALLA, nombre_pantalla: 'Sala' });
  await m.nodo.modos.latir();
  await esperar(async () => (await m.cliente.post(`${PUB}/reproductores/emparejar`, tv)).json.estado === 'ASIGNADO', 3000, 'asignación');
  await m.nodo.modos.latir();
  assert.deepEqual(m.sim.latidos.at(-1).emparejamientos, [], 'ya no se anuncia');
});

test('§6.4 estado de pantalla: sin latido CAIDA, EN_LINEA, SIN_AUDIO, ERROR; se sube con el latido del nodo', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const mon = async () => (await m.cliente.get(`${OPS}/oficinas/${IDS.oficina}/pantallas/monitor`)).json[0];
  assert.equal((await mon()).estado, 'CAIDA');
  const latido = (d) => m.cliente.post(`${PUB}/pantalla/${CODIGO_PANTALLA}/latido`, d);
  await latido({ reproductor_id: 'r', tipo: 'ANDROID_TV', pieza_nombre: 'Campaña', audio_desbloqueado: true });
  const e = await mon();
  assert.equal(e.estado, 'EN_LINEA');
  assert.equal(e.pieza_nombre, 'Campaña');
  assert.equal(e.tipo, 'ANDROID_TV');
  await latido({ audio_desbloqueado: false });
  assert.equal((await mon()).estado, 'SIN_AUDIO');
  await latido({ ultimo_error: 'video' });
  assert.equal((await mon()).estado, 'ERROR');
  assert.equal((await m.cliente.post(`${PUB}/pantalla/${CODIGO_PANTALLA}/latido`)).status, 200, 'cuerpo opcional, compatible con el actual');

  await m.nodo.db.run('UPDATE pantalla_estado SET recibido=?', [Date.now() - 100000]);
  assert.equal((await mon()).estado, 'INESTABLE');
  await m.nodo.db.run('UPDATE pantalla_estado SET recibido=?', [Date.now() - 200000]);
  assert.equal((await mon()).estado, 'CAIDA');

  await m.nodo.modos.latir();
  const ultimo = m.sim.latidos.at(-1);
  assert.equal(ultimo.pantallas[0].codigo_publico, CODIGO_PANTALLA);
  assert.ok('disco_libre_bytes' in ultimo);
});

test('§9.5 kiosco: configuración y forma exacta del tiquete; servicio no visible y documento obligatorio', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const g = await m.cliente.get(`${PUB}/kiosco/${CODIGO_KIOSCO}`);
  assert.equal(g.status, 200);
  assert.equal(g.json.pide_documento, 'OPCIONAL');
  assert.equal(g.json.cola.en_espera, 0);
  assert.equal((await m.cliente.get(`${PUB}/kiosco/NO-EXISTE`)).status, 404);
  await aIsla(m);
  const k = await K(m.cliente, 'kk');
  assert.deepEqual(Object.keys(k.json).sort(), ['area_nombre', 'area_referencia', 'codigo', 'creado_en', 'delante', 'espera_estimada_min', 'mensaje', 'oficina_nombre', 'servicio_nombre', 'turno_id'].sort());
  assert.ok(!/Jefa|cargo/.test(k.texto), 'el papel no lleva el motivo de escalado');
  assert.equal((await K(m.cliente, 'k2', { servicio_id: crypto.randomUUID() })).status, 400);
  assert.equal((await m.cliente.get(`${PUB}/kiosco/${CODIGO_KIOSCO}`)).json.cola.en_espera, 1);
  const seg = await m.cliente.get(`${PUB}/turno/${k.json.turno_id}`);
  assert.equal(seg.json.delante, 0);
  assert.equal(seg.json.documento, null);
  await m.cliente.post(`${PUB}/kiosco/${CODIGO_KIOSCO}/latido`, { impresora_ok: true });
  const est = await m.nodo.motor.lista('kiosco_estado');
  assert.equal(est[0].impresora_ok, true);
});

test('§7 PIN de salida: sin PIN entra; PIN malo no; a los 5 fallos, 429 aunque sea el correcto', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const ruta = `${PUB}/kiosco/${CODIGO_KIOSCO}/salida`;
  assert.deepEqual((await m.cliente.post(ruta, { pin: 'x' })).json, { ok: true });
  const k = await m.nodo.motor.porClave('kiosco', CODIGO_KIOSCO);
  const hash = crypto.createHash('sha256').update(`${k.kiosco_id}:4321`).digest('hex');
  await m.nodo.motor.guardarCat('kiosco', k.kiosco_id, { ...k, pin_salida_hash: hash }, CODIGO_KIOSCO);
  assert.deepEqual((await m.cliente.post(ruta, { pin: '4321' })).json, { ok: true });
  for (let i = 0; i < 5; i += 1) assert.deepEqual((await m.cliente.post(ruta, { pin: '0000' })).json, { ok: false });
  assert.equal((await m.cliente.post(ruta, { pin: '4321' })).status, 429);
});

test('§7 impresión ESC/POS por TCP: lleva el código, nunca el documento; IP pública y puerto muerto no', async (t) => {
  const recibido = [];
  const impresora = net.createServer((c) => c.on('data', (d) => recibido.push(d)));
  await new Promise((ok) => impresora.listen(0, '127.0.0.1', ok));
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); impresora.close(); });
  await aIsla(m);
  const kt = await K(m.cliente, 'imp', { documento: '777888' });
  const ruta = `${PUB}/kiosco/${CODIGO_KIOSCO}/imprimir`;
  const cuerpo = { turno_id: kt.json.turno_id };
  assert.equal((await m.cliente.post(ruta, cuerpo)).status, 404, 'sin impresora configurada');

  const k = await m.nodo.motor.porClave('kiosco', CODIGO_KIOSCO);
  const conImpresora = (impresoraDatos) => m.nodo.motor.guardarCat('kiosco', k.kiosco_id, { ...k, impresora: impresoraDatos }, CODIGO_KIOSCO);
  await conImpresora({ tipo: 'ESCPOS', ip: '127.0.0.1', puerto: impresora.address().port });
  assert.deepEqual((await m.cliente.post(ruta, cuerpo)).json, { ok: true });
  await esperar(() => recibido.length, 3000, 'bytes en la impresora');
  const papel = Buffer.concat(recibido).toString('latin1');
  assert.ok(papel.includes('A-501'));
  assert.ok(papel.includes('Atencion'), 'sin tildes');
  assert.ok(!papel.includes('777888'));

  await conImpresora({ ip: '8.8.8.8', puerto: 9100 });
  assert.equal((await m.cliente.post(ruta, cuerpo)).status, 400);
  const libre = net.createServer();
  await new Promise((ok) => libre.listen(0, '127.0.0.1', ok));
  const muerto = libre.address().port;
  await new Promise((ok) => libre.close(ok));
  await conImpresora({ ip: '127.0.0.1', puerto: muerto });
  const r = await m.cliente.post(ruta, cuerpo);
  assert.equal(r.status, 502);
  assert.equal(r.json.ok, false);
});

test('§4.5 sin internet: agenda y videollamada 503; voz 404 para caer a la del navegador; QR local responde', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const a = await m.cliente.get(`${PUB}/agenda/OFP`);
  assert.equal(a.status, 503);
  assert.equal(a.json.codigo, 'SOLO_CON_INTERNET');
  assert.equal((await m.cliente.get(`${PUB}/voz/pantalla/${CODIGO_PANTALLA}/llamado/${crypto.randomUUID()}`)).status, 404);
  const q = await fetch(`${m.nodo.url}${PUB}/qr?data=hola&size=128`);
  assert.equal(q.status, 200);
  assert.equal(q.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${m.nodo.url}${PUB}/qr`)).status, 400);
});

test('el bundle: redirige a hash, CSP propia sin la meta, /tv estático y sin servir pruebas', async (t) => {
  const dir = dirTmp();
  fs.writeFileSync(path.join(dir, 'index.csr.html'), `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'
    connect-src https://api.tuapo.co"><link rel="stylesheet" href="s.css" media="print" onload="this.media='all'"><script>var t=1;</script><script src="main.js" type="module"></script></head><body></body></html>`);
  fs.writeFileSync(path.join(dir, 'main.js'), 'console.log(1)');
  const m = await montar({ opciones: { dirBundle: dir } });
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  for (const [de, a] of [[`/pantalla/${CODIGO_PANTALLA}`, `/#/pantalla/${CODIGO_PANTALLA}`], ['/t/seguimiento/1', '/#/t/seguimiento/1'], [`/kiosco/${CODIGO_KIOSCO}?a=1`, `/#/kiosco/${CODIGO_KIOSCO}?a=1`]]) {
    const r = await fetch(`${m.nodo.url}${de}`, { redirect: 'manual' });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), a);
  }
  const r = await fetch(`${m.nodo.url}/`);
  const html = await r.text();
  const csp = r.headers.get('content-security-policy');
  assert.ok(!/http-equiv/i.test(html), 'la meta CSP de la nube se va');
  assert.match(csp, /connect-src 'self'/);
  const nonce = /'nonce-([^']+)'/.exec(csp)[1];
  assert.ok(html.includes(`<script nonce="${nonce}">var t=1;`), 'scripts en línea con nonce');
  assert.ok(html.includes('<script src="main.js" type="module">'), 'lo externo no se toca');
  assert.ok(!html.includes('onload='));
  assert.ok(html.includes('__NODO_OFICINA__'));
  assert.equal((await fetch(`${m.nodo.url}/main.js`)).status, 200);
  assert.equal((await fetch(`${m.nodo.url}/tv/`)).status, 200, '§6.5');
  assert.equal((await fetch(`${m.nodo.url}/tv/test/generar-wav.js`)).status, 404);
  assert.equal((await fetch(`${m.nodo.url}/../index.js`)).status, 404);
});

test('§5 baliza: firma válida se acepta; otra llave, trama alterada o vieja, no. Viaja por UDP real', async (t) => {
  const datos = { t: 'tuapo-nodo', v: 1, ts: 1000, ip: '10.0.0.2', puerto: 8787, modo: 'ISLA', nodo_id: 'n' };
  const m = firmarBaliza(datos, 'secreto');
  const b = Buffer.from(JSON.stringify(m));
  assert.equal(verificarBaliza(b, 'secreto', 1000).ip, '10.0.0.2');
  assert.equal(verificarBaliza(b, 'otro', 1000), null);
  assert.equal(verificarBaliza(Buffer.from(JSON.stringify({ ...m, ip: '6.6.6.6' })), 'secreto', 1000), null);
  assert.equal(verificarBaliza(b, 'secreto', 1000 + 61000), null, 'repetida mucho después');
  assert.equal(verificarBaliza(Buffer.from('basura'), 'secreto', 1000), null);

  const libre = dgram.createSocket('udp4');
  await new Promise((ok) => libre.bind(0, '127.0.0.1', ok));
  const puerto = libre.address().port;
  libre.close();
  const halladas = [];
  const oido = escucharBaliza({ secreto: 'clave', puerto, alEncontrar: (x) => halladas.push(x) });
  const emisor = iniciarBaliza({
    datos: () => ({ nodo_id: 'n1', ip: '10.0.0.9', puerto: 8787, modo: 'NUBE' }), secreto: () => 'clave', puerto, cadaMs: 20, destinos: () => ['127.0.0.1'],
  });
  t.after(() => { oido.cerrar(); emisor.cerrar(); });
  await esperar(() => halladas.length, 3000, 'baliza UDP');
  assert.equal(halladas[0].ip, '10.0.0.9');
});

test('registro §9.2: el secreto queda cifrado y sobrevive al reinicio; código malo y nodo ya activo fallan', async (t) => {
  const sim = await new SimuladorNube().iniciar();
  const dir = dirTmp();
  t.after(() => sim.detener());
  let m = await montar({ sim, dirDatos: dir, registrar: false });
  await assert.rejects(m.nodo.registrar({ codigo: 'MALO' }), (e) => e.status === 400 && e.codigo === 'CODIGO_INVALIDO');
  const r = await m.nodo.registrar({ codigo: 'REGISTRO1', nombre: 'Nodo' });
  assert.ok(r.nodo_id);
  sim.codigos.add('OTRO');
  await assert.rejects(m.nodo.registrar({ codigo: 'OTRO' }), (e) => e.status === 409);
  const guardado = await m.nodo.db.kvGet('secreto_nodo');
  assert.notEqual(guardado, sim.nodo.secreto);
  await m.nodo.detener();
  m = await montar({ sim, dirDatos: dir, registrar: false });
  t.after(() => m.nodo.detener());
  assert.equal(m.nodo.nube.nodoId, r.nodo_id);
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.fallos, 0, 'firma con el secreto recuperado');
});

test('§8.1 equipos detectados: el manejador de descubrimiento/, detrás del token', async (t) => {
  const { crearDescubrimiento } = require('../descubrimiento');
  const m = await montar({ opciones: { descubrimiento: crearDescubrimiento({}), ipDe: () => '192.168.1.50' } });
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  assert.equal((await clienteDe(m.nodo.url).get('/api/v1/nodo/equipos-detectados')).status, 401);
  const r = await m.cliente.get('/api/v1/nodo/equipos-detectados');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, []);
});

test('capturado_en lleva zona -05:00', () => {
  assert.match(ahoraConZona(new Date('2026-11-02T15:00:00Z')), /^2026-11-02T10:00:00-05:00$/);
});

test('el índice de la app no debe usar el documento en las pantallas públicas ni en SSE: barrido del kiosco', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const s = escucharSse(`${m.nodo.url}${PUB}/pantalla/${CODIGO_PANTALLA}/eventos`);
  await esperar(() => s.eventos.length, 3000, 'conexión');
  await K(m.cliente, 'pii2', { documento: '5550001' });
  await esperar(() => s.eventos.some((e) => e.nombre === 'turno-creado'), 3000, 'evento');
  for (const ruta of [`${PUB}/pantalla/${CODIGO_PANTALLA}`, `${PUB}/kiosco/${CODIGO_KIOSCO}`]) {
    assert.ok(!(await m.cliente.get(ruta)).texto.includes('5550001'), ruta);
  }
  assert.ok(!JSON.stringify(s.eventos).includes('5550001'));
  s.cerrar();
});
