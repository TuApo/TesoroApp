'use strict';
/**
 * Baliza UDP (§5): cada pocos segundos el nodo dice «estoy aquí» en la LAN, firmado con el secreto de
 * oficina para que un equipo cualquiera de la red no pueda hacerse pasar por el servidor.
 * El cliente (escucharBaliza) lo usa Electron para encontrar el nodo sin conocer su IP.
 */
const dgram = require('node:dgram');
const os = require('node:os');
const { hmac, canonico } = require('./util');

const PUERTO_BALIZA = 8788;
const EDAD_MAX_MS = 60000;

function firmarBaliza(datos, secreto) {
  return { ...datos, firma: hmac(secreto, canonico(datos)) };
}

/** Devuelve los datos si la firma es buena y el mensaje es reciente; si no, null. */
function verificarBaliza(buffer, secreto, ahora = Date.now()) {
  let m;
  try { m = JSON.parse(buffer.toString('utf8')); } catch { return null; }
  if (!m || m.t !== 'tuapo-nodo' || typeof m.firma !== 'string') return null;
  const { firma, ...datos } = m;
  const esperada = hmac(secreto, canonico(datos));
  if (firma.length !== esperada.length) return null;
  if (!require('node:crypto').timingSafeEqual(Buffer.from(firma), Buffer.from(esperada))) return null;
  if (Math.abs(ahora - Number(m.ts)) > EDAD_MAX_MS) return null;
  return datos;
}

/** Direcciones de difusión de cada red privada del equipo. */
function difusiones() {
  const salida = new Set(['255.255.255.255']);
  for (const lista of Object.values(os.networkInterfaces())) {
    for (const r of lista || []) {
      if (r.family !== 'IPv4' || r.internal || !r.netmask) continue;
      const ip = r.address.split('.').map(Number);
      const mas = r.netmask.split('.').map(Number);
      salida.add(ip.map((b, i) => (b & mas[i]) | (~mas[i] & 255)).join('.'));
    }
  }
  return [...salida];
}

function iniciarBaliza({ datos, secreto, puerto = PUERTO_BALIZA, cadaMs = 5000, destinos = difusiones, log = () => {} }) {
  const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let timer = null;
  const emitir = () => {
    const msg = Buffer.from(JSON.stringify(firmarBaliza({ t: 'tuapo-nodo', v: 1, ts: Date.now(), ...datos() }, secreto())));
    for (const d of destinos()) s.send(msg, puerto, d, (e) => { if (e) log('baliza', e.message); });
  };
  s.on('error', (e) => log('baliza', e.message));
  s.bind(0, () => {
    s.setBroadcast(true);
    emitir();
    timer = setInterval(emitir, cadaMs);
    timer.unref?.();
  });
  s.unref?.();
  return { cerrar: () => { clearInterval(timer); try { s.close(); } catch { /* ya cerrado */ } } };
}

/** Para el .exe: llama alEncontrar({ip, puerto, modo, nodo_id, oficina_id}) con cada baliza válida. */
function escucharBaliza({ secreto, puerto = PUERTO_BALIZA, alEncontrar }) {
  const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  s.on('message', (buf, info) => {
    const d = verificarBaliza(buf, secreto);
    if (d) alEncontrar({ ...d, ip: d.ip || info.address });
  });
  s.on('error', () => {});
  s.bind(puerto);
  return { cerrar: () => { try { s.close(); } catch { /* ya cerrado */ } } };
}

module.exports = { PUERTO_BALIZA, firmarBaliza, verificarBaliza, iniciarBaliza, escucharBaliza };
