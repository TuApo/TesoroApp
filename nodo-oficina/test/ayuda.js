'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { arrancarNodo } = require('../index');
const { SimuladorNube, IDS, CODIGO_REGISTRO, CODIGO_KIOSCO, CODIGO_PANTALLA } = require('./simulador-nube');

// En memoria si se puede: con un fsync por transacción, en un disco ocupado las pruebas tardan minutos.
const BASE_TMP = process.env.NODO_TEST_TMP || (fs.existsSync('/dev/shm') ? '/dev/shm' : os.tmpdir());
const dirTmp = () => {
  const d = fs.mkdtempSync(path.join(BASE_TMP, 'nodo-'));
  process.on('exit', () => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* es temporal */ } });
  return d;
};

/**
 * Nodo registrado contra un simulador, con los timers apagados por defecto:
 * cada prueba avanza con modos.latir() y modos.traerCambios(), sin carreras de reloj.
 */
async function montar({ sim, dirDatos, opciones = {}, conTimers = false, registrar = true } = {}) {
  const nube = sim || await new SimuladorNube().iniciar();
  const dir = dirDatos || dirTmp();
  const nodo = await arrancarNodo({
    dirDatos: dir, urlNube: nube.url, puerto: 0, host: '127.0.0.1', conBaliza: false, conDescubrimiento: false, dirBundle: null,
    log: () => {}, latidoMs: conTimers ? 50 : 3600000, cambiosMs: conTimers ? 50 : 3600000, timeoutNubeMs: 2000, ...opciones,
  });
  if (registrar && !nodo.nube.secreto) {
    if (!nube.codigos.has(CODIGO_REGISTRO)) nube.codigos.add(CODIGO_REGISTRO);
    await nodo.registrar({ codigo: CODIGO_REGISTRO, nombre: 'Prueba' });
  }
  if (!conTimers) nodo.modos.detenerTimers();
  await nodo.espejo.refrescarMedia().catch(() => {}); // sin nube o sin registrar: no hay qué bajar
  const { token_equipo: token, equipo_id: equipoId } = await nodo.crearEquipo('PC prueba');
  return { sim: nube, nodo, dir, token, equipoId, cliente: clienteDe(nodo.url, token) };
}

/** Peticiones como las hace el panel del asesor. */
function clienteDe(base, token) {
  const pedir = async (metodo, ruta, cuerpo, h = {}) => {
    const r = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: {
        ...(token ? { 'X-Token-Equipo': token, 'X-Usuario-Id': IDS.asesor } : {}),
        ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...h,
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const texto = await r.text();
    let json = null;
    try { json = JSON.parse(texto); } catch { /* no era JSON */ }
    return { status: r.status, json, texto, headers: r.headers };
  };
  return { get: (ruta, h) => pedir('GET', ruta, undefined, h), post: (ruta, cuerpo = {}, h) => pedir('POST', ruta, cuerpo, h), put: (ruta, cuerpo = {}) => pedir('PUT', ruta, cuerpo) };
}

/** Lleva el nodo a ISLA con tres latidos fallidos. */
async function aIsla({ sim, nodo }) {
  sim.cortar();
  for (let i = 0; i < 3; i += 1) await nodo.modos.latir();
  if (nodo.modos.modo !== 'ISLA') throw new Error(`Se esperaba ISLA, está en ${nodo.modos.modo}`);
}

const K = (cliente, clave, cuerpo = {}) => cliente.post(`/api/v1/public/turnos/kiosco/${CODIGO_KIOSCO}/turno`, { servicio_id: IDS.servicioA, ...cuerpo }, clave ? { 'Idempotency-Key': clave } : {});

/** Lector SSE mínimo; guarda lo recibido en `eventos`. */
function escucharSse(url, cabeceras = {}) {
  const ctl = new AbortController();
  const eventos = [];
  let cerrado = false;
  const listo = (async () => {
    const r = await fetch(url, { headers: cabeceras, signal: ctl.signal });
    let resto = '';
    const dec = new TextDecoder();
    try {
      for await (const t of r.body) {
        resto += dec.decode(t, { stream: true });
        let i;
        while ((i = resto.indexOf('\n\n')) >= 0) {
          const b = resto.slice(0, i);
          resto = resto.slice(i + 2);
          const nombre = /^event:(.*)$/m.exec(b)?.[1];
          const data = /^data:(.*)$/m.exec(b)?.[1];
          eventos.push({ nombre, datos: data ? JSON.parse(data) : null });
        }
      }
    } catch { /* abortado */ }
    cerrado = true;
  })();
  return { eventos, cerrar: () => { ctl.abort(); return listo; }, sigueAbierto: () => !cerrado };
}

const esperar = async (cond, ms = 3000, msg = 'condición') => {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() > fin) throw new Error(`Tiempo agotado esperando ${msg}`);
    await new Promise((ok) => setTimeout(ok, 15));
  }
};

/** Kiosco emite, el asesor abre puesto, llama, inicia y cierra. Devuelve el id. */
async function atender(cliente, clave = 'k1') {
  const k = await K(cliente, clave);
  await cliente.post('/api/v1/turnos/atencion/abrir', { punto_id: IDS.punto1 });
  await cliente.post('/api/v1/turnos/atencion/llamar', { punto_id: IDS.punto1, turno_id: k.json.turno_id });
  await cliente.post(`/api/v1/turnos/atencion/iniciar/${k.json.turno_id}`);
  await cliente.post('/api/v1/turnos/atencion/cerrar', { turno_id: k.json.turno_id, resultado: 'ATENDIDO', clasificacion: 'RESUELTO', observaciones: 'Se atendió' });
  return k.json.turno_id;
}

module.exports = { montar, clienteDe, aIsla, K, escucharSse, esperar, atender, dirTmp, IDS, CODIGO_PANTALLA, CODIGO_KIOSCO };
