'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/** Error con estado HTTP; `codigo` viaja en el JSON cuando el front debe distinguirlo. */
class ErrorHttp extends Error {
  constructor(status, mensaje, codigo) {
    super(mensaje);
    this.status = status;
    this.codigo = codigo;
  }
}

const TZ = process.env.NODO_TZ || 'America/Bogota';
const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function partes(d) {
  const o = {};
  for (const p of fmt.formatToParts(d)) o[p.type] = p.value;
  return o;
}

/** LocalDateTime como lo serializa ms-turnos: hora de oficina, sin zona. */
function ahoraLocal(d = new Date()) {
  const p = partes(d);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

function hoy(d = new Date()) {
  return ahoraLocal(d).slice(0, 10);
}

/** Instante con desfase (capturado_en): evita depender de la zona del servidor al subir. */
function ahoraConZona(d = new Date()) {
  const local = ahoraLocal(d);
  const min = Math.round((Date.parse(`${local}Z`) - Math.floor(d.getTime() / 1000) * 1000) / 60000);
  const a = Math.abs(min);
  return `${local}${min < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

function segundosEntre(desde, hasta) {
  return Math.trunc((Date.parse(`${hasta}Z`) - Date.parse(`${desde}Z`)) / 1000);
}

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (llave, texto) => crypto.createHmac('sha256', llave).update(texto).digest('hex');

/** JSON canónico: claves ordenadas, sin espacios. Es lo que define hash_payload (PLAN-OFFLINE §3). */
function canonico(v) {
  if (Array.isArray(v)) return `[${v.map((x) => canonico(x === undefined ? null : x)).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v === undefined ? null : v);
}

const limpiar = (s) => {
  if (s == null) return null;
  const t = String(s).trim();
  return t === '' ? null : t;
};

/** Igual a TurnoService.normalizar: lo que no está en la lista toma el valor por defecto. */
function normalizar(valor, porDefecto, permitidos) {
  const v = limpiar(valor);
  if (v == null) return porDefecto;
  const m = v.toUpperCase();
  return permitidos.includes(m) ? m : porDefecto;
}

// ── Red privada (§10) ─────────────────────────────────────────────────────

function ipv4Privada(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return p[0] === 10 || p[0] === 127 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
    || (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254);
}

/** ¿La IP es de la LAN? IPv6 solo loopback, enlace-local y ULA. Lo no reconocible es no privado. */
function ipPrivada(ipCruda) {
  if (!ipCruda) return false;
  const ip = String(ipCruda).split('%')[0].toLowerCase();
  if (ip.startsWith('::ffff:')) return ipv4Privada(ip.slice(7));
  if (ip.includes(':')) return ip === '::1' || /^fe[89ab]/.test(ip) || /^f[cd]/.test(ip);
  return ipv4Privada(ip);
}

function ipLan() {
  const redes = require('node:os').networkInterfaces();
  for (const lista of Object.values(redes)) {
    for (const r of lista || []) {
      if (r.family === 'IPv4' && !r.internal && ipPrivada(r.address)) return r.address;
    }
  }
  return null;
}

// ── Secretos en reposo (I7) ───────────────────────────────────────────────

/** DPAPI de la máquina: la tarea programada corre sin sesión, así que safeStorage no sirve ahí. */
function dpapi(texto, proteger) {
  const accion = proteger ? 'Protect' : 'Unprotect';
  const script = `Add-Type -AssemblyName System.Security;[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${accion}([Convert]::FromBase64String([Console]::In.ReadToEnd()),$null,'LocalMachine'))`;
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { input: texto, encoding: 'utf8', windowsHide: true, timeout: 20000 }).trim();
}

/**
 * Llave de 32 bytes guardada en disco. En Windows va envuelta con DPAPI; en otro sistema queda
 * en un archivo 0600 (solo pruebas). Electron puede pasar su propio `envolver` con safeStorage.
 */
function cargarLlave(archivo, envolver) {
  const prot = envolver || (process.platform === 'win32'
    ? { proteger: (b64) => dpapi(b64, true), abrir: (b64) => dpapi(b64, false) } : null);
  if (fs.existsSync(archivo)) {
    const txt = fs.readFileSync(archivo, 'utf8').trim();
    return Buffer.from(prot ? prot.abrir(txt) : txt, 'base64');
  }
  const llave = crypto.randomBytes(32);
  const b64 = llave.toString('base64');
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  fs.writeFileSync(archivo, prot ? prot.proteger(b64) : b64, { mode: 0o600 });
  return llave;
}

function crearCifrador(llave) {
  return {
    cifrar(texto) {
      if (texto == null) return null;
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', llave, iv);
      const datos = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
      return `${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${datos.toString('base64')}`;
    },
    descifrar(sobre) {
      if (sobre == null) return null;
      const [iv, tag, datos] = String(sobre).split('.');
      const d = crypto.createDecipheriv('aes-256-gcm', llave, Buffer.from(iv, 'base64'));
      d.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(datos, 'base64')), d.final()]).toString('utf8');
    },
  };
}

module.exports = {
  ErrorHttp, ahoraLocal, hoy, ahoraConZona, segundosEntre, sha256, hmac, canonico, limpiar, normalizar,
  ipPrivada, ipLan, cargarLlave, crearCifrador,
};
