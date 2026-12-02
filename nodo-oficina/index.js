#!/usr/bin/env node
'use strict';
/**
 * Nodo de Oficina (PLAN-TURNOS-NODO-OFICINA.md §3).
 *
 *   node nodo-oficina/index.js                       variables NODO_* (ver README)
 *   const { arrancarNodo } = require('./nodo-oficina');
 *
 * arrancarNodo no bloquea ni depende de Electron. Si este proceso corre bajo la ventana, cerrarla
 * lo apaga: por eso la tarea programada lo lanza aparte, con ELECTRON_RUN_AS_NODE.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');

const { abrirDb } = require('./lib/db');
const { Hub } = require('./lib/sse');
const { Motor } = require('./lib/motor');
const { iniciarBaliza, escucharBaliza, PUERTO_BALIZA } = require('./lib/baliza');
const {
  ahoraLocal, cargarLlave, crearCifrador, ipLan, sha256, ErrorHttp,
} = require('./lib/util');
const { OpLog } = require('./sync/oplog');
const { Nube } = require('./sync/nube');
const { Espejo } = require('./sync/espejo');
const { ControlModos, MODOS } = require('./sync/modos');
const { crearApp } = require('./http/app');

const VERSION = (() => {
  try { return require('../package.json').version; } catch { return '0.0.0'; }
})();
const DIR_BUNDLE = path.join(__dirname, '..', 'dist', 'tesoreria', 'browser');
const PIN_MS = 10 * 60000;

function estadoDe(segundos, datos) {
  if (segundos == null || segundos > 180) return 'CAIDA';
  if (segundos > 60) return 'INESTABLE';
  if (datos.ultimo_error) return 'ERROR';
  if (datos.audio_desbloqueado === false) return 'SIN_AUDIO';
  return 'EN_LINEA';
}

/**
 * @param {object} o
 * @param {string} o.dirDatos carpeta de nodo.db, media/ y la llave
 * @param {string} [o.urlNube] https://api.tuapo.co
 * @param {number} [o.puerto=8787] 0 = cualquiera libre
 * @param {string} [o.host='0.0.0.0']
 * @param {boolean} [o.conBaliza=true]
 * @param {boolean} [o.conDescubrimiento=true]
 * @param {object} [o.envolverLlave] {proteger, abrir}: Electron pasa safeStorage
 * @param {Function} [o.log]
 * @returns {Promise<object>} { url, puerto, modos, motor, oplog, espejo, hub, db, registrar, panel, detener }
 */
async function arrancarNodo(o = {}) {
  const dirDatos = o.dirDatos || process.env.NODO_DATOS || path.join(process.cwd(), 'nodo-datos');
  fs.mkdirSync(dirDatos, { recursive: true });
  const log = o.log || ((tema, msg) => console.log(`[nodo:${tema}] ${msg}`));

  const db = await abrirDb(path.join(dirDatos, 'nodo.db'));
  const cifrador = crearCifrador(cargarLlave(path.join(dirDatos, 'llave.bin'), o.envolverLlave));
  const hub = new Hub({ latidoMs: o.sseLatidoMs ?? 20000 });
  const oplog = new OpLog({ db, cifrador });
  await oplog.recuperar();

  const leerSecreto = async (clave) => {
    const v = await db.kvGet(clave);
    return v ? cifrador.descifrar(v) : null;
  };
  const urlNube = o.urlNube || process.env.NODO_URL_NUBE || (await db.kvGet('url_nube')) || '';
  const nube = new Nube({ url: urlNube, nodoId: await db.kvGet('nodo_id'), secreto: await leerSecreto('secreto_nodo'), timeoutMs: o.timeoutNubeMs ?? 8000 });

  const numeroFijo = o.numeroBase ?? (process.env.NODO_NUMERO_BASE ? Number(process.env.NODO_NUMERO_BASE) : null);
  const guardado = Number(await db.kvGet('nodo_numero_base')) || 501;
  let puertoReal = o.puerto ?? (process.env.NODO_PUERTO ? Number(process.env.NODO_PUERTO) : 8787);
  const urlLocal = () => `http://${ipLan() || '127.0.0.1'}:${puertoReal}`;
  const motor = new Motor({ db, hub, cifrador, oplog, numeroBase: numeroFijo ?? guardado, urlPublica: urlLocal });
  motor.numeroBaseFijo = numeroFijo != null;

  const espejo = new Espejo({
    db, motor, hub, dirMedia: path.join(dirDatos, 'media'),
    limiteBytes: o.limiteMediaBytes ?? (process.env.NODO_LIMITE_MEDIA_GB ? Number(process.env.NODO_LIMITE_MEDIA_GB) * 1024 ** 3 : undefined), log,
  });
  espejo.nube = nube;

  let desc = o.descubrimiento || null;
  if (!desc && o.conDescubrimiento !== false && !process.env.NODO_SIN_DESCUBRIMIENTO) {
    try {
      const { crearDescubrimiento } = require('./descubrimiento');
      desc = crearDescubrimiento({ log: (m) => log('descubrimiento', m) });
    } catch (e) { log('descubrimiento', `no disponible: ${e.message}`); }
  }

  // ── Estado de pantallas (§6.4) ──────────────────────────────────────────
  async function monitor() {
    const filas = await db.all('SELECT pantalla_id, recibido, datos FROM pantalla_estado');
    const porId = new Map(filas.map((f) => [f.pantalla_id, f]));
    const ahora = Date.now();
    return (await motor.lista('pantalla')).map((p) => {
      const f = porId.get(String(p.id));
      const d = f ? JSON.parse(f.datos) : {};
      const seg = f ? Math.floor((ahora - f.recibido) / 1000) : null;
      return {
        vista_id: null, vista_nombre: null, guion_id: null, paso: null, pieza_id: null, pieza_nombre: null, reproductor_id: null,
        tipo: null, version: null, resolucion: null, volumen: null, audio_desbloqueado: null, modo: null, firma_diseno: null,
        media_faltante: null, ultimo_error: null,
        ...d,
        pantalla_id: p.id, nombre: p.nombre, codigo_publico: p.codigo_publico, estado: estadoDe(seg, d),
        ultimo_latido: f ? ahoraLocal(new Date(f.recibido)) : null, segundos_sin_latido: seg, origen: 'NODO',
      };
    });
  }

  async function guardarEstadoPantalla(p, cuerpo) {
    const { comandos_ok: _a, ultimo_comando_id: _b, ...datos } = cuerpo;
    await db.run(
      `INSERT INTO pantalla_estado(pantalla_id,recibido,datos) VALUES(?,?,?)
       ON CONFLICT(pantalla_id) DO UPDATE SET recibido=excluded.recibido, datos=excluded.datos`,
      [p.id, Date.now(), JSON.stringify(datos)],
    );
  }

  async function enviarComando(p, tipo, datos, idDado = null) {
    const id = idDado || crypto.randomUUID();
    const args = { ...(datos || {}), ...(tipo === 'identificar' ? { nombre: p.nombre } : {}) };
    const r = await db.run('INSERT OR IGNORE INTO comando(id,pantalla_id,tipo,args,creado) VALUES(?,?,?,?,?)',
      [id, p.id, tipo, JSON.stringify(args), Date.now()]);
    const salida = { id, tipo, args, comando: tipo, pantalla_id: p.id, codigo_publico: p.codigo_publico };
    if (r.cambios) {
      const of = await motor.oficina();
      hub.aOficina(of.id, 'comando', salida);
    }
    return salida;
  }

  async function datosLatido() {
    const estados = await monitor();
    const kioscos = await motor.lista('kiosco_estado');
    const media = await espejo.resumenMedia();
    let libre = null;
    try {
      const s = fs.statfsSync(dirDatos);
      libre = Number(s.bavail) * Number(s.bsize);
    } catch { /* no todos los sistemas lo dan */ }
    return {
      disco_libre_bytes: libre,
      media_faltante: media.faltantes.length,
      equipos: desc ? desc.lista().map((e) => ({ ...e, detectado_en: e.visto_en ?? null })) : [],
      pantallas: estados.filter((e) => e.ultimo_latido),
      kioscos,
      // Códigos que muestran los TV: así el admin también puede asignarlos desde la web (§9.2).
      emparejamientos: (await db.all('SELECT codigo, reproductor_id, tipo, version, resolucion FROM reproductor WHERE pantalla_id IS NULL AND visto>?',
        [Date.now() - 15 * 60000])).map((r) => ({
        codigo_emparejamiento: r.codigo, reproductor_id: r.reproductor_id, tipo: r.tipo, version: r.version, resolucion: r.resolucion,
      })),
    };
  }

  const modos = new ControlModos({
    db, nube, oplog, espejo, hub, version: VERSION, latidoMs: o.latidoMs ?? (Number(process.env.NODO_LATIDO_MS) || 15000), cambiosMs: o.cambiosMs ?? (Number(process.env.NODO_CAMBIOS_MS) || 2000), datosLatido, log,
  });
  await modos.cargar();
  modos.on('comandos', async (lista) => {
    for (const c of lista) {
      const p = c.pantalla_id ? await motor.uno('pantalla', c.pantalla_id) : await motor.porClave('pantalla', String(c.codigo_publico).toUpperCase());
      if (p) await enviarComando(p, c.comando ?? c.tipo, c.args, c.id).catch((e) => log('comando', e.message));
    }
  });
  modos.on('asignaciones', async (lista) => {
    for (const a of lista) {
      await db.run('UPDATE reproductor SET pantalla_id=? WHERE codigo=? OR reproductor_id=?',
        [a.pantalla_id, String(a.codigo_emparejamiento ?? ''), String(a.reproductor_id ?? '')]).catch((e) => log('asignacion', e.message));
    }
  });
  modos.on('evento-nube', async (nombre, datos) => {
    const of = await motor.oficina().catch(() => null);
    if (of) hub.aOficina(of.id, nombre, datos);
  });

  // ── Equipos (§5) ────────────────────────────────────────────────────────
  /** Lo entrega la nube al registrar (§9.2); es distinto del secreto del nodo, que nunca sale de aquí. */
  let secretoOficina = await leerSecreto('secreto_oficina');
  const secretoBaliza = () => secretoOficina;

  async function crearEquipo(nombre) {
    const id = crypto.randomUUID();
    const token = crypto.randomBytes(32).toString('base64url');
    await db.run('INSERT INTO equipo(id,nombre,token_hash,creado_en) VALUES(?,?,?,?)', [id, nombre, sha256(token), ahoraLocal()]);
    return { equipo_id: id, token_equipo: token, secreto_baliza: secretoBaliza() };
  }

  async function pinVigente() {
    const ahora = Date.now();
    await db.run('DELETE FROM pin_emparejar WHERE expira<=?', [ahora]);
    const f = await db.get('SELECT pin FROM pin_emparejar ORDER BY expira DESC LIMIT 1');
    if (f) return f.pin;
    const pin = String(crypto.randomInt(100000, 1000000));
    await db.run('INSERT INTO pin_emparejar(pin,expira) VALUES(?,?)', [pin, ahora + PIN_MS]);
    return pin;
  }

  /** El camino «con internet»: quien tenga sesión de admin en la nube puede emparejar este equipo. */
  async function jwtEsAdmin(autorizacion) {
    if (!autorizacion || !nube.url) return false;
    try {
      const r = await nube.crudo('GET', '/api/v1/turnos/soy-admin', { firmar: false, cabeceras: { Authorization: autorizacion } });
      return r.ok && (await r.json()).admin === true;
    } catch { return false; }
  }

  // ── Panel y preparación ─────────────────────────────────────────────────
  async function panel() {
    const conteo = await oplog.contarPorEstado();
    const media = await espejo.resumenMedia();
    const equipos = await db.all('SELECT id, nombre, ultimo_uso FROM equipo WHERE revocado_en IS NULL ORDER BY creado_en');
    return {
      modo: modos.modo, registrado: !!nube.secreto, revocado: modos.revocado, ultima_conexion: modos.ultimaConexion, ultimo_error: modos.ultimoError,
      pendientes: await oplog.pendientes(),
      conflictos: (conteo.CONFLICTO ?? 0) + (conteo.RECHAZADA ?? 0) + (conteo.BLOQUEADA ?? 0),
      disco: { usado_bytes: media.bytes_usados, limite_bytes: media.limite_bytes },
      ip_lan: ipLan(), puerto: puertoReal, equipos,
      pin_emparejamiento: await pinVigente(), audio_faltante: 0,
      media: { faltantes: media.faltantes.filter((x) => x.estado !== 'EXCEDE_LIMITE').length, excede_limite: media.por_estado.EXCEDE_LIMITE ?? 0 },
    };
  }

  let preparando = null;
  function preparar() {
    if (preparando) return preparando;
    preparando = (async () => {
      if (modos.modo === MODOS.NUBE) await espejo.aplicarFoto(await nube.foto());
      else await espejo.refrescarMedia();
      await espejo.sincronizarMedia();
    })().catch((e) => log('preparar', e.message)).finally(() => { preparando = null; });
    return preparando;
  }

  async function estadoPreparar() {
    const m = await espejo.resumenMedia();
    const listos = m.por_estado.LISTO ?? 0;
    return {
      estado: preparando ? 'EN_CURSO' : (m.faltantes.length ? 'INCOMPLETO' : 'LISTO'),
      total: listos + m.faltantes.length, listos, excede_limite: m.por_estado.EXCEDE_LIMITE ?? 0, faltantes: m.faltantes,
    };
  }

  // ── Registro (§3) ───────────────────────────────────────────────────────
  async function registrar({ codigo, nombre, url_nube: url }) {
    if (!codigo) throw new ErrorHttp(400, 'Falta el código de registro');
    if (url) nube.url = String(url).replace(/\/+$/, '');
    if (!nube.url) throw new ErrorHttp(400, 'Falta la URL de la nube');
    let r;
    try {
      r = await nube.registrar({ codigo, nombre: nombre ?? null, ip_lan: ipLan(), version: VERSION });
    } catch (e) {
      throw new ErrorHttp(e.status || 502, e.cuerpo?.mensaje || e.message, e.cuerpo?.codigo || (e.red ? 'SIN_CONEXION' : null));
    }
    await db.transaccion(async () => {
      await db.kvSet('url_nube', nube.url);
      await db.kvSet('nodo_id', r.nodo_id);
      await db.kvSet('secreto_nodo', cifrador.cifrar(r.secreto_nodo));
      await db.kvSet('secreto_oficina', cifrador.cifrar(r.secreto_oficina));
      await db.kvSet('oficina_id', r.oficina_id);
      await db.kvSet('revocado', null);
    });
    nube.nodoId = r.nodo_id;
    nube.secreto = r.secreto_nodo;
    secretoOficina = r.secreto_oficina;
    modos.revocado = false;
    await modos.fotoInicial();
    // Sin este primer latido, la nube vería la oficina sin conexión (§4.3) hasta que pasen 15 s.
    await modos.latir();
    arrancarCiclos();
    return { nodo_id: r.nodo_id, oficina_id: r.oficina_id, oficina_nombre: r.oficina_nombre };
  }

  // ── HTTP ────────────────────────────────────────────────────────────────
  const contexto = {
    db, motor, hub, modos, oplog, espejo, nube, version: VERSION, log, descubrimiento: desc,
    nodoId: () => nube.nodoId, puerto: () => puertoReal,
    monitor, guardarEstadoPantalla, enviarComando, crearEquipo, jwtEsAdmin, panel, preparar, estadoPreparar, registrar,
    opciones: {
      dirBundle: o.dirBundle === undefined ? (process.env.NODO_BUNDLE || DIR_BUNDLE) : o.dirBundle,
      ipDe: o.ipDe, limitePublico: o.limitePublico,
    },
  };
  const app = crearApp(contexto);
  const servidor = http.createServer(app);
  servidor.keepAliveTimeout = 65000;
  await new Promise((ok, mal) => {
    servidor.once('error', mal);
    servidor.listen(puertoReal, o.host || process.env.NODO_HOST || '0.0.0.0', ok);
  });
  puertoReal = servidor.address().port;

  // ── Ciclos ──────────────────────────────────────────────────────────────
  let ciclosActivos = false;
  let baliza = null;
  function arrancarCiclos() {
    if (ciclosActivos || !nube.secreto || modos.revocado) return;
    ciclosActivos = true;
    modos.iniciarTimers();
    if (o.conBaliza !== false && !process.env.NODO_SIN_BALIZA && !baliza) {
      baliza = iniciarBaliza({
        puerto: o.puertoBaliza ?? PUERTO_BALIZA,
        cadaMs: o.balizaMs ?? 5000,
        secreto: secretoBaliza,
        datos: () => ({ nodo_id: nube.nodoId, ip: ipLan(), puerto: puertoReal, modo: modos.modo }),
        log,
      });
    }
  }

  if (desc && !o.descubrimiento) desc.iniciar();
  if (nube.secreto) {
    if (modos.modo === MODOS.NUBE) {
      await modos.fotoInicial();
      await modos.latir();
    } else {
      // ISLA o RECONCILIANDO: se sigue mandando; el primer latido bueno retoma la subida donde iba.
      modos.latir().catch(() => {});
    }
    arrancarCiclos();
  } else {
    log('arranque', 'Nodo sin registrar: POST /api/v1/nodo/registrar desde este equipo.');
  }

  async function detener() {
    await modos.esperarInactivo();
    if (baliza) baliza.cerrar();
    if (desc && !o.descubrimiento) desc.detener();
    hub.cerrar();
    servidor.closeAllConnections?.();
    await new Promise((ok) => servidor.close(ok));
    await db.cerrar();
  }

  return {
    url: `http://127.0.0.1:${puertoReal}`, puerto: puertoReal, db, motor, hub, modos, oplog, espejo, nube, servidor,
    registrar, crearEquipo, panel, monitor, detener, driver: db.driver,
  };
}

/** Variables del proceso, para la tarea programada y para `node nodo-oficina/index.js`. */
async function principal() {
  const nodo = await arrancarNodo();
  console.log(`[nodo] ${nodo.url} (${ipLan() || 'sin IP de LAN'}) modo=${nodo.modos.modo} sqlite=${nodo.driver}`);
  const codigo = process.env.NODO_CODIGO_REGISTRO;
  if (codigo && !nodo.nube.secreto) {
    const r = await nodo.registrar({ codigo, nombre: process.env.NODO_NOMBRE });
    console.log(`[nodo] registrado como ${r.nodo_id} (${r.oficina_nombre})`);
  }
  const salir = async () => {
    await nodo.detener().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', salir);
  process.on('SIGTERM', salir);
  if (nodo.servidor.ref) nodo.servidor.ref();
}

if (require.main === module) {
  principal().catch((e) => {
    console.error('[nodo] no arrancó:', e);
    process.exit(1);
  });
}

module.exports = { arrancarNodo, escucharBaliza, VERSION };
