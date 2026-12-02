'use strict';
/**
 * API del nodo: mismas rutas y mismo JSON que ms-turnos (§5), más /api/v1/nodo/** (§8.1).
 *
 * Solo se atiende la LAN (§10). Lo público es lectura de TV y tiquetes del kiosco, sin PII y con límite de
 * peticiones; lo de asesores exige `X-Token-Equipo`. La nube sigue mandando en NUBE: el asesor escribe
 * allá, y aquí esas rutas responden 409 NODO_EN_NUBE. Lo que no opera en ISLA: 503 SOLO_CON_INTERNET.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { Readable } = require('node:stream');
const express = require('express');
const {
  ErrorHttp, ahoraLocal, hoy, ipPrivada, ipLan, sha256, limpiar,
} = require('../lib/util');
const { MODOS } = require('../sync/modos');

const PUB = '/api/v1/public/turnos';
const OPS = '/api/v1/turnos';
const NODO = '/api/v1/nodo';
const ALFABETO_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I (§6.5)
const SOLO_INTERNET = 'Esta función solo está disponible con internet';

const ruta = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const soloInternet = () => new ErrorHttp(503, SOLO_INTERNET, 'SOLO_CON_INTERNET');

function esLocal(req, ipDe) {
  const ip = String(ipDe(req)).replace(/^::ffff:/, '');
  return ip === '127.0.0.1' || ip === '::1';
}

/** Lee `sub` del JWT sin validarlo: el nodo no tiene la clave. La confianza viene del token de equipo (§5). */
function reclamosJwt(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
  if (!m) return null;
  try { return JSON.parse(Buffer.from(m[1].split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
}

function limitador({ porMinuto, ipDe }) {
  const cubos = new Map();
  const t = setInterval(() => cubos.clear(), 60000);
  t.unref?.();
  return (req, res, next) => {
    const ip = ipDe(req);
    const n = (cubos.get(ip) || 0) + 1;
    cubos.set(ip, n);
    if (n > porMinuto) return next(new ErrorHttp(429, 'Demasiadas peticiones', 'DEMASIADAS_PETICIONES'));
    next();
  };
}

function crearApp(n) {
  const {
    db, motor, hub, modos, oplog, espejo, nube, opciones,
  } = n;
  const ipDe = opciones.ipDe || ((req) => req.socket.remoteAddress);
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);

  // ── Frontera ────────────────────────────────────────────────────────────
  app.use((req, res, next) => {
    if (!ipPrivada(ipDe(req))) {
      req.socket.destroy?.call(req.socket);
      return;
    }
    next();
  });

  app.use((req, res, next) => {
    const origen = req.get('origin');
    if (origen && (origen === 'null' || /^https?:\/\/[^/]+:8787$/.test(origen) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen) || origen.startsWith('app://'))) {
      res.set({
        'Access-Control-Allow-Origin': origen,
        Vary: 'Origin',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Token-Equipo, X-Usuario-Id, X-Usuario-Nombre, Idempotency-Key',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      });
      if (req.get('access-control-request-private-network')) res.set('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  app.use('/api', express.json({ limit: '1mb' }));
  app.post(`${PUB}/*`, limitador({ porMinuto: opciones.limitePublico ?? 600, ipDe }));

  // ── Identidad ───────────────────────────────────────────────────────────
  const usoAnotado = new Map();
  const conEquipo = ruta(async (req, res, next) => {
    const token = req.get('x-token-equipo');
    const e = token ? await db.get('SELECT id, revocado_en FROM equipo WHERE token_hash=?', [sha256(token)]) : null;
    if (!e || e.revocado_en) throw new ErrorHttp(401, 'Este equipo no está emparejado con el servidor de la oficina', 'EQUIPO_NO_AUTORIZADO');
    req.equipoId = e.id;
    // Una vez por minuto: cada escritura es un fsync, y el panel consulta seguido.
    if (Date.now() - (usoAnotado.get(e.id) ?? 0) > 60000) {
      usoAnotado.set(e.id, Date.now());
      await db.run('UPDATE equipo SET ultimo_uso=? WHERE id=?', [ahoraLocal(), e.id]);
    }
    next();
  });

  /**
   * El roster de la nube solo trae a quien ms-turnos conoce (§9.2): un asesor que trabaja por rol no está.
   * Dejarlo fuera lo sacaría de la operación justo sin internet, así que se acepta en un equipo emparejado
   * siempre que se identifique; cada operación queda con usuario_id y equipo_id.
   */
  const conUsuario = ruta(async (req, res, next) => {
    const jwt = reclamosJwt(req);
    const id = limpiar(req.get('x-usuario-id')) ?? limpiar(jwt?.sub);
    if (!id) throw new ErrorHttp(401, 'Falta identificar al usuario', 'USUARIO_REQUERIDO');
    const r = await motor.uno('roster', id);
    const nombre = r?.nombre ?? limpiar(decodeURIComponent(req.get('x-usuario-nombre') || '')) ?? limpiar(jwt?.nombre) ?? limpiar(jwt?.name) ?? null;
    req.ctx = { usuario_id: id, usuario_nombre: nombre, equipo_id: req.equipoId, en_roster: !!r };
    next();
  });

  const conMando = (req, res, next) => {
    if (modos.modo === MODOS.NUBE) return next(new ErrorHttp(409, 'La oficina está con internet: esta operación va a la nube', 'NODO_EN_NUBE'));
    next();
  };

  const asesor = [conEquipo, conUsuario, conMando];

  // ── Reenvío a la nube ───────────────────────────────────────────────────
  async function reenviar(req, res) {
    if (modos.modo !== MODOS.NUBE || !nube.url) throw soloInternet();
    let r;
    try {
      r = await nube.reenviarPublico(req.method, req.originalUrl, req.method === 'GET' ? null : (req.body ?? null), {});
    } catch (e) {
      if (e.red) throw soloInternet();
      throw e;
    }
    res.status(r.status);
    for (const h of ['content-type', 'cache-control']) if (r.headers.get(h)) res.set(h, r.headers.get(h));
    if (r.body) Readable.fromWeb(r.body).pipe(res);
    else res.end();
  }

  // ── Público: pantallas ──────────────────────────────────────────────────
  const pub = express.Router();

  pub.get('/pantalla/:codigo', ruta(async (req, res) => res.json(await motor.vistaPantalla(req.params.codigo, modos.modo))));
  pub.get('/pantalla/:codigo/piezas', ruta(async (req, res) => {
    const p = await motor.pantalla(req.params.codigo);
    res.json(motor.piezasVigentes(p.vista?.piezas, modos.modo));
  }));
  pub.get('/pantalla/:codigo/avisos', ruta(async (req, res) => {
    const p = await motor.pantalla(req.params.codigo);
    res.json(motor.vigentes(p.vista?.avisos));
  }));
  pub.get('/pantalla/:codigo/diseno', ruta(async (req, res) => {
    const p = await motor.pantalla(req.params.codigo);
    res.json(p.vista?.diseno ?? null);
  }));
  pub.get('/pantalla/:codigo/eventos', ruta(async (req, res) => {
    await motor.pantalla(req.params.codigo);
    const of = await motor.oficina();
    hub.suscribir(`oficina:${of.id}`, req, res);
  }));

  pub.post('/pantalla/:codigo/latido', ruta(async (req, res) => {
    const p = await motor.pantalla(req.params.codigo);
    const cuerpo = req.body && typeof req.body === 'object' ? req.body : {};
    await n.guardarEstadoPantalla(p, cuerpo);
    const acuses = Array.isArray(cuerpo.comandos_ok) ? cuerpo.comandos_ok : [];
    if (cuerpo.ultimo_comando_id) acuses.push(cuerpo.ultimo_comando_id);
    for (const id of acuses) await db.run('UPDATE comando SET acusado=? WHERE id=? AND pantalla_id=?', [Date.now(), String(id), p.id]);
    res.json({ ok: true });
  }));

  pub.get('/pantalla/:codigo/comandos', ruta(async (req, res) => {
    const p = await motor.pantalla(req.params.codigo);
    const f = await db.all('SELECT id, tipo, args FROM comando WHERE pantalla_id=? AND acusado IS NULL AND creado>? ORDER BY creado',
      [p.id, Date.now() - 10 * 60000]);
    res.json({ comandos: f.map((c) => ({ id: c.id, tipo: c.tipo, args: JSON.parse(c.args) })) });
  }));

  pub.post('/pantalla/:codigo/emision', ruta(async (req, res) => {
    const p = await motor.pantalla(req.params.codigo);
    if (req.body?.media_id == null) throw new ErrorHttp(400, 'media_id es obligatorio');
    if (modos.modo === MODOS.NUBE) {
      try {
        await nube.reenviarPublico('POST', req.originalUrl, req.body, {});
        return res.json({ ok: true });
      } catch (e) { if (!e.red) throw e; }
    }
    const segundos = Math.max(0, Math.min(3600, Number(req.body.segundos) || 0));
    await db.transaccion(() => oplog.agregar('emision.sumar', null, {
      media_id: req.body.media_id, pantalla_id: p.id, fecha: hoy(), emisiones: 1, segundos,
    }, {}, []));
    res.json({ ok: true });
  }));

  // ── Público: emparejar televisores (§6.5) ───────────────────────────────
  pub.post('/reproductores/emparejar', ruta(async (req, res) => {
    const id = limpiar(req.body?.reproductor_id);
    if (!id) throw new ErrorHttp(400, 'reproductor_id es obligatorio');
    const r = await db.transaccion(async () => {
      let f = await db.get('SELECT * FROM reproductor WHERE reproductor_id=?', [id]);
      if (!f) {
        f = { reproductor_id: id, codigo: codigoNuevo(), pantalla_id: null };
        await db.run('INSERT INTO reproductor(reproductor_id,codigo,tipo,version,resolucion,visto) VALUES(?,?,?,?,?,?)',
          [id, f.codigo, req.body.tipo ?? null, req.body.version ?? null, req.body.resolucion ?? null, Date.now()]);
      } else {
        await db.run('UPDATE reproductor SET visto=?, tipo=COALESCE(?,tipo), version=COALESCE(?,version), resolucion=COALESCE(?,resolucion) WHERE reproductor_id=?',
          [Date.now(), req.body.tipo ?? null, req.body.version ?? null, req.body.resolucion ?? null, id]);
      }
      return f;
    });
    const p = r.pantalla_id ? await motor.uno('pantalla', r.pantalla_id) : null;
    if (p) return res.json({ estado: 'ASIGNADO', codigo_emparejamiento: r.codigo, codigo_pantalla: p.codigo_publico, nombre_pantalla: p.nombre });
    res.json({ estado: 'PENDIENTE', codigo_emparejamiento: r.codigo, codigo_pantalla: null, nombre_pantalla: null });
  }));

  // §9.6: este flujo es de la nube; sin ella no hay emparejamiento nuevo por aquí.
  pub.post('/emparejar', ruta(reenviar));
  pub.get('/emparejar/:codigo', ruta(reenviar));

  // ── Público: kiosco (§9.5) ──────────────────────────────────────────────
  async function kiosco(codigo) {
    const c = limpiar(codigo);
    const k = c == null ? null : await motor.porClave('kiosco', c.toUpperCase());
    if (!k) throw new ErrorHttp(404, 'Kiosco no encontrado');
    return k;
  }

  pub.get('/kiosco/:codigo', ruta(async (req, res) => {
    const k = await kiosco(req.params.codigo);
    const of = await motor.oficina();
    const m = await motor.mapas();
    const cola = await motor.colaDeEspera(of.id, hoy(), m);
    res.json({ ...k, cola: { en_espera: cola.length }, generado_en: ahoraLocal() });
  }));

  pub.post('/kiosco/:codigo/turno', ruta(async (req, res) => {
    const k = await kiosco(req.params.codigo);
    const clave = limpiar(req.get('idempotency-key'));
    if (!clave || clave.length > 64) throw new ErrorHttp(400, 'Falta la cabecera Idempotency-Key', 'FALTA_IDEMPOTENCY_KEY');

    // NUBE: el tiquete lo emite la nube. Si no contesta, la persona no se queda sin turno por los 45 s
    // que tarda en declararse ISLA: se emite aquí y sube con el resto.
    if (modos.modo === MODOS.NUBE && nube.url && nube.secreto) {
      try {
        const r = await nube.reenviarPublico('POST', req.originalUrl, req.body ?? {}, { 'Idempotency-Key': clave });
        const texto = await r.text();
        res.status(r.status).type('application/json').send(texto);
        if (r.ok) modos.traerCambios();
        return;
      } catch (e) { if (!e.red) throw e; }
    }

    const servicioId = req.body?.servicio_id;
    const visibles = (k.areas || []).flatMap((a) => a.servicios || []);
    if (servicioId == null || !visibles.some((s) => String(s.id) === String(servicioId))) {
      throw new ErrorHttp(400, 'El servicio no está disponible en este kiosco');
    }
    const documento = limpiar(req.body.documento);
    if (k.pide_documento === 'OBLIGATORIO' && documento == null) throw new ErrorHttp(400, 'El documento es obligatorio');
    const prioridad = k.preferencial && req.body.prioridad === 'PREFERENCIAL' ? 'PREFERENCIAL' : 'NORMAL';
    const of = await motor.oficina();
    const tiq = await motor.tomarTurno(of.id, {
      servicio_id: servicioId, prioridad, canal: 'KIOSCO', documento,
    }, { equipo_id: `kiosco:${k.kiosco_id}` }, { publico: true, idempotencyKey: `${k.kiosco_id}:${clave}`, claveNube: clave });
    res.status(tiq.repetido ? 200 : 201).json({
      turno_id: tiq.turno.id, codigo: tiq.turno.codigo, servicio_nombre: tiq.servicio_nombre,
      area_nombre: tiq.area_nombre, area_referencia: tiq.area_referencia, oficina_nombre: tiq.oficina_nombre,
      delante: tiq.turno.delante, espera_estimada_min: tiq.turno.espera_estimada_min,
      // Sin el motivo de escalado: va en papel, y dice quién está a cargo (KioscoTiqueteOut).
      mensaje: motor.mensajeDelante(tiq.turno.delante), creado_en: tiq.turno.creado_en,
    });
  }));

  pub.post('/kiosco/:codigo/latido', ruta(async (req, res) => {
    const k = await kiosco(req.params.codigo);
    await motor.guardarCat('kiosco_estado', k.kiosco_id, {
      ...(req.body && typeof req.body === 'object' ? req.body : {}),
      codigo_publico: k.codigo_publico, ultimo_latido: ahoraLocal(),
    });
    res.json({ ok: true });
  }));

  /** Sin PIN no hay nada que proteger. Tras 5 fallos seguidos, 429 por 15 min: el código del kiosco está a la vista. */
  const intentosPin = new Map();
  pub.post('/kiosco/:codigo/salida', ruta(async (req, res) => {
    const k = await kiosco(req.params.codigo);
    if (!k.pin_salida_hash) return res.json({ ok: true });
    const previo = intentosPin.get(k.kiosco_id);
    if (previo?.hasta > Date.now()) throw new ErrorHttp(429, 'Demasiados intentos, espere unos minutos');
    const pin = req.body?.pin == null ? null : String(req.body.pin);
    const hash = Buffer.from(sha256(`${k.kiosco_id}:${pin}`));
    const guardado = Buffer.from(String(k.pin_salida_hash));
    const correcto = pin != null && hash.length === guardado.length && crypto.timingSafeEqual(hash, guardado);
    if (correcto) {
      intentosPin.delete(k.kiosco_id);
      return res.json({ ok: true });
    }
    const fallos = (previo?.hasta ? 0 : previo?.fallos ?? 0) + 1;
    intentosPin.set(k.kiosco_id, fallos >= 5 ? { fallos, hasta: Date.now() + 15 * 60000 } : { fallos });
    res.json({ ok: false });
  }));

  /** ESC/POS de red (§7). Solo datos del tiquete: nunca documento ni nombre. */
  pub.post('/kiosco/:codigo/imprimir', ruta(async (req, res) => {
    const k = await kiosco(req.params.codigo);
    const imp = k.impresora;
    if (!imp?.ip) throw new ErrorHttp(404, 'Este kiosco no tiene impresora de red');
    // La configuración llega de la nube, pero el nodo no abre conexiones fuera de la LAN (§10).
    if (!ipPrivada(imp.ip)) throw new ErrorHttp(400, 'La impresora no está en la red de la oficina');
    const t = await motor.turno(req.body?.turno_id);
    if (!t) throw new ErrorHttp(404, 'Turno no encontrado');
    const m = await motor.mapas();
    const of = await motor.oficina();
    if (String(t.oficina_id) !== String(of.id)) throw new ErrorHttp(404, 'Turno no encontrado');
    try {
      await enviarEscPos(imp.ip, Number(imp.puerto) || 9100, escPosTiquete({
        oficina: of.nombre, codigo: t.codigo, area: t.area_id == null ? null : m.areas.get(String(t.area_id))?.nombre,
        servicio: m.servicios.get(String(t.servicio_id))?.nombre, hora: t.creado_en,
      }));
    } catch (e) {
      n.log('impresora', e.message);
      return res.status(502).json({ ok: false, mensaje: 'La impresora no respondió' });
    }
    res.json({ ok: true });
  }));

  // ── Público: el celular y la agenda (requieren la nube; §4.3, §4.5) ──────
  pub.get('/cartel/:codigo', ruta(reenviar));
  pub.get('/cartel/:codigo/servicios', ruta(reenviar));
  pub.post('/cartel/:codigo/turno', ruta(async (req, res) => {
    if (modos.modo === MODOS.NUBE) return reenviar(req, res);
    throw new ErrorHttp(409, 'Tome su turno en el kiosco de la oficina', 'OFICINA_SIN_CONEXION');
  }));
  pub.use('/agenda', ruta(reenviar));
  pub.post('/turno/:id/llegue', ruta(reenviar));
  pub.get('/turno/:id/senales', ruta(reenviar));
  pub.post('/turno/:id/senal', ruta(reenviar));
  pub.get('/turno/:id/ice', ruta(reenviar));

  // Sin PII: en LAN va por HTTP, y el id del turno lo vería cualquiera que lo capture (§10).
  pub.get('/turno/:id', ruta(async (req, res) => res.json(await motor.seguimiento(req.params.id, { publico: true }))));
  pub.get('/turno/:id/eventos', ruta(async (req, res) => {
    const t = await motor.turno(req.params.id);
    if (!t) throw new ErrorHttp(404, 'Turno no encontrado');
    hub.suscribir(`oficina:${t.oficina_id}`, req, res);
  }));
  pub.post('/turno/:id/cancelar', ruta(async (req, res) => {
    if (modos.modo === MODOS.NUBE) return reenviar(req, res);
    res.json(await motor.cancelarEnEspera({ usuario_nombre: 'La persona (celular)' }, req.params.id, null));
  }));

  // ── Público: voz, QR y archivos ─────────────────────────────────────────
  // Sin el mp3, el 404 es la señal para que el televisor use su voz local (§6.6).
  pub.get('/voz/pantalla/:codigo/llamado/:turnoId', ruta(async (req, res) => {
    if (modos.modo === MODOS.NUBE) return reenviar(req, res);
    throw new ErrorHttp(404, 'Sin audio en el nodo');
  }));
  pub.get('/voz/audio/:id', ruta(async (req, res) => {
    const a = await espejo.archivoDe(req.params.id);
    if (a) return enviarArchivo(res, a, 'audio/mpeg');
    if (modos.modo === MODOS.NUBE) return reenviar(req, res);
    throw new ErrorHttp(404, 'Sin audio en el nodo');
  }));

  pub.get('/qr', ruta(async (req, res) => {
    const data = String(req.query.data ?? '');
    if (!data || data.length > 1024) throw new ErrorHttp(400, 'data no valido');
    const tam = Math.max(64, Math.min(1024, Number(req.query.size) || 360));
    const png = await require('qrcode').toBuffer(data, { width: tam, margin: 1 });
    res.type('image/png').set('Cache-Control', 'public, max-age=86400').send(png);
  }));

  pub.get('/media/:id/archivo', ruta(async (req, res) => {
    const a = await espejo.archivoDe(req.params.id);
    if (a) return enviarArchivo(res, a);
    if (modos.modo === MODOS.NUBE && nube.url) return res.redirect(302, `${nube.url}${req.originalUrl}`);
    throw new ErrorHttp(404, 'La pieza no está disponible en el nodo');
  }));

  function enviarArchivo(res, a, porDefecto = 'application/octet-stream') {
    return new Promise((ok, mal) => {
      res.sendFile(a.ruta, {
        acceptRanges: true,
        headers: { 'Content-Type': a.mime || porDefecto, 'Cache-Control': 'public, max-age=604800' },
      }, (e) => (e && !res.headersSent ? mal(e) : ok()));
    });
  }

  app.use(PUB, pub);

  // ── Operación de asesores ───────────────────────────────────────────────
  const ops = express.Router();
  const exigirId = async (req) => motor.exigirOficina(req.params.id);

  ops.get('/oficinas', conEquipo, ruta(async (req, res) => res.json(await motor.lista('oficina'))));
  ops.get('/oficinas/:id', conEquipo, ruta(async (req, res) => res.json(await exigirId(req))));
  ops.get('/oficinas/:id/puntos', conEquipo, ruta(async (req, res) => {
    await exigirId(req);
    res.json(await motor.lista('punto'));
  }));
  ops.get('/oficinas/:id/servicios', conEquipo, ruta(async (req, res) => {
    const of = await exigirId(req);
    const m = await motor.mapas();
    const cola = await motor.colaDeEspera(of.id, hoy(), m);
    const salida = [];
    for (const s of m.servicios.values()) {
      if (req.query.soloPublicos === 'true' && s.publico === false) continue;
      const en = cola.filter((t) => t.servicio_id === s.id).length;
      salida.push({ ...s, en_espera: en, espera_estimada_min: await motor.estimarEspera(of.id, s, en) });
    }
    res.json(salida.sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0) || String(a.nombre).localeCompare(String(b.nombre))));
  }));
  ops.get('/oficinas/:id/cola', conEquipo, ruta(async (req, res) => res.json(await motor.cola(req.params.id, req.query.fecha))));
  ops.get('/oficinas/:id/tablero', conEquipo, ruta(async (req, res) => {
    const of = await exigirId(req);
    const d = req.query.desde || hoy();
    const h = req.query.hasta || d;
    if (h < d) throw new ErrorHttp(400, 'Rango de fechas invertido');
    res.json(await motor.tablero(of.id, d, h));
  }));
  ops.get('/oficinas/:id/historial', conEquipo, ruta(async (req, res) => {
    const of = await exigirId(req);
    const d = req.query.desde || hoy();
    res.json(await motor.historial(of.id, d, req.query.hasta || d, Number(req.query.page) || 0, Math.min(Number(req.query.size) || 50, 200)));
  }));
  ops.get('/oficinas/:id/en-turno', conEquipo, ruta(async (req, res) => {
    await exigirId(req);
    res.json(await motor.enTurno());
  }));
  ops.get('/turnos/:id', conEquipo, ruta(async (req, res) => res.json(await motor.seguimiento(req.params.id))));
  ops.get('/turnos/:id/eventos', conEquipo, ruta(async (req, res) => res.json(await motor.eventosDe(req.params.id))));
  ops.get('/clasificaciones', conEquipo, ruta(async (req, res) => res.json(await motor.lista('clasificacion'))));
  ops.get('/apoyos', conEquipo, (req, res) => res.json([]));
  ops.get('/soy-admin', conEquipo, (req, res) => res.json({ admin: false }));
  ops.get('/formulario/estado', conEquipo, (req, res) => res.json({
    documento: req.query.documento ?? null, estado: 'DESCONOCIDO', paso: null, completo: null, listo: false,
    etiqueta: 'Formulario sin verificar', nombre: null, telefono: null, correo: null, url: null,
  }));

  ops.post('/oficinas/:id/turnos', asesor, ruta(async (req, res) => {
    res.status(201).json(await motor.tomarTurno(req.params.id, { ...req.body, canal: req.body?.canal ?? 'RECEPCION' }, req.ctx));
  }));
  ops.post('/turnos/:id/asignar', asesor, ruta(async (req, res) => res.json(await motor.asignar(req.ctx, req.params.id, req.body?.punto_id ?? null))));
  ops.post('/turnos/:id/cancelar', asesor, ruta(async (req, res) => res.json(await motor.cancelarEnEspera(req.ctx, req.params.id, req.body?.motivo))));

  ops.get('/atencion/estado', conEquipo, conUsuario, ruta(async (req, res) => res.json(await motor.estadoAtencion(req.ctx.usuario_id))));
  ops.get('/atencion/mis-areas', conEquipo, conUsuario, ruta(async (req, res) => res.json(await motor.misAreas(req.ctx.usuario_id))));
  ops.post('/atencion/abrir', asesor, ruta(async (req, res) => res.json(await motor.abrirPuesto(req.ctx, req.body))));
  ops.post('/atencion/cerrar-puesto', asesor, ruta(async (req, res) => {
    await motor.cerrarPuesto(req.ctx);
    res.json(await motor.estadoAtencion(req.ctx.usuario_id));
  }));
  ops.post('/atencion/llamar', asesor, ruta(async (req, res) => res.json(await motor.llamar(req.ctx, req.body))));
  ops.post('/atencion/iniciar/:id', asesor, ruta(async (req, res) => res.json(await motor.iniciar(req.ctx, req.params.id))));
  ops.post('/atencion/cerrar', asesor, ruta(async (req, res) => res.json(await motor.cerrar(req.ctx, req.body))));
  ops.post('/atencion/transferir', asesor, ruta(async (req, res) => res.json(await motor.transferir(req.ctx, req.body))));
  ops.post('/atencion/aplazar/:id', asesor, ruta(async (req, res) => res.json(await motor.aplazar(req.ctx, req.params.id, req.body?.motivo))));
  ops.post('/atencion/jornada/iniciar', asesor, ruta(async (req, res) => res.json(await motor.iniciarJornada(req.ctx, req.body))));
  ops.post('/atencion/jornada/terminar', asesor, ruta(async (req, res) => res.json(await motor.terminarJornada(req.ctx))));

  ops.get('/eventos/oficina/:id', conEquipo, ruta(async (req, res) => {
    await exigirId(req);
    hub.suscribir(`oficina:${req.params.id}`, req, res);
  }));
  ops.get('/eventos/mios', conEquipo, conUsuario, (req, res) => hub.suscribir(`usuario:${req.ctx.usuario_id}`, req, res));
  ops.get('/eventos/conexiones', conEquipo, (req, res) => res.json({ oficinas: hub.conexiones(), usuarios: 0 }));

  // Lectura de pantallas y comandos: valen en cualquier modo, el nodo es quien habla con los televisores.
  ops.get('/oficinas/:id/pantallas', conEquipo, ruta(async (req, res) => {
    await exigirId(req);
    res.json((await motor.lista('pantalla')).map((p) => p.pantalla));
  }));
  const monitor = ruta(async (req, res) => {
    await exigirId(req);
    res.json(await n.monitor());
  });
  ops.get('/oficinas/:id/pantallas/monitor', conEquipo, monitor);
  ops.get('/oficinas/:id/pantallas/estado', conEquipo, monitor);
  ops.get('/pantallas/:id', conEquipo, ruta(async (req, res) => {
    const p = await motor.uno('pantalla', req.params.id);
    if (!p) throw new ErrorHttp(404, 'Pantalla no encontrada');
    res.json(p.pantalla);
  }));
  ops.get('/pantallas/:id/diseno', conEquipo, ruta(async (req, res) => {
    const p = await motor.uno('pantalla', req.params.id);
    if (!p) throw new ErrorHttp(404, 'Pantalla no encontrada');
    res.json(p.vista?.diseno ?? null);
  }));
  ops.get('/pantallas/:id/estado', conEquipo, ruta(async (req, res) => {
    const f = (await n.monitor()).find((x) => x.pantalla_id === req.params.id);
    if (!f) throw new ErrorHttp(404, 'Pantalla no encontrada');
    res.json(f);
  }));
  ops.post('/pantallas/:id/comando', conEquipo, ruta(async (req, res) => {
    const p = await motor.uno('pantalla', req.params.id);
    if (!p) throw new ErrorHttp(404, 'Pantalla no encontrada');
    const tipo = limpiar(req.body?.comando);
    if (!['identificar', 'recargar', 'silenciar', 'activar_audio', 'aplicar_diseno'].includes(tipo)) {
      throw new ErrorHttp(400, 'Comando no valido');
    }
    res.status(202).json(await n.enviarComando(p, tipo, req.body?.datos));
  }));

  async function asignarReproductor(codigo, pantallaId) {
    const r = await db.get('SELECT reproductor_id FROM reproductor WHERE codigo=?', [String(codigo ?? '').trim().toUpperCase()]);
    if (!r) throw new ErrorHttp(404, 'Código de emparejamiento no encontrado', 'CODIGO_NO_ENCONTRADO');
    const p = await motor.uno('pantalla', pantallaId);
    if (!p) throw new ErrorHttp(404, 'Pantalla no encontrada');
    await db.run('UPDATE reproductor SET pantalla_id=? WHERE reproductor_id=?', [p.id, r.reproductor_id]);
    return p.pantalla;
  }
  ops.post('/reproductores/asignar', conEquipo, ruta(async (req, res) => {
    res.json(await asignarReproductor(req.body?.codigo_emparejamiento, req.body?.pantalla_id));
  }));
  ops.post('/oficinas/:id/pantallas/emparejar', conEquipo, ruta(async (req, res) => {
    await exigirId(req);
    if (req.body?.pantalla_id == null) throw soloInternet(); // crear una pantalla es edición
    res.json(await asignarReproductor(req.body.codigo, req.body.pantalla_id));
  }));

  // Todo lo demás de /api/v1/turnos es edición: evita conflictos (§5).
  ops.use((req, res, next) => next(soloInternet()));
  app.use(OPS, ops);

  // ── Nodo: panel y emparejamiento de equipos (§8.1) ──────────────────────
  const adm = express.Router();
  /** El panel del propio PC no tiene token la primera vez: es donde se ve el PIN. */
  const localOEquipo = (req, res, next) => (esLocal(req, ipDe) ? next() : conEquipo(req, res, next));

  adm.get('/info', ruta(async (req, res) => {
    const of = await motor.oficina().catch(() => null);
    res.json({
      nodo_id: n.nodoId(), oficina_id: of?.id ?? null, oficina_nombre: of?.nombre ?? null, modo: modos.modo,
      version: n.version, ip_lan: ipLan(), puerto: n.puerto(),
    });
  }));

  adm.post('/registrar', ruta(async (req, res) => {
    if (!esLocal(req, ipDe)) throw new ErrorHttp(403, 'Solo desde el propio equipo');
    res.status(201).json(await n.registrar(req.body || {}));
  }));

  adm.post('/equipos/emparejar', ruta(async (req, res) => {
    const nombre = limpiar(req.body?.nombre);
    const pin = limpiar(req.body?.pin);
    let valido = false;
    if (pin) {
      const r = await db.run('DELETE FROM pin_emparejar WHERE pin=? AND expira>?', [pin, Date.now()]);
      valido = r.cambios > 0;
    } else {
      valido = await n.jwtEsAdmin(req.get('authorization'));
    }
    if (!valido) throw new ErrorHttp(401, 'PIN no válido o vencido', 'PIN_INVALIDO');
    res.status(201).json(await n.crearEquipo(nombre));
  }));

  adm.post('/equipos/:id/revocar', localOEquipo, ruta(async (req, res) => {
    const r = await db.run('UPDATE equipo SET revocado_en=? WHERE id=? AND revocado_en IS NULL', [ahoraLocal(), req.params.id]);
    if (!r.cambios) throw new ErrorHttp(404, 'Equipo no encontrado');
    res.json({ ok: true });
  }));

  adm.get('/panel', localOEquipo, ruta(async (req, res) => res.json(await n.panel())));
  adm.get('/conflictos', localOEquipo, ruta(async (req, res) => res.json(await oplog.bandeja())));
  adm.post('/preparar', localOEquipo, ruta(async (req, res) => {
    n.preparar();
    res.status(202).json(await n.estadoPreparar());
  }));
  adm.get('/preparar', localOEquipo, ruta(async (req, res) => res.json(await n.estadoPreparar())));

  // descubrimiento/ no autentica: va detrás del token (ver su README).
  adm.use('/equipos-detectados', localOEquipo, (req, res, next) => {
    if (!n.descubrimiento) return res.json([]);
    req.url = req.originalUrl;
    if (!n.descubrimiento.manejadorHttp(req, res)) next();
  });

  app.use(NODO, adm);
  app.use('/api', (req, res, next) => next(new ErrorHttp(404, 'Ruta no encontrada')));

  // ── Reproductor ligero (§6.5) y bundle ──────────────────────────────────
  const dirTv = path.join(__dirname, '..', 'publico', 'tv');
  if (fs.existsSync(dirTv)) {
    app.use('/tv/test', (req, res) => res.status(404).end());
    app.use('/tv', (req, res, next) => {
      res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https:; media-src 'self' https:; style-src 'self' 'unsafe-inline'");
      next();
    }, express.static(dirTv, { index: 'index.html' }));
  }

  montarBundle(app, opciones.dirBundle, n);
  // Logo por defecto del diseño de la TV: sin internet no hay de dónde más traerlo. El bundle, si está, gana.
  app.use('/logos', express.static(path.join(__dirname, '..', 'publico', 'logos'), { index: false, maxAge: '1h' }));

  app.use((req, res) => res.status(404).type('text/plain').send('No encontrado'));

  // eslint-disable-next-line no-unused-vars
  app.use((e, req, res, next) => {
    if (res.headersSent) { res.end(); return; }
    let status = e.status || e.statusCode || 500;
    if (!(e instanceof ErrorHttp) && status === 500) n.log('http', `${req.method} ${req.path}: ${e.stack || e.message}`);
    if (e.type === 'entity.parse.failed') status = 400;
    const mensaje = status === 500 ? 'Error interno del nodo' : e.message;
    res.status(status).json({ status, error: mensaje, message: mensaje, mensaje, codigo: e.codigo ?? null, path: req.originalUrl.split('?')[0] });
  });

  return app;
}

/** Sin tildes: la página de códigos varía por impresora, y un texto simple se lee en todas. */
function escPosTiquete({ oficina, codigo, area, servicio, hora }) {
  const texto = (v) => Buffer.from(`${String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '?')}\n`, 'latin1');
  return Buffer.concat([
    Buffer.from([0x1b, 0x40, 0x1b, 0x61, 0x01]), // inicializar, centrar
    texto(oficina), Buffer.from([0x1d, 0x21, 0x33]), texto(codigo), Buffer.from([0x1d, 0x21, 0x00]),
    ...(area ? [texto(area)] : []), ...(servicio ? [texto(servicio)] : []), texto(String(hora ?? '').replace('T', ' ')),
    Buffer.from([0x1b, 0x64, 0x04, 0x1d, 0x56, 0x42, 0x00]), // avanzar y cortar
  ]);
}

function enviarEscPos(ip, puerto, datos) {
  return new Promise((ok, mal) => {
    const s = net.connect({ host: ip, port: puerto, timeout: 5000 });
    s.once('connect', () => s.end(datos));
    s.once('close', (conError) => { if (!conError) ok(); });
    s.once('timeout', () => s.destroy(new Error('Sin respuesta')));
    s.once('error', mal);
  });
}

function codigoNuevo() {
  let c = '';
  for (let i = 0; i < 6; i += 1) c += ALFABETO_CODIGO[crypto.randomInt(ALFABETO_CODIGO.length)];
  return c;
}

/**
 * Sirve dist/ con enrutado por hash. La CSP del index.html es una lista blanca de la nube y dejaría a la app sin
 * poder hablar con su propio nodo (una meta CSP se suma a la cabecera), así que se quita y va la del nodo.
 */
function montarBundle(app, dir, n) {
  const candidatos = dir ? ['index.html', 'index.csr.html'].map((f) => path.join(dir, f)) : [];
  const archivo = candidatos.find((f) => fs.existsSync(f));
  if (!archivo) {
    app.get('/', (req, res) => res.status(503).type('text/plain').send('Este nodo no tiene la aplicación web instalada. Use /tv.'));
    return;
  }
  const crudo = fs.readFileSync(archivo, 'utf8')
    .replace(/<meta[^>]*http-equiv=["']Content-Security-Policy["'][\s\S]*?>/gi, '')
    // Carga diferida de estilos con onload: un manejador en línea que la CSP bloquearía y dejaría la hoja en media=print.
    .replace(/\s+media="print"\s+onload="[^"]*"/g, '');

  const servirIndex = (req, res) => {
    const nonce = crypto.randomBytes(16).toString('base64');
    const conf = `<script>window.__NODO_OFICINA__=${JSON.stringify({ modo: n.modos.modo, version: n.version }).replace(/</g, '\\u003c')};</script>`;
    const html = crudo.replace(/<head([^>]*)>/i, `<head$1>${conf}`).replace(/<script(?![^>]*\bsrc=)/gi, `<script nonce="${nonce}"`);
    res.set({
      'Content-Security-Policy': [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}'`,
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https:",
        "media-src 'self' blob: https:",
        "connect-src 'self'",
        'frame-src https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com',
        "object-src 'none'",
        "base-uri 'self'",
      ].join('; '),
      'Cache-Control': 'no-cache',
    }).type('html').send(html);
  };

  // Los enlaces del backend van sin # y el router es por hash (§1).
  app.get(/^\/(pantalla|t|kiosco|agenda)(\/.*)?$/, (req, res) => {
    const q = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    res.redirect(302, `/#${req.path}${q}`);
  });
  app.get('/', servirIndex);
  app.get('/index.html', servirIndex);
  app.use(express.static(dir, { index: false, dotfiles: 'ignore', maxAge: '1h' }));
}

module.exports = { crearApp, codigoNuevo };
