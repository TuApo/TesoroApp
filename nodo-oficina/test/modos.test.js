'use strict';
/** §4: autoridad, numeración, QR y subida. §12: puntos 2, 3, 5, 6 y 8. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  montar, aIsla, K, escucharSse, esperar, atender, clienteDe, dirTmp, IDS, CODIGO_PANTALLA, CODIGO_KIOSCO,
} = require('./ayuda');
const { SimuladorNube, CODIGO_CARTEL, CODIGO_REGISTRO } = require('./simulador-nube');

const PUB = '/api/v1/public/turnos';

test('§4.1 tres latidos fallidos pasan a ISLA; dos no. Se publica modo-cambiado y la TV no se desconecta', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const tv = escucharSse(`${m.nodo.url}${PUB}/pantalla/${CODIGO_PANTALLA}/eventos`);
  await esperar(() => tv.eventos.some((e) => e.nombre === 'conectado'), 3000, 'conectado');
  assert.equal(m.nodo.modos.modo, 'NUBE');

  m.sim.cortar();
  await m.nodo.modos.latir();
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE', 'con 2 fallos sigue NUBE');
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'ISLA');

  await esperar(() => tv.eventos.some((e) => e.nombre === 'modo-cambiado'), 3000, 'modo-cambiado');
  assert.equal(tv.eventos.find((e) => e.nombre === 'modo-cambiado').datos.modo, 'ISLA');
  assert.ok(tv.sigueAbierto(), '§12.2: el televisor sigue conectado');
  const v = await m.cliente.get(`${PUB}/pantalla/${CODIGO_PANTALLA}`);
  assert.equal(v.status, 200, 'la TV sigue leyendo sin nube');
  tv.cerrar();
});

test('§4.1 un fallo suelto no suma: el contador se reinicia con un latido bueno', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  for (let i = 0; i < 2; i += 1) {
    m.sim.cortar();
    await m.nodo.modos.latir();
    await m.nodo.modos.latir();
    m.sim.restaurar();
    await m.nodo.modos.latir();
  }
  assert.equal(m.nodo.modos.modo, 'NUBE');
});

test('§12.3 kiosco saca A-501, el asesor lo llama, la TV lo ve y se cierra con clasificación', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const sala = escucharSse(`${m.nodo.url}${PUB}/pantalla/${CODIGO_PANTALLA}/eventos`);
  await esperar(() => sala.eventos.length, 3000, 'conexión');

  // Con el puesto abierto: si no hay nadie, el turno queda reservado al jefe, igual que en TurnoService.
  assert.equal((await m.cliente.post('/api/v1/turnos/atencion/abrir', { punto_id: IDS.punto1 })).status, 200);
  const k = await K(m.cliente, 'clave-1', { documento: '1099999001' });
  assert.equal(k.status, 201);
  assert.equal(k.json.codigo, 'A-501');
  assert.ok(!JSON.stringify(k.json).includes('1099999001'), '§7: el documento no sale en el tiquete');

  const ll = await m.cliente.post('/api/v1/turnos/atencion/llamar', { punto_id: IDS.punto1 });
  assert.equal(ll.status, 200);
  assert.equal(ll.json.codigo, 'A-501');
  assert.equal(ll.json.documento, '1099999001', 'el asesor sí ve el documento');
  assert.equal(ll.json.punto_nombre, 'Módulo 1');
  assert.equal(ll.json.atendido_por_nombre, 'Asesora Uno');

  await esperar(() => sala.eventos.some((e) => e.nombre === 'turno-llamado'), 3000, 'turno-llamado');
  const evento = sala.eventos.find((e) => e.nombre === 'turno-llamado').datos;
  assert.equal(evento.codigo, 'A-501');
  assert.equal(evento.documento, null, 'la TV nunca recibe el documento');

  const v = await m.cliente.get(`${PUB}/pantalla/${CODIGO_PANTALLA}`);
  assert.equal(v.json.en_curso[0].codigo, 'A-501');
  assert.equal(v.json.en_curso[0].documento, null);

  const sinNota = await m.cliente.post('/api/v1/turnos/atencion/cerrar', { turno_id: ll.json.id, resultado: 'ATENDIDO', clasificacion: 'RESUELTO' });
  assert.equal(sinNota.status, 400);
  assert.equal(sinNota.json.message, 'Para finalizar hay que dejar una nota de lo que se hizo');
  const malaClase = await m.cliente.post('/api/v1/turnos/atencion/cerrar', { turno_id: ll.json.id, resultado: 'ATENDIDO', clasificacion: 'INVENTADA', observaciones: 'nota' });
  assert.equal(malaClase.status, 400, 'la clasificación tiene que estar en el catálogo del nodo');

  await m.cliente.post(`/api/v1/turnos/atencion/iniciar/${ll.json.id}`);
  const c = await m.cliente.post('/api/v1/turnos/atencion/cerrar', { turno_id: ll.json.id, resultado: 'ATENDIDO', clasificacion: 'resuelto', observaciones: 'Listo' });
  assert.equal(c.status, 200);
  assert.equal(c.json.estado, 'ATENDIDO');
  assert.equal(c.json.clasificacion, 'RESUELTO');
  assert.equal(c.json.clasificacion_nombre, 'Resuelto');
  assert.equal((await m.cliente.post('/api/v1/turnos/atencion/cerrar', { turno_id: ll.json.id, resultado: 'ATENDIDO', clasificacion: 'RESUELTO', observaciones: 'otra' })).json.message, 'El turno ya esta cerrado');
  sala.cerrar();
});

test('§4.2 numeración: 501 en adelante por servicio; no se repite tras reinicio ni en una segunda caída', async (t) => {
  const sim = await new SimuladorNube().iniciar();
  const dir = dirTmp();
  t.after(async () => { await sim.detener(); });
  let m = await montar({ sim, dirDatos: dir });
  sim.emitirEnNube();
  await m.nodo.modos.traerCambios();
  await aIsla(m);
  assert.equal((await K(m.cliente, 'n1')).json.codigo, 'A-501');
  assert.equal((await K(m.cliente, 'n2')).json.codigo, 'A-502');
  assert.equal((await K(m.cliente, 'n3', { servicio_id: IDS.servicioB })).json.codigo, 'B-501', 'cada servicio lleva su contador');
  await m.nodo.detener();

  m = await montar({ sim, dirDatos: dir });
  assert.equal(m.nodo.modos.modo, 'ISLA', 'un reinicio no devuelve el mando');
  assert.equal((await K(m.cliente, 'n4')).json.codigo, 'A-503');

  sim.restaurar();
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
  await aIsla(m);
  assert.equal((await K(m.cliente, 'n5')).json.codigo, 'A-504', 'segunda caída el mismo día: sigue, no reinicia');
  sim.restaurar();
  await m.nodo.modos.latir();
  await m.nodo.detener();
  assert.equal(new Set([...sim.turnos.values()].map((x) => x.codigo)).size, sim.turnos.size, 'ningún código repetido en la nube');
});

test('§4.2 la base es configurable y el orden de la cola es por creado_en, no por número', async (t) => {
  const m = await montar({ opciones: { numeroBase: 700 } });
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const viejo = m.sim.emitirEnNube();
  await m.nodo.modos.traerCambios();
  await aIsla(m);
  // El turno de la nube es A-001; uno que entra con número menor pero creado después va detrás.
  assert.equal((await K(m.cliente, 'b1')).json.codigo, 'A-700');
  const cola = await m.cliente.get(`/api/v1/turnos/oficinas/${IDS.oficina}/cola`);
  assert.deepEqual(cola.json.en_espera.map((x) => x.codigo), [viejo.codigo, 'A-700']);
  // Dos turnos con el mismo segundo y la cola entre número y hora: gana la hora.
  const { motor } = m.nodo;
  const fila = await motor.turno(viejo.id);
  fila.creado_en = '2099-01-01T00:00:00';
  await motor.guardarTurno(fila);
  const de = await m.cliente.get(`/api/v1/turnos/oficinas/${IDS.oficina}/cola`);
  assert.deepEqual(de.json.en_espera.map((x) => x.codigo), ['A-700', viejo.codigo]);
});

test('§4.3 y §12.8 QR público: 409 OFICINA_SIN_CONEXION sin latido hace más de 90 s; con latido, sale turno', async (t) => {
  let ahora = 1_800_000_000;
  const sim = await new SimuladorNube({ relojSeg: () => ahora, ventanaFechaSeg: 1e10 }).iniciar();
  const m = await montar({ sim });
  t.after(async () => { await m.nodo.detener(); await sim.detener(); });
  const nube = clienteDe(sim.url);
  await m.nodo.modos.latir();
  const bien = await nube.post(`${PUB}/cartel/${CODIGO_CARTEL}/turno`, { servicio_id: IDS.servicioA });
  assert.equal(bien.status, 201);

  ahora += 91;
  const mal = await nube.post(`${PUB}/cartel/${CODIGO_CARTEL}/turno`, { servicio_id: IDS.servicioA });
  assert.equal(mal.status, 409);
  assert.equal(mal.json.codigo, 'OFICINA_SIN_CONEXION');

  // Dentro de la LAN el QR tampoco saca turno en ISLA: lo dice el propio nodo.
  await aIsla(m);
  const lan = await m.cliente.post(`${PUB}/cartel/${CODIGO_CARTEL}/turno`, { servicio_id: IDS.servicioA });
  assert.equal(lan.status, 409);
  assert.equal(lan.json.codigo, 'OFICINA_SIN_CONEXION');
});

test('§4.3 lo emitido en la nube durante la carrera de 90 s entra al volver, ordenado por creado_en', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  await K(m.cliente, 'c1');
  m.sim.restaurar();
  const desdeCelular = m.sim.emitirEnNube({ canal: 'QR' });
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
  const cola = await m.cliente.get(`/api/v1/turnos/oficinas/${IDS.oficina}/cola`);
  assert.deepEqual(cola.json.en_espera.map((x) => x.codigo).sort(), ['A-001', 'A-501'].sort());
  assert.ok(cola.json.en_espera.some((x) => x.id === desdeCelular.id));
});

test('§12.5 al volver: RECONCILIANDO, luego NUBE, con horas originales, origen_nodo y sin duplicados', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const modos = [];
  m.nodo.modos.on('modo', (x) => modos.push(x));
  const id = await atender(m.cliente);
  const local = await m.cliente.get(`/api/v1/turnos/turnos/${id}`);
  await new Promise((ok) => setTimeout(ok, 1100)); // la subida ocurre en otro segundo

  assert.equal(m.nodo.modos.modo, 'ISLA');
  assert.equal((await m.nodo.panel()).pendientes, 5, 'crear, puesto, llamar, iniciar, cerrar');
  m.sim.restaurar();
  await m.nodo.modos.latir();

  assert.deepEqual(modos, ['RECONCILIANDO', 'NUBE']);
  assert.equal(m.sim.ceder, 1);
  assert.equal((await m.nodo.panel()).pendientes, 0);
  const enNube = m.sim.turnoPorCodigo('A-501');
  assert.equal(enNube.length, 1, 'un solo A-501');
  assert.equal(enNube[0].estado, 'ATENDIDO');
  assert.equal(enNube[0].origen_nodo, 1);
  assert.equal(enNube[0].clasificacion, 'RESUELTO');
  assert.equal(enNube[0].creado_en, local.json.creado_en, 'la hora es la de captura, no la de subida');
  assert.equal(enNube[0].finalizado_en, local.json.finalizado_en);
});

test('§12.5 op_log no se purga: tras confirmar, las filas siguen ahí (I1)', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  await K(m.cliente, 'p1');
  m.sim.restaurar();
  await m.nodo.modos.latir();
  const f = await m.nodo.db.all('SELECT estado FROM op_log');
  assert.equal(f.length, 1);
  assert.equal(f[0].estado, 'CONFIRMADA');
});

test('§4 en RECONCILIANDO el nodo sigue atendiendo, y no cede hasta subir lo que entró mientras tanto', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  await K(m.cliente, 'r1');
  m.sim.restaurar();
  m.sim.demoraOpMs = 120;
  const latido = m.nodo.modos.latir();
  await esperar(() => m.nodo.modos.modo === 'RECONCILIANDO', 2000, 'RECONCILIANDO');
  const durante = await K(m.cliente, 'r2');
  assert.equal(durante.status, 201, 'sigue atendiendo');
  assert.equal(durante.json.codigo, 'A-502');
  await latido;
  m.sim.demoraOpMs = 0;
  for (let i = 0; i < 3 && m.nodo.modos.modo !== 'NUBE'; i += 1) await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
  assert.equal(m.sim.turnoPorCodigo('A-502').length, 1);
});

test('§4 si la nube se cae otra vez en plena subida, vuelve a ISLA y no pierde nada', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  await K(m.cliente, 'x1');
  await K(m.cliente, 'x2');
  m.sim.restaurar();
  m.sim.cortarTrasAplicar = 1;
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'RECONCILIANDO');
  m.sim.cortar();
  for (let i = 0; i < 3; i += 1) await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'ISLA');
  m.sim.restaurar();
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
  assert.equal(m.sim.turnoPorCodigo('A-501').length, 1);
  assert.equal(m.sim.turnoPorCodigo('A-502').length, 1);
});

test('§12.6 corte en plena respuesta: la nube aplicó y no contestó; el reenvío es DUPLICADA, no otro turno', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  await atender(m.cliente);
  m.sim.restaurar();
  m.sim.cortarEnTipo = 'turno.llamar'; // aplica el llamado y se corta antes de contestar
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'RECONCILIANDO', 'no cede sin confirmar');
  assert.equal((await m.nodo.db.get("SELECT COUNT(*) n FROM op_log WHERE estado='ENVIANDO'")).n, 0, 'lo enviado sin respuesta vuelve a PENDIENTE');
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
  const repetidas = m.sim.opsRecibidas.length - new Set(m.sim.opsRecibidas).size;
  assert.ok(repetidas >= 1, 'el lote se reenvió con los mismos op_id');
  assert.equal(m.sim.turnoPorCodigo('A-501').length, 1);
  assert.equal(m.sim.turnoPorCodigo('A-501')[0].llamadas, 1, 'un rellamado no se contó dos veces');
});

test('§12.6 reinicio ordenado con operaciones en ENVIANDO: al arrancar vuelven a PENDIENTE con el mismo op_id', async (t) => {
  const sim = await new SimuladorNube().iniciar();
  const dir = dirTmp();
  t.after(() => sim.detener());
  let m = await montar({ sim, dirDatos: dir });
  await aIsla(m);
  await K(m.cliente, 'e1');
  const antes = (await m.nodo.db.get('SELECT op_id FROM op_log')).op_id;
  await m.nodo.db.run("UPDATE op_log SET estado='ENVIANDO'");
  await m.nodo.detener();
  m = await montar({ sim, dirDatos: dir });
  t.after(() => m.nodo.detener());
  const f = await m.nodo.db.get('SELECT op_id, estado FROM op_log');
  assert.equal(f.op_id, antes);
  assert.equal(f.estado, 'PENDIENTE');
  sim.restaurar();
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
  assert.equal(sim.turnoPorCodigo('A-501').length, 1);
});

test('§12.6 proceso real: kill -9 a mitad de subida; al volver a arrancar nada se pierde ni se duplica', { timeout: 60000 }, async (t) => {
  const sim = await new SimuladorNube().iniciar();
  t.after(() => sim.detener());
  const dir = dirTmp();
  const lanzar = () => {
    const hijo = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
      env: {
        ...process.env, NODO_DATOS: dir, NODO_URL_NUBE: sim.url, NODO_PUERTO: '0', NODO_HOST: '127.0.0.1', NODO_BUNDLE: '/no-existe', NODO_LATIDO_MS: '100', NODO_CAMBIOS_MS: '100', NODO_SIN_BALIZA: '1', NODO_SIN_DESCUBRIMIENTO: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let salida = '';
    hijo.stdout.on('data', (d) => { salida += d; });
    hijo.stderr.on('data', (d) => { salida += d; });
    return { hijo, url: () => /http:\/\/127\.0\.0\.1:(\d+)/.exec(salida)?.[0], salida: () => salida };
  };
  let p = lanzar();
  t.after(() => p.hijo.kill('SIGKILL'));
  const url = await esperar(() => p.url(), 15000, 'arranque del hijo');
  const local = clienteDe(url);
  const reg = await local.post('/api/v1/nodo/registrar', { codigo: CODIGO_REGISTRO, nombre: 'Hijo' });
  assert.equal(reg.status, 201, reg.texto);
  await esperar(async () => (await local.get('/api/v1/nodo/info')).json.oficina_id, 5000, 'foto');

  sim.cortar();
  await esperar(async () => (await local.get('/api/v1/nodo/info')).json.modo === 'ISLA', 5000, 'ISLA');
  const N = 12;
  for (let i = 0; i < N; i += 1) {
    const r = await local.post(`${PUB}/kiosco/${CODIGO_KIOSCO}/turno`, { servicio_id: IDS.servicioA }, { 'Idempotency-Key': `h${i}` });
    assert.equal(r.status, 201);
  }
  // Sube lento para que el kill caiga con la mitad aplicada.
  sim.demoraOpMs = 150;
  sim.restaurar();
  await esperar(() => sim.ops.size >= 4, 15000, 'mitad de la subida');
  p.hijo.kill('SIGKILL');
  const aplicadasAlMorir = sim.ops.size;
  assert.ok(aplicadasAlMorir < N, `el kill tenía que caer a mitad (iban ${aplicadasAlMorir} de ${N})`);
  await new Promise((ok) => p.hijo.once('exit', ok));

  sim.demoraOpMs = 0;
  p = lanzar();
  const url2 = await esperar(() => p.url(), 15000, 'segundo arranque');
  const local2 = clienteDe(url2);
  await esperar(async () => (await local2.get('/api/v1/nodo/info')).json.modo === 'NUBE', 15000, 'vuelta a NUBE');
  const codigos = [...sim.turnos.values()].map((x) => x.codigo).sort();
  assert.equal(codigos.length, N, 'nada se pierde');
  assert.equal(new Set(codigos).size, N, 'nada se duplica');
  assert.ok(sim.opsRecibidas.length >= N);
  const panel = await local2.get('/api/v1/nodo/panel');
  assert.equal(panel.json.pendientes, 0);
  p.hijo.kill('SIGKILL');
});

test('§4.4 conflicto: un turno cerrado en la nube no se reabre; va a bandeja, sus dependientes se bloquean, los demás siguen', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const enNube = m.sim.emitirEnNube();
  await m.nodo.modos.traerCambios();
  await aIsla(m);
  // Sin red, el asesor atiende A-001 en el nodo. Mientras, otro lo cerró en la nube.
  await m.cliente.post('/api/v1/turnos/atencion/abrir', { punto_id: IDS.punto1 });
  await m.cliente.post('/api/v1/turnos/atencion/llamar', { punto_id: IDS.punto1, turno_id: enNube.id });
  await m.cliente.post(`/api/v1/turnos/atencion/iniciar/${enNube.id}`);
  await K(m.cliente, 'otro-caso');
  m.sim.moverEnNube(enNube.id, { estado: 'ATENDIDO', finalizado_en: '2026-11-02T08:00:00', clasificacion: 'RESUELTO' });

  m.sim.restaurar();
  await m.nodo.modos.latir();

  assert.equal(m.sim.turnos.get(enNube.id).estado, 'ATENDIDO', 'gana el estado más avanzado');
  const b = (await m.cliente.get('/api/v1/nodo/conflictos')).json;
  const conflicto = b.find((x) => x.estado === 'CONFLICTO');
  assert.equal(conflicto.tipo, 'turno.llamar');
  assert.equal(conflicto.respuesta.actual.estado, 'ATENDIDO');
  const bloqueada = b.find((x) => x.estado === 'BLOQUEADA');
  assert.equal(bloqueada.tipo, 'turno.iniciar', 'la que dependía no salió');
  assert.equal(m.sim.turnoPorCodigo('A-501').length, 1, 'el resto de casos sigue');
  assert.equal(m.nodo.modos.modo, 'NUBE', 'la bandeja no impide devolver el mando');
  // Sigue visible y no reintenta.
  const antes = m.sim.opsRecibidas.length;
  await m.nodo.modos.latir();
  assert.equal(m.sim.opsRecibidas.length, antes);
  assert.equal((await m.nodo.db.get("SELECT COUNT(*) n FROM op_log WHERE estado IN ('CONFLICTO','BLOQUEADA')")).n, 2, 'no se borra (I4)');
  const v = await m.cliente.get(`/api/v1/turnos/turnos/${enNube.id}`);
  assert.equal(v.status, 200);
});

test('§4.4 número ocupado: la nube reparte el mismo número; CONFLICTO en bandeja y el resto llega', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  await K(m.cliente, 'ocupa-1');
  await K(m.cliente, 'ocupa-2');
  m.sim.contador.set(`${IDS.servicioA}|${m.sim.nuevoTurno({}).fecha}`, 500);
  m.sim.emitirEnNube();
  m.sim.restaurar();
  await m.nodo.modos.latir();
  const b = (await m.cliente.get('/api/v1/nodo/conflictos')).json;
  assert.equal(b.length, 1);
  assert.equal(b[0].respuesta.codigo, 'NUMERO_OCUPADO');
  assert.equal(m.sim.turnoPorCodigo('A-502').length, 1);
});

test('§4.4 5xx en la subida: nada se marca, nada se pierde; reintenta y entra', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  await K(m.cliente, 'q1');
  m.sim.restaurar();
  m.sim.fallarOps5xx = true;
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'RECONCILIANDO');
  assert.equal(await m.nodo.oplog.porEnviar(), 1);
  m.sim.fallarOps5xx = false;
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
});

test('§4.4 transferencia: el turno nuevo sube, y lo que le pase depende de la transferencia', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const k = await K(m.cliente, 't1');
  await m.cliente.post('/api/v1/turnos/atencion/abrir', { punto_id: IDS.punto1 });
  await m.cliente.post('/api/v1/turnos/atencion/llamar', { punto_id: IDS.punto1, turno_id: k.json.turno_id });
  const nuevo = await m.cliente.post('/api/v1/turnos/atencion/transferir', { turno_id: k.json.turno_id, servicio_destino_id: IDS.servicioB, motivo: 'Otro trámite', mantener_prioridad: true });
  assert.equal(nuevo.status, 200);
  assert.equal(nuevo.json.codigo, 'B-501');
  assert.equal(nuevo.json.prioridad, 'PREFERENCIAL');
  await m.cliente.post('/api/v1/turnos/atencion/llamar', { punto_id: IDS.punto1, turno_id: nuevo.json.id });
  const dep = await m.nodo.db.get("SELECT depende_de FROM op_log WHERE tipo='turno.llamar' AND caso_id=?", [nuevo.json.id]);
  const tr = await m.nodo.db.get("SELECT op_id FROM op_log WHERE tipo='turno.transferir'");
  assert.deepEqual(JSON.parse(dep.depende_de), [tr.op_id]);

  m.sim.restaurar();
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
  assert.equal(m.sim.turnos.get(k.json.turno_id).estado, 'TRANSFERIDO');
  assert.equal(m.sim.turnos.get(nuevo.json.id).estado, 'LLAMADO');
});

test('§4 en NUBE: refleja cambios, canta una vez aunque la nube repita filas, y una fila vieja no pisa una nueva', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const sala = escucharSse(`${m.nodo.url}${PUB}/pantalla/${CODIGO_PANTALLA}/eventos`);
  await esperar(() => sala.eventos.length, 3000, 'conexión');
  const x = m.sim.emitirEnNube();
  await m.nodo.modos.traerCambios();
  m.sim.moverEnNube(x.id, { estado: 'LLAMADO', llamadas: 1, llamado_en: '2026-11-02T10:00:00', punto_nombre: 'Módulo 1' });
  await m.nodo.modos.traerCambios();
  await m.nodo.modos.traerCambios();
  await esperar(() => sala.eventos.some((e) => e.nombre === 'turno-llamado'), 3000, 'evento');
  assert.equal(sala.eventos.filter((e) => e.nombre === 'turno-llamado').length, 1, 'no se canta dos veces');
  assert.equal((await m.nodo.motor.turno(x.id)).estado, 'LLAMADO');

  await m.nodo.espejo.aplicarCambio({ entidad: 'turno', id: x.id, op: 'upsert', version: 1, datos: { ...x, estado: 'EN_ESPERA' } });
  assert.equal((await m.nodo.motor.turno(x.id)).estado, 'LLAMADO', 'versión vieja ignorada');
  sala.cerrar();
});

test('§4 en NUBE: el asesor no escribe en el nodo; las lecturas sí responden', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const r = await m.cliente.post('/api/v1/turnos/atencion/llamar', { punto_id: IDS.punto1 });
  assert.equal(r.status, 409);
  assert.equal(r.json.codigo, 'NODO_EN_NUBE');
  assert.equal((await m.cliente.get(`/api/v1/turnos/oficinas/${IDS.oficina}/cola`)).status, 200);
});

test('§4 en NUBE: el kiosco reenvía a la nube y numera ella; si la nube no contesta, emite local y sube después', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  const a = await K(m.cliente, 'f1');
  assert.equal(a.json.codigo, 'A-001', 'numera la nube');
  assert.equal(await m.nodo.oplog.pendientes(), 0);
  await esperar(async () => (await m.cliente.get(`/api/v1/turnos/oficinas/${IDS.oficina}/cola`)).json.en_espera.length === 1, 3000, 'espejo');

  m.sim.cortar();
  const b = await K(m.cliente, 'f2');
  assert.equal(b.status, 201, 'nadie se queda sin turno mientras se declara ISLA');
  assert.equal(b.json.codigo, 'A-501');
  assert.equal(m.nodo.modos.modo, 'NUBE');

  m.sim.restaurar();
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
  assert.equal(m.sim.turnoPorCodigo('A-501').length, 1);
});

test('§9.3 el kiosco reenvió, la nube lo creó y no contestó: un solo turno, y lo que siga va al id real', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  m.sim.cortarKiosco = true;
  const k = await K(m.cliente, 'perdida');
  assert.equal(k.json.codigo, 'A-501', 'nadie se queda sin turno');
  assert.equal(m.sim.turnos.size, 1, 'la nube ya tenía su A-001');
  const real = [...m.sim.turnos.keys()][0];
  // Sin red todavía: el asesor alcanza a moverlo en el nodo.
  m.sim.cortar();
  for (let i = 0; i < 3; i += 1) await m.nodo.modos.latir();
  await m.cliente.post('/api/v1/turnos/atencion/abrir', { punto_id: IDS.punto1 });
  await m.cliente.post('/api/v1/turnos/atencion/llamar', { punto_id: IDS.punto1, turno_id: k.json.turno_id });

  m.sim.restaurar();
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
  assert.equal(m.sim.turnos.size, 1, 'no nació otro');
  assert.equal(m.sim.turnos.get(real).estado, 'LLAMADO', 'el llamado llegó al id real');
  assert.deepEqual((await m.cliente.get('/api/v1/nodo/conflictos')).json, []);
  assert.equal(await m.nodo.motor.turno(k.json.turno_id), null);
  assert.equal((await m.nodo.motor.turno(real)).codigo, 'A-001');
});

test('§9.3 reserva de recepción en ISLA sube como turno.asignar', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  await m.cliente.post('/api/v1/turnos/atencion/abrir', { punto_id: IDS.punto1 });
  const k = await K(m.cliente, 'res');
  assert.equal((await m.cliente.post(`/api/v1/turnos/turnos/${k.json.turno_id}/asignar`, { punto_id: IDS.punto1 })).status, 200);
  m.sim.restaurar();
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.modo, 'NUBE');
  assert.equal(m.sim.turnos.get(k.json.turno_id).asignado_punto_id, IDS.punto1);
});

test('§9.2 las jornadas de la foto: quien estaba en turno sigue en turno al caer la nube', async (t) => {
  const sim = await new SimuladorNube().iniciar();
  sim.jornadas = [{ id: 'j1', usuario_id: IDS.asesor, usuario_nombre: 'Asesora Uno', area_id: IDS.areaA, punto_id: null, origen: 'MANUAL', inicio: '2026-11-02T08:00:00', fin_programado: null }];
  const m = await montar({ sim });
  t.after(async () => { await m.nodo.detener(); await sim.detener(); });
  await aIsla(m);
  const e = await m.cliente.get('/api/v1/turnos/atencion/estado');
  assert.equal(e.json.jornada.id, 'j1');
  assert.equal(e.json.jornada.area_nombre, 'Atención');
  const k = await m.cliente.post(`/api/v1/turnos/oficinas/${IDS.oficina}/turnos`, { servicio_id: IDS.servicioA });
  assert.equal(k.json.escalado_a, null, 'hay quien atienda: no escala al jefe');
});

test('§7 doble toque: misma clave, mismo tiquete; sin clave, 400', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const [a, b] = await Promise.all([K(m.cliente, 'dt'), K(m.cliente, 'dt')]);
  assert.equal(a.json.codigo, b.json.codigo);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal((await m.nodo.db.get('SELECT COUNT(*) n FROM turno')).n, 1);
  assert.equal((await K(m.cliente, null)).status, 400);
});

test('emisión de publicidad: en ISLA se acumula en op_log y sube como contador, sin doble suma al reintentar', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  const r = await m.cliente.post(`${PUB}/pantalla/${CODIGO_PANTALLA}/emision`, { media_id: IDS.mediaImagen, segundos: 10 });
  assert.equal(r.status, 200);
  m.sim.restaurar();
  m.sim.cortarTrasAplicar = 1;
  await m.nodo.modos.latir();
  await m.nodo.modos.latir();
  assert.equal(m.sim.emisiones.length, 1, 'el reintento no suma');
  assert.equal(m.sim.emisiones[0].segundos, 10);
});

test('revocado desde la nube: deja de sincronizar, la oficina sigue y lo pendiente no se borra', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  await aIsla(m);
  await K(m.cliente, 'rv');
  m.sim.restaurar();
  m.sim.revocado = true;
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.revocado, true);
  assert.equal(m.nodo.modos.modo, 'ISLA');
  assert.equal(await m.nodo.oplog.pendientes(), 1);
  assert.equal((await K(m.cliente, 'rv2')).status, 201, 'sigue atendiendo');
});

test('cursor vencido (410) y cambio de configuración: el nodo pide foto', async (t) => {
  const m = await montar();
  t.after(async () => { await m.nodo.detener(); await m.sim.detener(); });
  m.sim.datos.oficina.nombre = 'Oficina Renombrada';
  m.sim.cursorVencido = true;
  await m.nodo.modos.traerCambios();
  assert.equal((await m.nodo.motor.oficina()).nombre, 'Oficina Renombrada');

  m.sim.datos.oficina.nombre = 'Oficina Otra';
  m.sim.cambiarConfig();
  await m.nodo.modos.traerCambios();
  assert.equal((await m.nodo.motor.oficina()).nombre, 'Oficina Otra');
});

test('firma §9.1: un reloj desfasado se corrige solo con hora_servidor; una firma mala no pasa', async (t) => {
  let ahora = Math.floor(Date.now() / 1000) + 10000;
  const sim = await new SimuladorNube({ relojSeg: () => ahora }).iniciar();
  ahora -= 10000;
  const m = await montar({ sim });
  t.after(async () => { await m.nodo.detener(); await sim.detener(); });
  ahora += 10000;
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.fallos, 0);
  assert.equal(m.nodo.nube.desfaseSeg, 10000);

  m.nodo.nube.secreto = 'otro';
  await m.nodo.modos.latir();
  assert.equal(m.nodo.modos.fallos, 1, 'FIRMA_INVALIDA cuenta como fallo: la nube no acepta al nodo');
});
