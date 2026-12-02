'use strict';
/*
 * ============================================================================
 *  EXPERIMENTAL. Chromecast clásico. Requiere internet: sin confirmar.
 *  Nunca se ha ejecutado contra un Chromecast real: las pruebas de esta carpeta
 *  validan el protocolo contra un simulador propio, no contra Google.
 *  Antes de ofrecerlo hay que pasar PILOTO-CHROMECAST.md con equipo real.
 * ============================================================================
 *
 * Cliente CASTV2 sin dependencias. Abre TLS al puerto 8009, habla los canales
 * connection, heartbeat y receiver, lanza el receptor propio y le envía la URL
 * de /tv por el namespace urn:x-cast:co.tuapo.turnos.
 *
 * rejectUnauthorized:false es necesario porque el equipo presenta un certificado
 * propio. Consecuencia: este cliente NO autentica al equipo (no implementa
 * deviceauth); otro host de la LAN con esa IP podría hacerse pasar por él.
 */
const EventEmitter = require('node:events');
const net = require('node:net');
const tls = require('node:tls');
const { ErrorCast, LectorMarcos, codificarMarco } = require('./castmessage');

const NS_CONEXION = 'urn:x-cast:com.google.cast.tp.connection';
const NS_LATIDO = 'urn:x-cast:com.google.cast.tp.heartbeat';
const NS_RECEPTOR = 'urn:x-cast:com.google.cast.receiver';
const NS_TURNOS = 'urn:x-cast:co.tuapo.turnos';
const EMISOR = 'sender-0';
const PLATAFORMA = 'receiver-0';
const PUERTO_CAST = 8009;

const TIEMPOS_DEFECTO = {
  conexionMs: 10000,
  peticionMs: 10000,
  latidoMs: 5000, // intervalo observado por la comunidad; Google no lo documenta
  inactividadMs: 15000,
  namespaceMs: 30000,
  sondeoNamespaceMs: 1000,
  confirmacionMs: 15000,
  esperaInicialMs: 1000,
  esperaMaxMs: 60000,
  estabilidadMs: 30000,
  detenerMs: 2000,
};

const CANCELADO = 'CANCELADO';

function esIpv4Privada(ip) {
  if (typeof ip !== 'string' || !net.isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function esLoopback(ip) {
  return typeof ip === 'string' && net.isIPv4(ip) && ip.startsWith('127.');
}

function normalizarLog(log) {
  if (typeof log === 'function') return log;
  if (log && typeof log.info === 'function') {
    return (nivel, msg, datos) => (log[nivel] || log.info).call(log, `[cast] ${msg}`, datos === undefined ? '' : datos);
  }
  return () => {};
}

/** Solo URL http(s) de /tv en una IP privada. Añade tipo=CHROMECAST si falta. */
function validarUrlPantalla(urlPantalla, ipPermitida) {
  let u;
  try {
    u = new URL(urlPantalla);
  } catch {
    throw new ErrorCast('URL_INVALIDA', 'urlPantalla no es una URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ErrorCast('URL_INVALIDA', 'solo http o https');
  if (u.username || u.password) throw new ErrorCast('URL_INVALIDA', 'no admite credenciales');
  if (!ipPermitida(u.hostname)) throw new ErrorCast('URL_INVALIDA', 'el host debe ser una IP privada');
  if (!/^\/tv(\/|$)/.test(u.pathname)) throw new ErrorCast('URL_INVALIDA', 'la ruta debe ser /tv');
  if (!u.searchParams.has('tipo')) u.searchParams.set('tipo', 'CHROMECAST');
  if (u.href.length > 2048) throw new ErrorCast('URL_INVALIDA', 'URL demasiado larga');
  return u.href;
}

/**
 * @param {object} op
 * @param {string} op.appId ID de 8 hexadecimales de la consola Google Cast
 * @param {Function|object} [op.log] log(nivel, msg, datos) u objeto tipo console
 * @param {object} [op.tiempos] sobrescribe TIEMPOS_DEFECTO
 * @param {boolean} [op.permitirLoopbackSoloPruebas] acepta 127.x para el simulador
 *
 * Eventos: 'error' (Error con .codigo), 'estado', 'activo', 'reconectando', 'desplazado'.
 */
function crearCast({ appId, log, tiempos, permitirLoopbackSoloPruebas = false } = {}) {
  if (typeof appId !== 'string' || !/^[0-9A-Fa-f]{8}$/.test(appId)) {
    throw new ErrorCast('APP_ID_INVALIDO', 'appId debe tener 8 hexadecimales');
  }
  const emisor = new EventEmitter();
  const registrar = normalizarLog(log);
  const t = { ...TIEMPOS_DEFECTO, ...tiempos };
  const ipPermitida = (ip) => esIpv4Privada(ip) || (permitirLoopbackSoloPruebas && esLoopback(ip));

  let destino = null; // {ip, puerto, urlPantalla}. null = no reconectar.
  let conexion = null;
  let generacion = 0;
  let siguienteId = 1;
  let temporizadorReconexion = null;
  let temporizadorEstabilidad = null;
  let intentos = 0;
  let proximaEsperaMs = null;

  const info = {
    estado: 'INACTIVO',
    sessionId: null,
    transportId: null,
    urlConfirmada: false,
    modoApertura: null,
    ultimoError: null,
    ultimoDatoEn: null,
  };

  function cambiarEstado(nuevo) {
    if (info.estado === nuevo) return;
    info.estado = nuevo;
    registrar('info', `estado ${nuevo}`);
    emisor.emit('estado', nuevo);
  }

  function reportar(err) {
    if (err.codigo === CANCELADO || err.reportado) return;
    err.reportado = true;
    info.ultimoError = { codigo: err.codigo || 'DESCONOCIDO', mensaje: err.message, en: new Date().toISOString() };
    registrar('warn', `error ${info.ultimoError.codigo}: ${err.message}`);
    // Un 'error' sin oyente tumbaría el proceso del nodo: aquí solo queda en log y estado().
    if (emisor.listenerCount('error') > 0) emisor.emit('error', err);
  }

  function enviar(c, dest, namespace, objeto) {
    if (c.socket.destroyed) throw new ErrorCast('SIN_CONEXION');
    c.socket.write(codificarMarco({ origen: EMISOR, destino: dest, namespace, carga: JSON.stringify(objeto) }));
  }

  function peticion(c, dest, namespace, objeto, ms = t.peticionMs) {
    const requestId = siguienteId++;
    return new Promise((resolver, rechazar) => {
      const temporizador = setTimeout(() => {
        c.pendientes.delete(requestId);
        rechazar(new ErrorCast('TIEMPO_AGOTADO', `sin respuesta a ${objeto.type}`));
      }, ms);
      c.pendientes.set(requestId, {
        resolver: (r) => { clearTimeout(temporizador); resolver(r); },
        rechazar: (e) => { clearTimeout(temporizador); rechazar(e); },
      });
      try {
        enviar(c, dest, namespace, { ...objeto, requestId });
      } catch (e) {
        c.pendientes.get(requestId).rechazar(e);
        c.pendientes.delete(requestId);
      }
    });
  }

  function consultarEstado(c) {
    return peticion(c, PLATAFORMA, NS_RECEPTOR, { type: 'GET_STATUS' }).then(aplicacionesDe);
  }

  function aplicacionesDe(respuesta) {
    return (respuesta.status && respuesta.status.applications) || [];
  }

  const esNuestra = (app) => app.appId && app.appId.toUpperCase() === appId.toUpperCase();
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));

  function comprobarVigente(c) {
    if (c !== conexion || c.gen !== generacion) throw new ErrorCast(CANCELADO);
  }

  function conectar(ip, puerto) {
    const gen = generacion;
    return new Promise((resolver, rechazar) => {
      const socket = tls.connect({ host: ip, port: puerto, rejectUnauthorized: false });
      const c = { socket, gen, lector: new LectorMarcos(), pendientes: new Map(), latido: null, error: null, listo: false };
      conexion = c;
      const limite = setTimeout(() => {
        c.error = new ErrorCast('TIEMPO_AGOTADO', 'sin conexión TLS');
        socket.destroy();
      }, t.conexionMs);

      socket.once('secureConnect', () => {
        clearTimeout(limite);
        c.listo = true;
        info.ultimoDatoEn = Date.now();
        iniciarLatido(c);
        resolver(c);
      });
      socket.on('data', (trozo) => alRecibir(c, trozo));
      socket.on('error', (e) => {
        if (!c.error) {
          c.error = new ErrorCast('CONEXION_FALLIDA', e.message);
        }
      });
      socket.once('close', () => {
        clearTimeout(limite);
        const err = c.error || new ErrorCast('CONEXION_PERDIDA', 'el equipo cerró la conexión');
        if (!c.listo) rechazar(err);
        alCerrar(c, err);
      });
    });
  }

  function iniciarLatido(c) {
    c.latido = setInterval(() => {
      if (Date.now() - info.ultimoDatoEn > t.inactividadMs) {
        c.error = new ErrorCast('LATIDO_PERDIDO', `sin datos en ${t.inactividadMs} ms`);
        c.socket.destroy();
        return;
      }
      try {
        enviar(c, PLATAFORMA, NS_LATIDO, { type: 'PING' });
      } catch { /* el cierre ya está en curso */ }
    }, t.latidoMs);
    c.latido.unref();
  }

  function alRecibir(c, trozo) {
    if (c.socket.destroyed) return;
    info.ultimoDatoEn = Date.now();
    try {
      for (const m of c.lector.recibir(trozo)) alMensaje(c, m);
    } catch (e) {
      c.error = e;
      reportar(e);
      c.socket.destroy();
    }
  }

  function alMensaje(c, m) {
    const propios = [NS_CONEXION, NS_LATIDO, NS_RECEPTOR, NS_TURNOS];
    if (!propios.includes(m.namespace)) return;
    if (m.destino !== EMISOR && m.destino !== '*') return;
    let datos;
    try {
      if (m.cargaTexto === undefined) throw new Error('carga binaria');
      datos = JSON.parse(m.cargaTexto);
      if (datos === null || typeof datos !== 'object') throw new Error('no es objeto');
    } catch (e) {
      throw new ErrorCast('MARCO_MALFORMADO', `JSON inválido en ${m.namespace}: ${e.message}`);
    }

    if (m.namespace === NS_LATIDO) {
      if (datos.type === 'PING') enviar(c, m.origen, NS_LATIDO, { type: 'PONG' });
      return;
    }
    if (m.namespace === NS_CONEXION) {
      if (datos.type === 'CLOSE') alCerrarVirtual(c, m.origen);
      return;
    }
    const pendiente = datos.requestId ? c.pendientes.get(datos.requestId) : null;
    if (pendiente) {
      c.pendientes.delete(datos.requestId);
      if (['LAUNCH_ERROR', 'INVALID_REQUEST'].includes(datos.type)) {
        pendiente.rechazar(new ErrorCast(datos.type, datos.reason || 'rechazado por el equipo'));
      } else {
        pendiente.resolver(datos);
      }
    }
    if (m.namespace === NS_RECEPTOR && datos.type === 'RECEIVER_STATUS') alEstadoReceptor(c, datos);
  }

  function alCerrarVirtual(c, origen) {
    if (!destino) return; // detener() en curso: el cierre es el esperado
    if (origen === PLATAFORMA) {
      c.error = new ErrorCast('CONEXION_PERDIDA', 'el equipo cerró el canal de plataforma');
      c.socket.destroy();
    } else if (origen === info.transportId && info.modoApertura !== 'NAVEGACION') {
      // El receptor murió o se reinició: la vuelta pasa por la espera creciente.
      c.error = new ErrorCast('RECEPTOR_CERRADO', 'el receptor cerró su canal');
      c.socket.destroy();
    }
  }

  /** Cambios no pedidos del equipo: otra app lo tomó, volvió a reposo o reinició el receptor. */
  function alEstadoReceptor(c, datos) {
    if (!destino) return; // detener() en curso
    if (info.estado !== 'ACTIVO' && info.estado !== 'DESPLAZADO') return;
    const apps = aplicacionesDe(datos);
    const nuestra = apps.find(esNuestra);
    if (nuestra && nuestra.sessionId === info.sessionId && info.estado === 'ACTIVO') return;
    const ocupado = apps.some((a) => !esNuestra(a) && !a.isIdleScreen);
    if (ocupado) {
      marcarDesplazado(apps);
      return;
    }
    // En reposo o con otra sesión nuestra: reconectar relanza o reengancha con espera.
    c.error = new ErrorCast('RECEPTOR_CERRADO', 'la sesión del receptor terminó');
    c.socket.destroy();
  }

  function marcarDesplazado(apps) {
    const otra = apps.find((a) => !esNuestra(a) && !a.isIdleScreen);
    info.sessionId = null;
    info.transportId = null;
    info.urlConfirmada = false;
    info.modoApertura = null;
    if (info.estado !== 'DESPLAZADO') {
      cambiarEstado('DESPLAZADO');
      emisor.emit('desplazado', { appId: otra && otra.appId, nombre: otra && otra.displayName });
    }
  }

  function alCerrar(c, err) {
    clearInterval(c.latido);
    for (const p of c.pendientes.values()) p.rechazar(err);
    c.pendientes.clear();
    if (c !== conexion) return;
    conexion = null;
    clearTimeout(temporizadorEstabilidad);
    if (!err.definitivo) reportar(err);
    if (destino && !err.definitivo) programarReconexion();
  }

  function programarReconexion() {
    clearTimeout(temporizadorReconexion);
    const esperaMs = Math.min(t.esperaInicialMs * 2 ** intentos, t.esperaMaxMs);
    intentos += 1;
    proximaEsperaMs = esperaMs;
    cambiarEstado('RECONECTANDO');
    emisor.emit('reconectando', { intento: intentos, esperaMs });
    temporizadorReconexion = setTimeout(() => {
      temporizadorReconexion = null;
      ciclo(false).catch(() => { /* ya reportado; el cierre reprograma */ });
    }, esperaMs);
    temporizadorReconexion.unref();
  }

  async function esperarNamespace(c) {
    const limite = Date.now() + t.namespaceMs;
    for (;;) {
      const app = (await consultarEstado(c)).find(esNuestra);
      comprobarVigente(c);
      if (!app) throw new ErrorCast('RECEPTOR_CERRADO', 'el receptor terminó mientras arrancaba');
      if ((app.namespaces || []).some((n) => n.name === NS_TURNOS)) return app;
      if (Date.now() >= limite) {
        throw new ErrorCast('NAMESPACE_AUSENTE', `el receptor no publicó ${NS_TURNOS} a tiempo`);
      }
      await espera(t.sondeoNamespaceMs);
      comprobarVigente(c);
    }
  }

  async function ciclo(forzarLanzamiento) {
    const { ip, puerto, urlPantalla } = destino;
    cambiarEstado('CONECTANDO');
    const c = await conectar(ip, puerto);
    try {
      comprobarVigente(c);
      enviar(c, PLATAFORMA, NS_CONEXION, { type: 'CONNECT' });
      const apps = await consultarEstado(c);
      comprobarVigente(c);
      const actual = apps.find(esNuestra);
      const ocupado = apps.some((a) => !esNuestra(a) && !a.isIdleScreen);

      if (!actual && ocupado && !forzarLanzamiento) {
        // Reconexión con otra app en pantalla: no se le arrebata; se espera a que quede libre.
        marcarDesplazado(apps);
        return { desplazado: true };
      }

      // Tras navegar fuera del receptor ya no hay canal: reenviar la URL no tiene a quién.
      if (actual && actual.sessionId === info.sessionId && info.modoApertura === 'NAVEGACION') {
        marcarActivo();
        return { confirmada: info.urlConfirmada, modo: info.modoApertura };
      }

      cambiarEstado('LANZANDO');
      // Lanzamiento explícito sobre una sesión que ya navegó a /tv: sin canal, hay que reiniciarla.
      const sinCanal = actual && forzarLanzamiento && !(actual.namespaces || []).some((n) => n.name === NS_TURNOS);
      if (sinCanal) {
        await peticion(c, PLATAFORMA, NS_RECEPTOR, { type: 'STOP', sessionId: actual.sessionId });
        comprobarVigente(c);
      }
      if (!actual || sinCanal) {
        await peticion(c, PLATAFORMA, NS_RECEPTOR, { type: 'LAUNCH', appId });
        comprobarVigente(c);
      }
      const app = await esperarNamespace(c);
      info.sessionId = app.sessionId;
      info.transportId = app.transportId;
      info.urlConfirmada = false;
      info.modoApertura = null;
      enviar(c, app.transportId, NS_CONEXION, { type: 'CONNECT' });

      const resultado = await enviarUrl(c, app.transportId, urlPantalla);
      comprobarVigente(c);
      marcarActivo();
      return resultado;
    } catch (e) {
      if (e.codigo === CANCELADO) throw e;
      if (e.definitivo) destino = null;
      c.error = e;
      reportar(e);
      c.socket.destroy();
      if (e.definitivo) cambiarEstado('ERROR');
      throw e;
    }
  }

  async function enviarUrl(c, transportId, url) {
    let respuesta;
    try {
      respuesta = await peticion(c, transportId, NS_TURNOS, { type: 'CARGAR_URL', url }, t.confirmacionMs);
    } catch (e) {
      if (e.codigo !== 'TIEMPO_AGOTADO') throw e;
      // Enviada pero sin acuse: no se afirma que se vea. El latido de /tv es la prueba real.
      reportar(new ErrorCast('SIN_CONFIRMACION', 'el receptor no confirmó la URL'));
      return { confirmada: false, modo: null };
    }
    if (respuesta.type === 'URL_ABIERTA') {
      info.urlConfirmada = true;
      info.modoApertura = respuesta.modo || null;
      return { confirmada: true, modo: info.modoApertura };
    }
    const e = new ErrorCast(respuesta.type === 'URL_RECHAZADA' ? 'URL_RECHAZADA' : 'URL_ERROR', respuesta.motivo || 'el receptor no abrió la URL');
    e.definitivo = respuesta.type === 'URL_RECHAZADA';
    throw e;
  }

  function marcarActivo() {
    proximaEsperaMs = null;
    cambiarEstado('ACTIVO');
    emisor.emit('activo', { sessionId: info.sessionId, urlConfirmada: info.urlConfirmada, modo: info.modoApertura });
    clearTimeout(temporizadorEstabilidad);
    // Reinicia la espera solo tras un rato estable, para que un equipo inestable no reintente a ráfagas.
    temporizadorEstabilidad = setTimeout(() => { intentos = 0; }, t.estabilidadMs);
    temporizadorEstabilidad.unref();
  }

  function cerrarActual() {
    generacion += 1;
    clearTimeout(temporizadorReconexion);
    clearTimeout(temporizadorEstabilidad);
    temporizadorReconexion = null;
    const c = conexion;
    conexion = null;
    if (c) {
      c.error = new ErrorCast(CANCELADO);
      clearInterval(c.latido);
      c.socket.destroy();
    }
    intentos = 0;
    proximaEsperaMs = null;
    Object.assign(info, { sessionId: null, transportId: null, urlConfirmada: false, modoApertura: null });
  }

  /**
   * Conecta, lanza el receptor y le envía la URL. Se resuelve con {confirmada, modo}.
   * Si falla por algo transitorio rechaza, pero sigue reintentando hasta detener().
   */
  emisor.lanzar = async function lanzar({ ip, puerto = PUERTO_CAST, urlPantalla } = {}) {
    if (!ipPermitida(ip)) throw new ErrorCast('IP_NO_PRIVADA', 'solo se aceptan IPv4 de rango privado');
    if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) throw new ErrorCast('PUERTO_INVALIDO');
    const url = validarUrlPantalla(urlPantalla, ipPermitida);
    cerrarActual();
    destino = { ip, puerto, urlPantalla: url };
    return ciclo(true);
  };

  /** Cierra la app en el equipo si se puede y corta la reconexión. */
  emisor.detener = async function detener() {
    const c = conexion;
    const sessionId = info.sessionId;
    destino = null;
    clearTimeout(temporizadorReconexion);
    if (c && c.listo && !c.socket.destroyed) {
      try {
        if (sessionId) await peticion(c, PLATAFORMA, NS_RECEPTOR, { type: 'STOP', sessionId }, t.detenerMs);
      } catch (e) {
        registrar('warn', `STOP sin respuesta: ${e.message}`);
      }
      try {
        enviar(c, PLATAFORMA, NS_CONEXION, { type: 'CLOSE' });
      } catch { /* ya cerrado */ }
    }
    cerrarActual();
    cambiarEstado('INACTIVO');
  };

  emisor.estado = function estado() {
    return {
      experimental: true,
      requiereInternet: 'SIN_CONFIRMAR',
      estado: info.estado,
      ip: destino && destino.ip,
      puerto: destino && destino.puerto,
      urlPantalla: destino && destino.urlPantalla,
      appId,
      sessionId: info.sessionId,
      transportId: info.transportId,
      urlConfirmada: info.urlConfirmada,
      modoApertura: info.modoApertura,
      intentosReconexion: intentos,
      proximaEsperaMs,
      ultimoDatoEn: info.ultimoDatoEn ? new Date(info.ultimoDatoEn).toISOString() : null,
      ultimoError: info.ultimoError,
    };
  };

  return emisor;
}

module.exports = { crearCast, esIpv4Privada, validarUrlPantalla, NS_TURNOS, PUERTO_CAST };
