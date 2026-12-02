'use strict';
/**
 * Busca televisores y similares en la red de la oficina: mDNS y SSDP DIAL (plan §6.3).
 *
 * Solo guarda nombre, IP, modelo y tipo. Un equipo detectado NO significa que funcione:
 * el estado de una pantalla sale únicamente de su latido (§6.4).
 *
 * Node puro, sin dependencias. Las consultas mDNS salen de un puerto efímero (consulta
 * «legacy unicast», RFC 6762 §6.7): el equipo responde directo y no hace falta ocupar el 5353,
 * que en Windows o Linux suele tenerlo otro servicio.
 */
const dgram = require('node:dgram');
const http = require('node:http');
const os = require('node:os');

const SERVICIOS_MDNS = ['_googlecast._tcp.local', '_airplay._tcp.local', '_androidtvremote2._tcp.local'];
const ST_DIAL = 'urn:dial-multiscreen-org:service:dial:1';
const MDNS = { host: '224.0.0.251', port: 5353 };
const SSDP = { host: '239.255.255.250', port: 1900 };
const INTERVALO_MS = 5 * 60_000;
const VENTANA_MS = 2500;
const OLVIDAR_MS = 24 * 3_600_000;
const MAX_EQUIPOS = 256;
const MAX_DESCRIPCION = 64 * 1024;
const TIPO_PTR = 12, TIPO_TXT = 16, TIPO_A = 1, TIPO_SRV = 33;

function esIpPrivada(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip));
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (m.slice(1).some(x => Number(x) > 255)) return false;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** Texto ajeno recibido de la red: sin caracteres de control y con tope de largo. */
function limpiar(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
  return s || null;
}

// ── DNS ──────────────────────────────────────────────────────────────────

function consultaMdns(servicios = SERVICIOS_MDNS) {
  const partes = [Buffer.from([0, 0, 0, 0, 0, servicios.length, 0, 0, 0, 0, 0, 0])];
  for (const s of servicios) {
    for (const et of s.split('.')) { partes.push(Buffer.from([et.length]), Buffer.from(et)); }
    partes.push(Buffer.from([0, 0, TIPO_PTR, 0, 1]));
  }
  return Buffer.concat(partes);
}

/** Lee un nombre DNS con compresión. Lanza con punteros en bucle o fuera del paquete. */
function leerNombre(buf, inicio) {
  const etiquetas = [];
  let i = inicio, fin = -1, saltos = 0;
  for (;;) {
    if (i >= buf.length) throw new Error('nombre fuera del paquete');
    const n = buf[i];
    if (n === 0) { if (fin < 0) fin = i + 1; break; }
    if ((n & 0xc0) === 0xc0) {
      if (i + 1 >= buf.length || ++saltos > 16) throw new Error('puntero inválido');
      if (fin < 0) fin = i + 2;
      i = ((n & 0x3f) << 8) | buf[i + 1];
      continue;
    }
    if ((n & 0xc0) !== 0 || i + 1 + n > buf.length) throw new Error('etiqueta inválida');
    etiquetas.push(buf.toString('utf8', i + 1, i + 1 + n));
    i += n + 1;
  }
  return { nombre: etiquetas.join('.'), fin };
}

function leerTxt(buf) {
  const t = {};
  for (let i = 0; i < buf.length;) {
    const n = buf[i];
    const par = buf.toString('utf8', i + 1, Math.min(buf.length, i + 1 + n));
    const eq = par.indexOf('=');
    if (eq > 0) t[par.slice(0, eq).toLowerCase()] = par.slice(eq + 1);
    i += n + 1;
  }
  return t;
}

/** Registros de una respuesta DNS. Lanza si el paquete está mal formado. */
function leerRespuestaDns(buf) {
  if (buf.length < 12) throw new Error('paquete corto');
  if (!(buf[2] & 0x80)) return [];
  const qd = buf.readUInt16BE(4);
  const total = buf.readUInt16BE(6) + buf.readUInt16BE(8) + buf.readUInt16BE(10);
  let i = 12;
  for (let q = 0; q < qd; q++) i = leerNombre(buf, i).fin + 4;
  const registros = [];
  for (let r = 0; r < total; r++) {
    const { nombre, fin } = leerNombre(buf, i);
    if (fin + 10 > buf.length) throw new Error('registro corto');
    const tipo = buf.readUInt16BE(fin);
    const largo = buf.readUInt16BE(fin + 8);
    const datos = fin + 10;
    if (datos + largo > buf.length) throw new Error('datos fuera del paquete');
    const reg = { nombre, tipo };
    if (tipo === TIPO_PTR) reg.ptr = leerNombre(buf, datos).nombre;
    else if (tipo === TIPO_SRV && largo >= 7) reg.objetivo = leerNombre(buf, datos + 6).nombre;
    else if (tipo === TIPO_TXT) reg.txt = leerTxt(buf.subarray(datos, datos + largo));
    else if (tipo === TIPO_A && largo === 4) reg.ip = [...buf.subarray(datos, datos + 4)].join('.');
    registros.push(reg);
    i = datos + largo;
  }
  return registros;
}

/** Convierte una respuesta mDNS en hallazgos { ip, servicio, nombre, modelo }. */
function hallazgosMdns(buf, ipOrigen) {
  const regs = leerRespuestaDns(buf);
  const porNombre = (tipo, n) => regs.find(r => r.tipo === tipo && r.nombre.toLowerCase() === n.toLowerCase());
  const salida = [];
  for (const ptr of regs.filter(r => r.tipo === TIPO_PTR)) {
    const servicio = SERVICIOS_MDNS.find(s => s.toLowerCase() === ptr.nombre.toLowerCase());
    if (!servicio || !ptr.ptr) continue;
    const srv = porNombre(TIPO_SRV, ptr.ptr);
    const a = srv?.objetivo ? porNombre(TIPO_A, srv.objetivo) : null;
    const txt = porNombre(TIPO_TXT, ptr.ptr)?.txt ?? {};
    const instancia = ptr.ptr.slice(0, Math.max(0, ptr.ptr.length - servicio.length - 1));
    salida.push({
      ip: a?.ip ?? ipOrigen,
      servicio: servicio.replace(/\.local$/, ''),
      nombre: txt.fn || (instancia.includes('@') ? instancia.split('@').pop() : instancia),
      modelo: txt.md ?? txt.model ?? txt.am ?? null,
    });
  }
  return salida;
}

// ── SSDP ─────────────────────────────────────────────────────────────────

function consultaSsdp() {
  return Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: ${SSDP.host}:${SSDP.port}\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${ST_DIAL}\r\n\r\n`);
}

function leerRespuestaSsdp(buf) {
  const lineas = buf.toString('latin1').split(/\r?\n/);
  if (!/^HTTP\/1\.[01] 200/i.test(lineas[0] ?? '')) return null;
  const cab = {};
  for (const l of lineas.slice(1)) {
    const i = l.indexOf(':');
    if (i > 0) cab[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
  }
  return cab.st?.toLowerCase() === ST_DIAL ? cab : null;
}

function leerDescripcionXml(xml) {
  const campo = n => {
    const m = new RegExp(`<${n}[^>]*>([^<]*)</${n}>`, 'i').exec(xml);
    return m ? m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'") : null;
  };
  return { nombre: campo('friendlyName'), modelo: campo('modelName') };
}

/**
 * Pide la descripción del equipo SOLO a la IP que respondió: un paquete ajeno no puede
 * mandar al nodo a hacer peticiones a otro servidor.
 */
function pedirDescripcion(location, ipOrigen, timeoutMs = 2000) {
  return new Promise(resolve => {
    let url;
    try { url = new URL(location); } catch { return resolve({}); }
    if (url.protocol !== 'http:' || url.hostname !== ipOrigen) return resolve({});
    const req = http.get(url, { timeout: timeoutMs, agent: false }, res => {
      if (res.statusCode !== 200) { res.resume(); return resolve({}); }
      let xml = '';
      res.setEncoding('utf8');
      res.on('data', d => { xml += d; if (xml.length > MAX_DESCRIPCION) { res.destroy(); resolve(leerDescripcionXml(xml)); } });
      res.on('end', () => resolve(leerDescripcionXml(xml)));
      res.on('error', () => resolve({}));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve({}));
  });
}

// ── Clasificación ────────────────────────────────────────────────────────

/** ANDROID_TV | CHROMECAST | CAST_INTEGRADO | APPLE_TV | AIRPLAY | DIAL */
function clasificar(servicios, modelo) {
  const m = String(modelo ?? '').toLowerCase();
  if (servicios.includes('_androidtvremote2._tcp')) return 'ANDROID_TV';
  if (servicios.includes('_googlecast._tcp')) return /google tv/.test(m) ? 'ANDROID_TV' : m.startsWith('chromecast') ? 'CHROMECAST' : 'CAST_INTEGRADO';
  if (servicios.includes('_airplay._tcp')) return m.startsWith('appletv') || m.startsWith('apple tv') ? 'APPLE_TV' : 'AIRPLAY';
  return 'DIAL';
}

/** Interfaces reales de la oficina: fuera las virtuales de Docker, k3s, túneles y similares. */
function interfacesLan() {
  const ips = [];
  for (const [nombre, dirs] of Object.entries(os.networkInterfaces())) {
    if (/^(lo|docker|br-|veth|cni|flannel|tun|tap|wg|vEthernet)/i.test(nombre)) continue;
    for (const d of dirs ?? []) if (d.family === 'IPv4' && !d.internal && esIpPrivada(d.address)) ips.push(d.address);
  }
  return ips;
}

// ── Motor ────────────────────────────────────────────────────────────────

/**
 * @param {object} [op]
 * @param {number} [op.intervaloMs] cada cuánto escanea tras iniciar(); 5 min por defecto
 * @param {number} [op.ventanaMs]   cuánto espera respuestas en cada escaneo
 * @param {string[]} [op.interfaces] IP locales de salida; por defecto, las de la LAN
 * @param {{host,port}} [op.destinoMdns] solo para pruebas
 * @param {{host,port}} [op.destinoSsdp] solo para pruebas
 * @param {boolean} [op.permitirCualquierIp] solo para pruebas en loopback
 * @param {(ip:string)=>string|null} [op.pantallaDe] pantalla asignada a ese equipo, si el nodo la conoce
 * @param {(m:string)=>void} [op.log]
 */
function crearDescubrimiento(op = {}) {
  const intervaloMs = op.intervaloMs ?? INTERVALO_MS;
  const ventanaMs = op.ventanaMs ?? VENTANA_MS;
  const log = op.log ?? (() => {});
  const equipos = new Map();
  let temporizador = null;
  let enCurso = null;

  function anotar(h) {
    if (!esIpPrivada(h.ip)) return;
    if (!equipos.has(h.ip) && equipos.size >= MAX_EQUIPOS) return;
    const e = equipos.get(h.ip) ?? { ip: h.ip, nombre: null, modelo: null, servicios: [], tipo: 'DIAL', visto_en: null };
    e.nombre = limpiar(h.nombre) ?? e.nombre;
    e.modelo = limpiar(h.modelo) ?? e.modelo;
    if (h.servicio && !e.servicios.includes(h.servicio)) e.servicios.push(h.servicio);
    e.tipo = clasificar(e.servicios, e.modelo);
    e.visto_en = new Date().toISOString();
    equipos.set(h.ip, e);
  }

  function olvidarViejos() {
    const limite = Date.now() - OLVIDAR_MS;
    for (const [ip, e] of equipos) if (Date.parse(e.visto_en) < limite) equipos.delete(ip);
  }

  /** Socket efímero en una interfaz; manda la consulta y atiende respuestas hasta la ventana. */
  function sondear(ipLocal, destino, consulta, alMensaje) {
    return new Promise(resolve => {
      const s = dgram.createSocket('udp4');
      let cerrado = false;
      const cerrar = () => { if (!cerrado) { cerrado = true; try { s.close(); } catch { /* ya cerrado */ } resolve(); } };
      s.on('error', e => { log(`descubrimiento ${ipLocal}: ${e.message}`); cerrar(); });
      s.on('message', (m, info) => { try { alMensaje(m, info); } catch (e) { log(`paquete ignorado de ${info.address}: ${e.message}`); } });
      s.bind(0, ipLocal, () => {
        try {
          if (!op.destinoMdns && !op.destinoSsdp) { s.setMulticastInterface(ipLocal); s.setMulticastTTL(1); }
          s.send(consulta, destino.port, destino.host);
        } catch (e) { log(`descubrimiento ${ipLocal}: ${e.message}`); }
        setTimeout(cerrar, ventanaMs);
      });
    });
  }

  async function correrEscaneo() {
    const ips = op.interfaces ?? interfacesLan();
    const descripciones = [];
    const trabajos = [];
    const vistos = new Set();
    const permitido = ip => op.permitirCualquierIp || esIpPrivada(ip);
    for (const ip of ips) {
      trabajos.push(sondear(ip, op.destinoMdns ?? MDNS, consultaMdns(), (m, info) => {
        if (permitido(info.address)) hallazgosMdns(m, info.address).forEach(anotar);
      }));
      trabajos.push(sondear(ip, op.destinoSsdp ?? SSDP, consultaSsdp(), (m, info) => {
        const cab = leerRespuestaSsdp(m);
        if (!cab || !permitido(info.address) || vistos.has(info.address)) return;
        vistos.add(info.address);
        descripciones.push(pedirDescripcion(cab.location, info.address).then(d =>
          anotar({ ip: info.address, servicio: 'dial', nombre: d.nombre, modelo: d.modelo })));
      }));
    }
    await Promise.all(trabajos);
    await Promise.all(descripciones);
    olvidarViejos();
    return lista();
  }

  function escanear() {
    if (!enCurso) enCurso = correrEscaneo().finally(() => { enCurso = null; });
    return enCurso;
  }

  function lista() {
    // requiere_internet va en null («sin confirmar») hasta que un piloto en equipo real lo decida (§6.2).
    return [...equipos.values()].map(e => ({
      ...e, id: e.ip, nombre: e.nombre ?? e.ip, servicios: [...e.servicios],
      pantalla_id: op.pantallaDe?.(e.ip) ?? null, requiere_internet: null,
    }))
      .sort((a, b) => a.ip.localeCompare(b.ip, 'en', { numeric: true }));
  }

  function iniciar() {
    if (temporizador) return;
    escanear().catch(e => log(`descubrimiento: ${e.message}`));
    temporizador = setInterval(() => escanear().catch(e => log(`descubrimiento: ${e.message}`)), intervaloMs);
    temporizador.unref?.();
  }

  function detener() {
    if (temporizador) clearInterval(temporizador);
    temporizador = null;
  }

  /**
   * Atiende las rutas de equipos detectados; true si la petición era suya.
   * NO autentica: el nodo debe montarlo detrás de su control de token_equipo.
   */
  function manejadorHttp(req, res) {
    const ruta = (req.url ?? '').split('?')[0].replace(/\/$/, '');
    const responder = (cod, cuerpo) => { res.writeHead(cod, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(cuerpo)); };
    if (ruta === '/api/v1/nodo/equipos-detectados' && req.method === 'GET') { responder(200, lista()); return true; }
    if (ruta === '/api/v1/nodo/equipos-detectados/escanear' && req.method === 'POST') {
      escanear().then(l => responder(200, l), () => responder(500, { error: 'ESCANEO_FALLIDO' }));
      return true;
    }
    return false;
  }

  return { iniciar, detener, escanear, lista, manejadorHttp };
}

module.exports = {
  crearDescubrimiento, esIpPrivada, clasificar, interfacesLan,
  consultaMdns, leerRespuestaDns, hallazgosMdns, leerRespuestaSsdp, leerDescripcionXml, pedirDescripcion, consultaSsdp,
};
