// Vacantes entre computadores de una oficina sin internet (proceso principal, solo Electron).
// Contrato: microservices/PLAN-OFFLINE-ESCRITORIO-MOVIL.md §5. Firewall: docs/LAN-VACANTES-FIREWALL.md.
//
// Lo que aquí circula es información PROVISIONAL: este módulo no conoce a electron-sync.js ni a sus
// tablas, de modo que nada recibido por la LAN puede llegar a las operaciones o a la copia del servidor.
// Cada equipo sube lo suyo y el servidor arbitra.
//
// Cifrado: la baliza va FIRMADA con la llave del equipo, no con HMAC como decía el plan: un HMAC exige un
// secreto común que el roster no trae, y derivarlo de datos que conoce cualquier usuario no autenticaría.
// Las llaves son P-256 porque el TLS de Electron (BoringSSL) no negocia Ed25519 por defecto.

const crypto = require('crypto');
const dgram = require('dgram');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const tls = require('tls');

const PUERTO_BALIZA = 47810;
const PUERTO_TLS = 47811;
const PERIODO_BALIZA_MS = 15_000;
const PERIODO_INTERCAMBIO_MS = 20_000;
const PAR_VIGENTE_MS = 60_000;
const TIEMPO_RED_MS = 8_000;
const MAX_CUERPO_BYTES = 2 * 1024 * 1024;
const MAX_BALIZA_BYTES = 1024;
const MAX_ENTRADAS_POR_ENVIO = 2000;
const MAX_CONEXIONES = 32;

const CAMPOS_CONSUMO = ['v', 'tipo', 'op_uuid', 'publicacion_id', 'detalle_cargo', 'oficina', 'dispositivo', 'seq', 'delta', 'ts'];
const CAMPOS_RESERVA = [...CAMPOS_CONSUMO, 'cupos', 'consumidos', 'expira_ms'];

// ─── Log: entradas firmadas ─────────────────────────────────────────────

function canonico(entrada) {
  const campos = entrada.tipo === 'RESERVA' ? CAMPOS_RESERVA : CAMPOS_CONSUMO;
  return JSON.stringify(campos.map(c => entrada[c]));
}

function huella(entrada) {
  return crypto.createHash('sha256').update(canonico(entrada)).digest('hex');
}

const textoCorto = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const entero = (v) => Number.isSafeInteger(v);

/** Campos exactos: un `confirmado` o un dato personal colado por un par no entra al log. */
function formaValida(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  if (e.v !== 1 || (e.tipo !== 'CONSUMO' && e.tipo !== 'RESERVA')) return false;
  const esperados = e.tipo === 'RESERVA' ? CAMPOS_RESERVA : CAMPOS_CONSUMO;
  const claves = Object.keys(e).filter(k => k !== 'firma');
  if (claves.length !== esperados.length || !esperados.every(c => claves.includes(c))) return false;
  if (!textoCorto(e.op_uuid, 64) || !textoCorto(e.oficina, 120) || !textoCorto(e.dispositivo, 64) || !textoCorto(e.firma, 256)) return false;
  if (!entero(e.publicacion_id) || e.publicacion_id <= 0) return false;
  if (e.detalle_cargo !== '' && !textoCorto(e.detalle_cargo, 300)) return false;
  if (!entero(e.seq) || e.seq <= 0 || !entero(e.ts) || e.ts <= 0) return false;
  if (e.tipo === 'CONSUMO') return entero(e.delta) && e.delta !== 0 && Math.abs(e.delta) <= 1000;
  return e.delta === 0 && entero(e.cupos) && e.cupos >= 0 && entero(e.consumidos) && e.consumidos >= 0 && entero(e.expira_ms);
}

function firmar(entrada, llavePrivada) {
  return crypto.sign('sha256', Buffer.from(canonico(entrada)), llavePrivada).toString('base64');
}

function firmaValida(entrada, clavePublicaB64) {
  try {
    const clave = crypto.createPublicKey({ key: Buffer.from(clavePublicaB64, 'base64'), format: 'der', type: 'spki' });
    return crypto.verify('sha256', Buffer.from(canonico(entrada)), clave, Buffer.from(entrada.firma, 'base64'));
  } catch {
    return false;
  }
}

const claveFlujo = (e) => `${e.dispositivo}|${e.oficina}`;

/**
 * Conjunto de entradas por (equipo, oficina). Es un CRDT de solo crecer: unir dos logs da lo mismo en
 * cualquier orden. Dos entradas distintas con el mismo seq (equipo restaurado de una copia) se guardan
 * las dos: nada se pisa y el conflicto se ve en `calcularEstado`.
 */
function crearLog() {
  const porHuella = new Map();
  const flujos = new Map();

  const agregar = (e) => {
    const h = huella(e);
    if (porHuella.has(h)) return false;
    porHuella.set(h, e);
    const k = claveFlujo(e);
    if (!flujos.has(k)) flujos.set(k, []);
    flujos.get(k).push(h);
    return true;
  };

  /** `seq` es el prefijo contiguo; `h` resume todo el flujo y delata un fork que el seq solo no vería. */
  const resumenFlujo = (k) => {
    const hs = [...(flujos.get(k) || [])].sort();
    const seqs = new Set(hs.map(h => porHuella.get(h).seq));
    let seq = 0;
    while (seqs.has(seq + 1)) seq++;
    return { seq, h: crypto.createHash('sha256').update(hs.join()).digest('hex') };
  };

  return {
    agregar,
    tamano: () => porHuella.size,
    todas: () => [...porHuella.values()],
    tieneOp: (dispositivo, opUuid) => [...porHuella.values()].some(e => e.dispositivo === dispositivo && e.op_uuid === opUuid),
    siguienteSeq(dispositivo, oficina) {
      const hs = flujos.get(`${dispositivo}|${oficina}`) || [];
      return hs.reduce((m, h) => Math.max(m, porHuella.get(h).seq), 0) + 1;
    },
    vector(permitido) {
      const v = {};
      for (const k of flujos.keys()) if (permitido(k)) v[k] = resumenFlujo(k);
      return v;
    },
    /** Lo que al otro le falta según su vector, recortado a lo que puede ver. */
    faltantes(vectorAjeno, permitido) {
      const salida = [];
      for (const k of flujos.keys()) {
        if (!permitido(k)) continue;
        const suyo = vectorAjeno && Object.prototype.hasOwnProperty.call(vectorAjeno, k) ? vectorAjeno[k] : null;
        const mio = resumenFlujo(k);
        if (suyo && suyo.h === mio.h) continue;
        const desde = suyo && Number.isSafeInteger(suyo.seq) ? suyo.seq : 0;
        // Mismo seq y distinto resumen: hay un fork. Se manda el flujo completo.
        const todo = suyo && suyo.seq >= mio.seq;
        for (const h of flujos.get(k)) {
          const e = porHuella.get(h);
          if (todo || e.seq > desde) salida.push(e);
        }
      }
      return salida.sort((a, b) => a.seq - b.seq).slice(0, MAX_ENTRADAS_POR_ENVIO);
    },
  };
}

function ordenEstable(a, b) {
  return (a.ts - b.ts) || (a.seq - b.seq) || (huella(a) < huella(b) ? -1 : 1);
}

/**
 * Estado de los cupos. Función pura del CONJUNTO de entradas: dos equipos con las mismas entradas
 * calculan lo mismo aunque les hayan llegado en otro orden.
 *
 * Replica la regla de ReservasService.consumir: la reserva es de (vacante, equipo, oficina, cargo), y un
 * consumo sin saldo en la suya, o capturado después de que venció, es sobrecupo aunque un vecino
 * tenga cupos libres. Mostrarlo de otro modo prometería algo que el servidor no va a cumplir.
 *
 * No existe el «cupo de la oficina» (D4): la vacante reparte por municipio. Lo que la oficina tiene es
 * la suma de las reservas de sus equipos, y eso es lo que se reporta.
 */
function calcularEstado(entradas) {
  const grupos = new Map();
  const seqVistos = new Map();
  for (const e of entradas) {
    const kReserva = `${e.publicacion_id}\u0000${e.dispositivo}\u0000${e.oficina}\u0000${e.detalle_cargo}`;
    if (!grupos.has(kReserva)) grupos.set(kReserva, []);
    grupos.get(kReserva).push(e);
    const kSeq = `${claveFlujo(e)}|${e.seq}`;
    seqVistos.set(kSeq, (seqVistos.get(kSeq) || 0) + 1);
  }

  const vacantes = new Map();
  const sobrecupos = [];
  for (const lista of grupos.values()) {
    const m = lista[0];
    const kVacante = `${m.publicacion_id}\u0000${m.detalle_cargo}`;
    if (!vacantes.has(kVacante)) {
      vacantes.set(kVacante, {
        publicacion_id: m.publicacion_id, detalle_cargo: m.detalle_cargo, provisional: true,
        cupos_reservados: 0, consumidos: 0, disponibles: 0, sobrecupo_pendiente: 0, equipos: [],
      });
    }
    const v = vacantes.get(kVacante);
    const eq = { dispositivo: m.dispositivo, oficina: m.oficina, cupos: 0, consumidos: 0, saldo: 0, sobrecupo_pendiente: 0, expira_ms: null };
    const opsVistas = new Set();
    for (const e of [...lista].sort(ordenEstable)) {
      const fork = seqVistos.get(`${claveFlujo(e)}|${e.seq}`) > 1;
      if (e.tipo === 'RESERVA') {
        eq.cupos = e.cupos;
        eq.consumidos = e.consumidos;
        eq.saldo = Math.max(0, e.cupos - e.consumidos);
        eq.expira_ms = e.expira_ms;
      }
      let motivo = fork ? 'SEQ_DUPLICADA' : null;
      if (e.tipo === 'CONSUMO') {
        const repetida = opsVistas.has(e.op_uuid);
        opsVistas.add(e.op_uuid);
        if (repetida) {
          motivo = 'OP_DUPLICADA'; // Misma persona contada una vez: se avisa, no se suma.
        } else if (e.delta < 0) {
          eq.consumidos += e.delta;
          eq.saldo -= e.delta;
        } else {
          eq.consumidos += e.delta;
          if (eq.expira_ms === null) motivo = motivo || 'SIN_RESERVA';
          else if (e.ts >= eq.expira_ms) motivo = motivo || 'RESERVA_VENCIDA';
          else if (eq.saldo < e.delta) motivo = motivo || 'SIN_SALDO';
          if (!motivo || motivo === 'SEQ_DUPLICADA') eq.saldo = Math.max(0, eq.saldo - e.delta);
        }
      }
      if (motivo) {
        eq.sobrecupo_pendiente++;
        sobrecupos.push({
          estado: 'SOBRECUPO_PENDIENTE', motivo, op_uuid: e.op_uuid, publicacion_id: e.publicacion_id,
          detalle_cargo: e.detalle_cargo, oficina: e.oficina, dispositivo: e.dispositivo, seq: e.seq, ts: e.ts,
        });
      }
    }
    v.cupos_reservados += eq.cupos;
    v.consumidos += eq.consumidos;
    v.disponibles += eq.saldo;
    v.sobrecupo_pendiente += eq.sobrecupo_pendiente;
    v.equipos.push(eq);
  }
  const porTexto = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const lista = [...vacantes.values()].sort((a, b) => (a.publicacion_id - b.publicacion_id) || porTexto(a.detalle_cargo, b.detalle_cargo));
  for (const v of lista) v.equipos.sort((a, b) => porTexto(`${a.dispositivo}|${a.oficina}`, `${b.dispositivo}|${b.oficina}`));
  sobrecupos.sort((a, b) => (a.ts - b.ts) || porTexto(a.op_uuid, b.op_uuid) || (a.seq - b.seq));
  return { vacantes: lista, sobrecupos };
}

// ─── Roster firmado ─────────────────────────────────────────────────────

/** Devuelve el roster o lanza con un `codigo`. Se verifica la firma sobre los bytes, luego se decodifica. */
function abrirRoster(firmado, claveServidorB64, ahoraMs = Date.now()) {
  const falla = (codigo) => Object.assign(new Error(codigo), { codigo });
  if (!firmado || firmado.alg !== 'Ed25519' || !firmado.contenido_b64 || !firmado.firma_b64) throw falla('ROSTER_INVALIDO');
  const bytes = Buffer.from(firmado.contenido_b64, 'base64');
  let bueno = false;
  try {
    const clave = crypto.createPublicKey({ key: Buffer.from(claveServidorB64, 'base64'), format: 'der', type: 'spki' });
    bueno = crypto.verify(null, bytes, clave, Buffer.from(firmado.firma_b64, 'base64'));
  } catch { /* clave ilegible: firma no válida */ }
  if (!bueno) throw falla('ROSTER_FIRMA_INVALIDA');
  const r = JSON.parse(bytes.toString('utf8'));
  if (!(Date.parse(r.expira_en) > ahoraMs)) throw falla('ROSTER_VENCIDO');
  return r;
}

// ─── Certificado autofirmado (Node no trae generador) ───────────────────

function der(tag, ...partes) {
  const cuerpo = Buffer.concat(partes);
  let largo;
  if (cuerpo.length < 0x80) largo = Buffer.from([cuerpo.length]);
  else {
    // DER exige la longitud en el mínimo de bytes: BoringSSL rechaza un `82 00 c5`, OpenSSL lo deja pasar.
    let hex = cuerpo.length.toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    const b = Buffer.from(hex, 'hex');
    largo = Buffer.concat([Buffer.from([0x80 | b.length]), b]);
  }
  return Buffer.concat([Buffer.from([tag]), largo, cuerpo]);
}

/** X.509 v3 ECDSA-SHA256. El nombre es decorativo: la identidad es la llave pública, contra el roster. */
function certificadoAutofirmado(llavePrivada, llavePublica) {
  const oidEcdsaSha256 = der(0x30, Buffer.from('06082a8648ce3d040302', 'hex'));
  const nombre = der(0x30, der(0x31, der(0x30, Buffer.from('0603550403', 'hex'), der(0x0c, Buffer.from('tuapo-lan')))));
  // RFC 5280: UTCTime hasta 2049, GeneralizedTime desde 2050.
  const fecha = (a) => (a < 2050
    ? der(0x17, Buffer.from(`${String(a % 100).padStart(2, '0')}0101000000Z`))
    : der(0x18, Buffer.from(`${a}0101000000Z`)));
  const anio = new Date().getUTCFullYear();
  const tbs = der(0x30,
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.concat([Buffer.from([0x01]), crypto.randomBytes(8)])),
    oidEcdsaSha256,
    nombre,
    der(0x30, fecha(anio - 1), fecha(anio + 30)),
    nombre,
    llavePublica.export({ type: 'spki', format: 'der' }),
  );
  const firma = crypto.sign('sha256', tbs, llavePrivada);
  const cert = der(0x30, tbs, oidEcdsaSha256, der(0x03, Buffer.from([0]), firma));
  return `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
}

// ─── Persistencia ───────────────────────────────────────────────────────

function escribirAtomico(ruta, datos) {
  const tmp = `${ruta}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeSync(fd, datos);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, ruta);
}

/** La llave privada queda envuelta por safeStorage (DPAPI). Sin cifrado del sistema no hay LAN. */
function cargarIdentidad(dir, safeStorage) {
  if (!safeStorage.isEncryptionAvailable()) throw Object.assign(new Error('SIN_CIFRADO'), { codigo: 'SIN_CIFRADO' });
  const ruta = path.join(dir, 'identidad.bin');
  let privada;
  if (fs.existsSync(ruta)) {
    privada = crypto.createPrivateKey(safeStorage.decryptString(fs.readFileSync(ruta)));
  } else {
    privada = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
    escribirAtomico(ruta, safeStorage.encryptString(privada.export({ type: 'pkcs8', format: 'pem' })));
  }
  const publica = crypto.createPublicKey(privada);
  return {
    privada,
    publica,
    claveB64: publica.export({ type: 'spki', format: 'der' }).toString('base64'),
    pem: privada.export({ type: 'pkcs8', format: 'pem' }),
    cert: certificadoAutofirmado(privada, publica),
  };
}

/** Log en disco, una entrada por línea con fsync. Sin PII por contrato; va firmado, no cifrado. */
function crearDiario(ruta) {
  const cargar = () => {
    if (!fs.existsSync(ruta)) return [];
    const salida = [];
    for (const linea of fs.readFileSync(ruta, 'utf8').split('\n')) {
      if (!linea) continue;
      // Una línea cortada por un apagón no invalida las demás; lo perdido vuelve por antientropía.
      try { salida.push(JSON.parse(linea)); } catch { /* línea incompleta */ }
    }
    return salida;
  };
  return {
    cargar,
    anexar(entradas) {
      if (!entradas.length) return;
      const fd = fs.openSync(ruta, 'a', 0o600);
      try {
        // El \n inicial aísla una línea cortada anterior.
        fs.writeSync(fd, `\n${entradas.map(e => JSON.stringify(e)).join('\n')}\n`);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    },
  };
}

// ─── Red ────────────────────────────────────────────────────────────────

function ipANumero(ip) {
  return ip.split('.').reduce((n, o) => (n * 256 + Number(o)) >>> 0, 0) >>> 0;
}

function redesLocales(interfaces = os.networkInterfaces()) {
  const salida = [];
  for (const lista of Object.values(interfaces)) {
    for (const i of lista || []) {
      if (i.family !== 'IPv4' || i.internal) continue;
      const mask = ipANumero(i.netmask);
      const dir = ipANumero(i.address);
      const bcast = ((dir | ~mask) >>> 0);
      salida.push({ address: i.address, mask, red: (dir & mask) >>> 0, broadcast: [24, 16, 8, 0].map(s => (bcast >>> s) & 255).join('.') });
    }
  }
  return salida;
}

const mismaSubred = (ip, redes) => redes.some(r => ((ipANumero(ip) & r.mask) >>> 0) === r.red);

function firmarBaliza(campos, llavePrivada) {
  return crypto.sign('sha256', Buffer.from(JSON.stringify([campos.v, campos.d, campos.p, campos.t])), llavePrivada).toString('base64');
}

function balizaValida(b, clavePublicaB64) {
  try {
    const clave = crypto.createPublicKey({ key: Buffer.from(clavePublicaB64, 'base64'), format: 'der', type: 'spki' });
    return crypto.verify('sha256', Buffer.from(JSON.stringify([b.v, b.d, b.p, b.t])), clave, Buffer.from(b.f, 'base64'));
  } catch {
    return false;
  }
}

/** La llave del otro extremo, ya demostrada por el handshake. */
function clavePar(socket) {
  try {
    const x = socket.getPeerX509Certificate();
    return x ? x.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') : null;
  } catch {
    return null;
  }
}

function leerCuerpo(req) {
  return new Promise((ok, mal) => {
    const trozos = [];
    let total = 0;
    req.on('data', (t) => {
      total += t.length;
      if (total > MAX_CUERPO_BYTES) { mal(new Error('CUERPO_GRANDE')); req.destroy(); return; }
      trozos.push(t);
    });
    req.on('end', () => {
      try { ok(JSON.parse(Buffer.concat(trozos).toString('utf8'))); } catch (e) { mal(e); }
    });
    req.on('error', mal);
  });
}

// ─── Nodo ───────────────────────────────────────────────────────────────

/**
 * Un equipo en la LAN. Sin roster válido, sin oficina habilitada o sin figurar en el roster no abre
 * ningún puerto: sigue con sus cupos reservados.
 */
function crearNodo({ dir, safeStorage, logger, avisar = () => {}, puertoTls = PUERTO_TLS, puertoBaliza = PUERTO_BALIZA, ahora = Date.now }) {
  fs.mkdirSync(dir, { recursive: true });
  const rutaConfig = path.join(dir, 'config.json');
  const rutaClaveServidor = path.join(dir, 'clave-roster.b64');
  const rutaConfirmados = path.join(dir, 'confirmados.json');
  const diario = crearDiario(path.join(dir, 'log.jsonl'));
  const log = crearLog();

  let identidad = null;
  let roster = null;
  let dispositivoId = null;
  let oficinasHabilitadas = [];
  let motivoInactivo = 'SIN_CONFIGURAR';
  let servidor = null;
  let udp = null;
  let relojes = [];
  let invalidas = 0;
  let rechazadasPorRoster = 0;
  const pares = new Map();
  const enCurso = new Set();
  // Solo la escribe el renderer de este equipo con el acuse de SU servidor; la red no llega aquí.
  let confirmados = {};
  if (fs.existsSync(rutaConfirmados)) {
    try { confirmados = JSON.parse(fs.readFileSync(rutaConfirmados, 'utf8')); } catch { confirmados = {}; }
  }

  for (const e of diario.cargar()) if (formaValida(e)) log.agregar(e);

  const equipo = (id) => roster && roster.equipos.find(x => x.dispositivo_id === id);
  const yo = () => equipo(dispositivoId);
  const oficinasDe = (eq) => (eq.oficinas || []).filter(o => oficinasHabilitadas.includes(o));
  const comunes = (eq) => {
    const mias = yo() ? oficinasDe(yo()) : [];
    return oficinasDe(eq).filter(o => mias.includes(o));
  };
  const equipoPorClave = (clave) => roster && roster.equipos.find(x => x.clave_publica === clave && x.dispositivo_id !== dispositivoId);
  const visiblePara = (eq) => {
    const oficinas = comunes(eq);
    return (k) => {
      const corte = k.indexOf('|');
      return oficinas.includes(k.slice(corte + 1)) && !!equipo(k.slice(0, corte));
    };
  };
  const activo = () => servidor !== null;

  /** Valida contra el roster VIGENTE y guarda. Lo inválido se cuenta: se ve en `estado`, no se calla. */
  const recibir = (entradas, origen) => {
    if (!Array.isArray(entradas)) return 0;
    const nuevas = [];
    const permitidas = visiblePara(origen);
    for (const e of entradas.slice(0, MAX_ENTRADAS_POR_ENVIO)) {
      if (!formaValida(e)) { invalidas++; continue; }
      const emisor = equipo(e.dispositivo);
      if (!emisor || !(emisor.oficinas || []).includes(e.oficina) || !permitidas(claveFlujo(e))) { rechazadasPorRoster++; continue; }
      if (!firmaValida(e, emisor.clave_publica)) { invalidas++; continue; }
      if (log.agregar(e)) nuevas.push(e);
    }
    if (nuevas.length) {
      diario.anexar(nuevas);
      avisar();
    }
    return nuevas.length;
  };

  const atender = async (req, res) => {
    // Refuerzo: 'secureConnection' ya cortó a quien no está. Sin par no se responde ni un byte.
    const par = equipoPorClave(clavePar(req.socket));
    if (!par || !comunes(par).length) { req.socket.destroy(); return; }
    const responder = (cod, cuerpo) => {
      res.writeHead(cod, { 'content-type': 'application/json' });
      res.end(JSON.stringify(cuerpo));
    };
    try {
      if (req.method !== 'POST') return responder(405, {});
      const cuerpo = await leerCuerpo(req);
      if (req.url === '/v1/antientropia') {
        const vis = visiblePara(par);
        return responder(200, { vector: log.vector(vis), entradas: log.faltantes(cuerpo.vector, vis) });
      }
      if (req.url === '/v1/entradas') return responder(200, { nuevas: recibir(cuerpo.entradas, par) });
      return responder(404, {});
    } catch {
      if (!res.writableEnded) responder(400, {});
    }
  };

  /** Conecta y SOLO usa el socket si la llave del otro es la que el roster dice. */
  const conectar = (par, ip, puerto) => new Promise((ok, mal) => {
    const s = tls.connect({
      host: ip, port: puerto, key: identidad.pem, cert: identidad.cert, minVersion: 'TLSv1.3',
      // La cadena no significa nada aquí: el pinning de abajo es la verificación.
      rejectUnauthorized: false, ALPNProtocols: ['http/1.1'],
    });
    s.setTimeout(TIEMPO_RED_MS, () => s.destroy(new Error('TIEMPO')));
    s.once('error', mal);
    s.once('secureConnect', () => {
      if (clavePar(s) !== par.clave_publica) {
        s.destroy();
        mal(new Error('PIN_INVALIDO'));
        return;
      }
      ok(s);
    });
  });

  const post = (socket, ruta, cuerpo) => new Promise((ok, mal) => {
    const datos = Buffer.from(JSON.stringify(cuerpo));
    // Sobre el socket ya verificado: si Node abriera el suyo, los bytes saldrían antes del pinning.
    const req = http.request({
      createConnection: () => socket, method: 'POST', path: ruta,
      headers: { 'content-type': 'application/json', 'content-length': datos.length, connection: 'close' },
    }, (res) => {
      leerCuerpo(res).then(ok, mal);
    });
    req.on('error', mal);
    req.end(datos);
  });

  const intercambiar = async (id) => {
    const p = pares.get(id);
    const par = equipo(id);
    if (!p || !par || enCurso.has(id) || !activo()) return;
    enCurso.add(id);
    try {
      const vis = visiblePara(par);
      const r = await post(await conectar(par, p.ip, p.puerto), '/v1/antientropia', { vector: log.vector(vis) });
      recibir(r.entradas, par);
      const lote = log.faltantes(r.vector, vis);
      if (lote.length) await post(await conectar(par, p.ip, p.puerto), '/v1/entradas', { entradas: lote });
      p.ultimo_ok_ms = ahora();
      p.error = null;
    } catch (e) {
      p.error = e.message;
    } finally {
      enCurso.delete(id);
    }
  };
  const intercambiarTodos = () => Promise.all([...pares.keys()].map(intercambiar));

  const enviarBaliza = () => {
    if (!udp) return;
    const campos = { v: 1, d: dispositivoId, p: servidor.address().port, t: ahora() };
    const b = Buffer.from(JSON.stringify({ ...campos, f: firmarBaliza(campos, identidad.privada) }));
    for (const red of redesLocales()) udp.send(b, puertoBaliza, red.broadcast, () => { /* red caída: siguiente ciclo */ });
  };

  const alRecibirBaliza = (msg, info) => {
    if (msg.length > MAX_BALIZA_BYTES || !mismaSubred(info.address, redesLocales())) return;
    let b;
    try { b = JSON.parse(msg.toString('utf8')); } catch { return; }
    if (!b || b.v !== 1 || b.d === dispositivoId || typeof b.d !== 'string' || typeof b.f !== 'string' || !entero(b.t)) return;
    if (!entero(b.p) || b.p < 1 || b.p > 65535) return;
    const par = equipo(b.d);
    if (!par || !comunes(par).length || !balizaValida(b, par.clave_publica)) return;
    const previo = pares.get(b.d);
    // Una baliza repetida no rejuvenece al par, y así un eco grabado no lo mantiene vivo.
    if (previo && b.t <= previo.t) return;
    pares.set(b.d, { ...(previo || {}), ip: info.address, puerto: b.p, visto_ms: ahora(), t: b.t });
    if (!previo) { avisar(); void intercambiar(b.d); }
  };

  const detener = async () => {
    relojes.forEach(clearInterval);
    relojes = [];
    pares.clear();
    if (udp) { try { udp.close(); } catch { /* ya cerrado */ } udp = null; }
    if (servidor) {
      const s = servidor;
      servidor = null;
      await new Promise(ok => s.close(() => ok()));
    }
  };

  const arrancar = async () => {
    await detener();
    const srv = https.createServer({
      key: identidad.pem, cert: identidad.cert, requestCert: true, rejectUnauthorized: false,
      minVersion: 'TLSv1.3', ALPNProtocols: ['http/1.1'],
    }, atender);
    srv.maxConnections = MAX_CONEXIONES;
    srv.requestTimeout = TIEMPO_RED_MS * 2;
    srv.headersTimeout = TIEMPO_RED_MS;
    srv.on('secureConnection', (s) => {
      const par = equipoPorClave(clavePar(s));
      if (!par || !comunes(par).length) s.destroy();
    });
    srv.on('tlsClientError', () => { /* quien no completa el handshake no recibe nada */ });
    await new Promise((ok, mal) => {
      srv.once('error', mal);
      srv.listen(puertoTls, '0.0.0.0', () => { srv.removeListener('error', mal); ok(); });
    });
    srv.on('error', e => logger.error(`electron-lan: ${e.message}`));
    servidor = srv;

    udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('error', e => logger.error(`electron-lan udp: ${e.message}`));
    udp.on('message', alRecibirBaliza);
    await new Promise(ok => udp.bind(puertoBaliza, '0.0.0.0', () => { udp.setBroadcast(true); ok(); }));

    enviarBaliza();
    relojes.push(setInterval(enviarBaliza, PERIODO_BALIZA_MS));
    relojes.push(setInterval(() => {
      if (!(Date.parse(roster.expira_en) > ahora())) { void inactivar('ROSTER_VENCIDO'); return; }
      for (const [id, p] of pares) if (ahora() - p.visto_ms > PAR_VIGENTE_MS) pares.delete(id);
      void intercambiarTodos();
    }, PERIODO_INTERCAMBIO_MS));
  };

  const inactivar = async (codigo) => {
    await detener();
    motivoInactivo = codigo;
    avisar();
  };

  /** Pone en marcha, o detiene, según el roster guardado. No lanza: el motivo queda en `estado`. */
  const aplicar = async () => {
    const guardada = fs.existsSync(rutaConfig) ? JSON.parse(fs.readFileSync(rutaConfig, 'utf8')) : null;
    if (!guardada) return inactivar('SIN_CONFIGURAR');
    try {
      roster = abrirRoster(guardada.roster, fs.readFileSync(rutaClaveServidor, 'utf8').trim(), ahora());
    } catch (e) {
      roster = null;
      return inactivar(e.codigo || 'ROSTER_INVALIDO');
    }
    dispositivoId = guardada.dispositivo_id;
    oficinasHabilitadas = guardada.oficinas_habilitadas || [];
    const propio = yo();
    if (!propio || propio.clave_publica !== identidad.claveB64) return inactivar('EQUIPO_FUERA_DEL_ROSTER');
    if (!oficinasDe(propio).length) return inactivar('OFICINA_NO_HABILITADA');
    try {
      await arrancar();
      motivoInactivo = null;
      avisar();
    } catch (e) {
      logger.error(`electron-lan: ${e.message}`);
      await inactivar('PUERTO_NO_DISPONIBLE');
    }
  };

  const anotar = async (entrada) => {
    const e = { ...entrada, v: 1, dispositivo: dispositivoId, seq: log.siguienteSeq(dispositivoId, entrada.oficina) };
    e.firma = firmar(e, identidad.privada);
    if (!formaValida(e)) throw new Error('Entrada de LAN inválida');
    log.agregar(e);
    diario.anexar([e]);
    avisar();
    void intercambiarTodos();
    return e;
  };

  const exigirOficina = (oficina) => {
    const propio = yo();
    if (!propio || !oficinasDe(propio).includes(oficina)) throw new Error(`Oficina fuera de la LAN de este equipo: ${oficina}`);
  };

  const metodos = {
    /** Para registrarla en `POST /sync/dispositivos`. */
    async claveEquipo() { return identidad.claveB64; },

    /**
     * El primer roster fija la clave del servidor (TOFU). Después ya no se acepta otra: un renderer
     * comprometido no puede hacer entrar a sus propios equipos. Rotarla exige borrar `clave-roster.b64`.
     */
    async configurar({ dispositivo_id, clave_roster_b64, roster: firmado, oficinas_habilitadas }) {
      if (!dispositivo_id || !clave_roster_b64) throw new Error('Faltan datos de configuración');
      const fijada = fs.existsSync(rutaClaveServidor) ? fs.readFileSync(rutaClaveServidor, 'utf8').trim() : null;
      if (fijada && fijada !== clave_roster_b64) throw Object.assign(new Error('CLAVE_ROSTER_CAMBIADA'), { codigo: 'CLAVE_ROSTER_CAMBIADA' });
      const nuevo = abrirRoster(firmado, clave_roster_b64, ahora());
      const previa = fs.existsSync(rutaConfig) ? JSON.parse(fs.readFileSync(rutaConfig, 'utf8')) : null;
      if (previa && previa.roster) {
        // Un roster viejo y aún vigente podría revivir a un equipo revocado.
        const emitido = JSON.parse(Buffer.from(previa.roster.contenido_b64, 'base64').toString('utf8')).emitido_en;
        if (Date.parse(nuevo.emitido_en) < Date.parse(emitido)) throw Object.assign(new Error('ROSTER_ANTIGUO'), { codigo: 'ROSTER_ANTIGUO' });
      }
      if (!fijada) escribirAtomico(rutaClaveServidor, Buffer.from(clave_roster_b64));
      escribirAtomico(rutaConfig, Buffer.from(JSON.stringify({ dispositivo_id, roster: firmado, oficinas_habilitadas: oficinas_habilitadas || [] })));
      await aplicar();
      return metodos.estado();
    },

    async estado() {
      // Lo de un equipo que salió del roster sigue en disco, pero ya no cuenta ni se reenvía.
      const mias = yo() ? oficinasDe(yo()) : [];
      const vivas = log.todas().filter(e => equipo(e.dispositivo) && mias.includes(e.oficina));
      const { vacantes, sobrecupos } = calcularEstado(vivas);
      return {
        activo: activo(),
        motivo_inactivo: motivoInactivo,
        provisional: true,
        dispositivo_id: dispositivoId,
        oficinas: yo() ? oficinasDe(yo()) : [],
        roster_expira_en: roster ? roster.expira_en : null,
        pares: [...pares.entries()].map(([id, p]) => ({
          dispositivo_id: id, ip: p.ip, visto_ms: p.visto_ms, ultimo_ok_ms: p.ultimo_ok_ms || null, error: p.error || null,
        })),
        vacantes,
        sobrecupos: sobrecupos.map(s => ({
          ...s,
          servidor: s.dispositivo === dispositivoId && Object.prototype.hasOwnProperty.call(confirmados, s.op_uuid) ? confirmados[s.op_uuid] : null,
        })),
        entradas: vivas.length,
        invalidas,
        rechazadas_por_roster: rechazadasPorRoster,
      };
    },

    /** Idempotente por `op_uuid`, para poder derivarlo de la cola en cada refresco. */
    async registrarConsumo({ op_uuid, publicacion_id, detalle_cargo, oficina, delta = 1, ts }) {
      exigirOficina(oficina);
      if (log.tieneOp(dispositivoId, op_uuid)) return false;
      await anotar({ tipo: 'CONSUMO', op_uuid, publicacion_id, detalle_cargo: detalle_cargo || '', oficina, delta, ts: ts || ahora() });
      return true;
    },

    /** Copia de lo que concedió el servidor: es de donde sale el saldo que ven los vecinos. */
    async registrarReserva({ publicacion_id, detalle_cargo, oficina, cupos, consumidos, expira_ms }) {
      exigirOficina(oficina);
      await anotar({
        tipo: 'RESERVA', op_uuid: crypto.randomUUID(), publicacion_id, detalle_cargo: detalle_cargo || '', oficina,
        delta: 0, cupos, consumidos, expira_ms, ts: ahora(),
      });
      return true;
    },

    /** Acuse del servidor a una operación de ESTE equipo. Es lo único que dice «confirmado». */
    async confirmarServidor(opUuid, resultado) {
      confirmados[opUuid] = { sobrecupo: !!(resultado && resultado.sobrecupo) };
      escribirAtomico(rutaConfirmados, Buffer.from(JSON.stringify(confirmados)));
      avisar();
    },

    intercambiarAhora() { return intercambiarTodos().then(() => undefined); },
  };

  return {
    async iniciar() {
      identidad = cargarIdentidad(dir, safeStorage);
      await aplicar();
    },
    detener,
    llamar(metodo, args) {
      if (!Object.prototype.hasOwnProperty.call(metodos, metodo)) return Promise.reject(new Error(`Método de LAN desconocido: ${metodo}`));
      if (!identidad) return Promise.reject(new Error('La LAN aún no está lista'));
      return metodos[metodo](...args);
    },
  };
}

// Se registra el handler de inmediato; si la identidad falla, la app sigue con sus cupos reservados.
function registrarLan({ app, ipcMain, logger, assertSender, puertoTls, puertoBaliza }) {
  const { safeStorage } = require('electron');
  const { BrowserWindow } = require('electron');
  let temporizador = null;
  const avisar = () => {
    if (temporizador) return;
    temporizador = setTimeout(() => {
      temporizador = null;
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('lan:cambio');
      }
    }, 250);
  };
  const nodo = crearNodo({ dir: path.join(app.getPath('userData'), 'tuapo-lan'), safeStorage, logger, avisar, puertoTls, puertoBaliza });
  const listo = nodo.iniciar();
  listo.catch(e => { try { logger.error(`electron-lan: ${e.message}`); } catch { /* noop */ } });

  ipcMain.handle('lan:llamar', async (event, metodo, ...args) => {
    assertSender(event);
    await listo;
    return nodo.llamar(metodo, args);
  });
  app.on('will-quit', () => { void nodo.detener(); });
  return nodo;
}

module.exports = {
  registrarLan, crearNodo, crearLog, calcularEstado, abrirRoster, firmar, firmaValida, formaValida, huella,
  certificadoAutofirmado, PUERTO_BALIZA, PUERTO_TLS,
};
