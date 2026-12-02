// Genera la campana (dos tonos, como la campanilla de pantalla-sala) y un wav silencioso de prueba de audio.
// Uso: node generar-wav.js <carpeta>. PCM de 8 bits y 11 kHz: lo soporta hasta el televisor más viejo.
'use strict';
const fs = require('fs'), path = require('path');
const dir = process.argv[2] || path.join(__dirname, '..');
const TASA = 11025;
function wav(muestras) {
  const b = Buffer.alloc(44 + muestras.length);
  b.write('RIFF', 0); b.writeUInt32LE(36 + muestras.length, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(TASA, 24); b.writeUInt32LE(TASA, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
  b.write('data', 36); b.writeUInt32LE(muestras.length, 40);
  for (let i = 0; i < muestras.length; i++) b[44 + i] = muestras[i];
  return b;
}
const n = Math.floor(TASA * 0.9), m = new Array(n);
for (let i = 0; i < n; i++) {
  const t = i / TASA;
  const tono = (f, ini) => (t < ini ? 0 : Math.sin(2 * Math.PI * f * (t - ini)) * Math.exp(-(t - ini) * 6));
  m[i] = Math.max(0, Math.min(255, Math.round(128 + 110 * (0.5 * tono(880, 0) + 0.5 * tono(1175, 0.22)))));
}
fs.writeFileSync(path.join(dir, 'campana.wav'), wav(m));
fs.writeFileSync(path.join(dir, 'silencio.wav'), wav(new Array(Math.floor(TASA * 0.06)).fill(128)));
