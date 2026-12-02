// Renderiza todas las recetas a WAV en punto flotante: node render.mjs <carpeta-salida>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SR, desvanecer, hz, nota, normalizar, pasaAltos, pasaBajos, reverberar, wav } from './sintesis.mjs';
import { CATALOGO, MARGEN_DB, MUSICA, NIVEL_EN_ARCHIVO, NIVEL_MUSICA, PAQUETES, TECHO_DB, TIMBRES } from './recetas.mjs';

const salida = process.argv[2];
if (!salida) { console.error('Uso: node render.mjs <carpeta>'); process.exit(2); }

function renderizar(r, nivel, { fadeMs }) {
  const x = new Float64Array(Math.round(r.dur * SR));
  let semilla = 11;
  for (const c of r.capas) {
    const g = c.ganancia ?? 1;
    const timbre = TIMBRES[c.timbre];
    for (const [t, tono, vel, op = {}] of c.notas) {
      nota(x, t, hz(tono), vel * g, timbre, { semilla: semilla++, ...op });
    }
  }
  // Doble sección: 24 dB/oct. Banda del estándar: 300 Hz–6 kHz y nada punzante sobre 8 kHz.
  pasaAltos(x, 290); pasaAltos(x, 290);
  pasaBajos(x, 6500); pasaBajos(x, 6500);
  if (r.reverb) {
    reverberar(x, r.reverb);
    pasaAltos(x, 290);
    pasaBajos(x, 6500);
  }
  desvanecer(x, fadeMs);
  const objetivo = TECHO_DB - MARGEN_DB + (NIVEL_EN_ARCHIVO ? nivel : 0);
  normalizar(x, objetivo);
  // El inicio y el final deben valer cero exacto: garantizan bucle y empalme sin clic.
  x[0] = 0;
  x[x.length - 1] = 0;
  return x;
}

for (const [paquete, recetas] of Object.entries(PAQUETES)) {
  const dir = join(salida, paquete);
  mkdirSync(dir, { recursive: true });
  for (const [evento, r] of Object.entries(recetas)) {
    const fadeMs = Math.max(8, Math.min(40, r.dur * 1000 * 0.2));
    writeFileSync(join(dir, `${evento}.wav`), wav(renderizar(r, CATALOGO[evento].nivel, { fadeMs })));
  }
}

const dirMusica = join(salida, 'navidad', 'musica');
mkdirSync(dirMusica, { recursive: true });
for (const [pista, r] of Object.entries(MUSICA)) {
  writeFileSync(join(dirMusica, `${pista}.wav`), wav(renderizar(r, NIVEL_MUSICA, { fadeMs: 1400 })));
  console.log(`${pista}: ${r.dur.toFixed(2)} s`);
}
console.log('Render terminado en', salida);
