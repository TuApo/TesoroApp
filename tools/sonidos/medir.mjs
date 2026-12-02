// Mide los archivos YA CODIFICADOS (decodificados por ffmpeg) y escribe el informe.
// node medir.mjs <carpeta-decod> <public/sonidos> <INFORME.md>
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SR, fft, hz, linADb, picoVerdadero } from './sintesis.mjs';
import { CATALOGO, KBPS_M4A, KBPS_MUSICA_M4A, KBPS_MUSICA_WEBM, KBPS_WEBM, MUSICA, NIVEL_EN_ARCHIVO, NIVEL_MUSICA, PAQUETES, TECHO_DB } from './recetas.mjs';

const [decod, publico, informe] = process.argv.slice(2);
if (!informe) { console.error('Uso: node medir.mjs <decod> <publico> <informe>'); process.exit(2); }

const LIMITES = { tp: TECHO_DB, peso: 60, sobre6k: -20, sobre8k: -40, bajo300: -20, musicaMin: 60, musicaMax: 90, musicaPeso: 600 };

function leer(ruta) {
  const b = readFileSync(ruta);
  const x = new Float64Array(b.length >> 2);
  for (let i = 0; i < x.length; i++) x[i] = b.readFloatLE(i * 4);
  return x;
}

function bandas(x) {
  let N = 1;
  while (N < x.length) N <<= 1;
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < x.length; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length));
  fft(re, im);
  let total = 0, bajo = 0, s6 = 0, s8 = 0;
  for (let i = 1; i < N / 2; i++) {
    const p = re[i] * re[i] + im[i] * im[i];
    const f = (i * SR) / N;
    total += p;
    if (f < 300) bajo += p;
    if (f > 6000) s6 += p;
    if (f > 8000) s8 += p;
  }
  const rel = (e) => (total ? 10 * Math.log10(Math.max(e / total, 1e-12)) : -120);
  return { bajo300: rel(bajo), sobre6k: rel(s6), sobre8k: rel(s8) };
}

function medirArchivo(rel, ext) {
  const x = leer(join(decod, `${rel}.${ext}.f32`));
  const kb = statSync(join(publico, `${rel}.${ext}`)).size / 1024;
  const ms = (x.length / SR) * 1000;
  const tp = linADb(picoVerdadero(x));
  const n20 = Math.round(0.02 * SR);
  let fin = 0;
  for (let i = 0; i < n20; i++) fin = Math.max(fin, Math.abs(x[x.length - 1 - i]));
  // Salto al repetir: diferencia entre la última muestra y la primera.
  const salto = Math.abs(x[x.length - 1] - x[0]);
  return { ms, tp, kb, salto: linADb(salto), fin: linADb(fin), ...bandas(x) };
}

const f1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '−∞').replace('-', '−');
const fallos = [];
const filas = [];
const peso = {};

function revisarEspectro(rel, m) {
  if (m.sobre8k > LIMITES.sobre8k) fallos.push(`${rel}: energía sobre 8 kHz ${f1(m.sobre8k)} dB`);
  if (m.sobre6k > LIMITES.sobre6k) fallos.push(`${rel}: energía sobre 6 kHz ${f1(m.sobre6k)} dB`);
  if (m.bajo300 > LIMITES.bajo300) fallos.push(`${rel}: energía bajo 300 Hz ${f1(m.bajo300)} dB`);
}

for (const [paquete, recetas] of Object.entries(PAQUETES)) {
  peso[paquete] = { webm: 0, m4a: 0 };
  for (const [evento, receta] of Object.entries(recetas)) {
    const cat = CATALOGO[evento];
    const rel = `${paquete}/${evento}`;
    const w = medirArchivo(rel, 'webm');
    const a = medirArchivo(rel, 'm4a');
    peso[paquete].webm += w.kb;
    peso[paquete].m4a += a.kb;
    const tonos = receta.capas.flatMap((c) => c.notas.map((n) => hz(n[1])));
    const fund = `${Math.round(Math.min(...tonos))}–${Math.round(Math.max(...tonos))}`;
    const errs = [];
    for (const [ext, m] of [['webm', w], ['m4a', a]]) {
      if (m.ms < cat.min || m.ms > cat.max) { errs.push(`dur ${ext}`); fallos.push(`${rel}.${ext}: duración ${m.ms.toFixed(0)} ms, permitido ${cat.min}–${cat.max}`); }
      if (m.tp > LIMITES.tp) { errs.push(`pico ${ext}`); fallos.push(`${rel}.${ext}: pico ${f1(m.tp)} dBTP`); }
      revisarEspectro(`${rel}.${ext}`, m);
    }
    filas.push(`| ${paquete} | \`${evento}\` | ${cat.min}–${cat.max} | ${w.ms.toFixed(0)} / ${a.ms.toFixed(0)} | ${f1(w.tp)} / ${f1(a.tp)} | ${f1(TECHO_DB + (NIVEL_EN_ARCHIVO ? cat.nivel : 0))} | ${w.kb.toFixed(1)} / ${a.kb.toFixed(1)} | ${f1(Math.max(w.sobre6k, a.sobre6k))} / ${f1(Math.max(w.sobre8k, a.sobre8k))} / ${f1(Math.max(w.bajo300, a.bajo300))} | ${fund} | ${errs.length ? 'NO: ' + errs.join(', ') : 'OK'} |`);
  }
  for (const ext of ['webm', 'm4a']) {
    if (peso[paquete][ext] > LIMITES.peso) fallos.push(`${paquete}: ${peso[paquete][ext].toFixed(1)} KB en ${ext}, máximo ${LIMITES.peso}`);
  }
}

const filasMusica = [];
for (const pista of Object.keys(MUSICA)) {
  const rel = `navidad/musica/${pista}`;
  const w = medirArchivo(rel, 'webm');
  const a = medirArchivo(rel, 'm4a');
  const errs = [];
  for (const [ext, m] of [['webm', w], ['m4a', a]]) {
    const s = m.ms / 1000;
    if (s < LIMITES.musicaMin || s > LIMITES.musicaMax) { errs.push(`dur ${ext}`); fallos.push(`${rel}.${ext}: duración ${s.toFixed(1)} s`); }
    if (m.tp > LIMITES.tp) { errs.push(`pico ${ext}`); fallos.push(`${rel}.${ext}: pico ${f1(m.tp)} dBTP`); }
    if (m.kb > LIMITES.musicaPeso) { errs.push(`peso ${ext}`); fallos.push(`${rel}.${ext}: ${m.kb.toFixed(0)} KB`); }
    if (m.salto > -40 || m.fin > -40) { errs.push(`bucle ${ext}`); fallos.push(`${rel}.${ext}: salto ${f1(m.salto)} dB, fin ${f1(m.fin)} dB`); }
    revisarEspectro(`${rel}.${ext}`, m);
  }
  filasMusica.push(`| \`${pista}\` | ${(w.ms / 1000).toFixed(1)} / ${(a.ms / 1000).toFixed(1)} | ${f1(w.tp)} / ${f1(a.tp)} | ${f1(TECHO_DB + (NIVEL_EN_ARCHIVO ? NIVEL_MUSICA : 0))} | ${w.kb.toFixed(0)} / ${a.kb.toFixed(0)} | ${f1(w.salto)} / ${f1(w.fin)} (webm) · ${f1(a.salto)} / ${f1(a.fin)} (m4a) | ${f1(Math.max(w.sobre6k, a.sobre6k))} / ${f1(Math.max(w.sobre8k, a.sobre8k))} / ${f1(Math.max(w.bajo300, a.bajo300))} | ${errs.length ? 'NO: ' + errs.join(', ') : 'OK'} |`);
}

const pesos = Object.entries(peso).map(([p, v]) => `| ${p} | ${v.webm.toFixed(1)} | ${v.m4a.toFixed(1)} | ${LIMITES.peso} | ${v.webm <= LIMITES.peso && v.m4a <= LIMITES.peso ? 'OK' : 'NO'} |`);

const texto = `# Informe de producción de sonido

Generado por \`tools/sonidos/medir.mjs\`. **No editar a mano:** se reescribe con \`bash tools/sonidos/construir.sh\`.
Contrato: \`docs/experiencia/ESTANDAR-SONIDO.md\`, secciones 2, 3, 5 y 10.

## Qué se midió

Cada archivo se decodificó **ya codificado** con ffmpeg y se midió aquí: duración por muestras, pico verdadero con sobremuestreo ×4 y reparto de energía por FFT. Los valores en pares son \`webm / m4a\`.

**Sin validar por oído.** Quien produjo este material no puede escuchar. Timbre, agrado, cansancio al repetirse, que el motivo se reconozca y la justeza de las melodías deben revisarse con \`tools/sonidos/escucha.html\`.

- Códecs: Opus/WebM con VBR restringido, ${KBPS_WEBM} kbps, y AAC/M4A ${KBPS_M4A} kbps; música ${KBPS_MUSICA_WEBM} y ${KBPS_MUSICA_M4A} kbps.
- ${NIVEL_EN_ARCHIVO ? 'El **Nivel** del catálogo va dentro del archivo (pico nominal = −3 dBTP + nivel); el motor debe reproducir a ganancia 1.' : 'Todos los archivos van a −3 dBTP como máximo: `SonidoService` aplica la columna **Nivel** y el bus de música (−12 dB). No aplicarlo dos veces.'}
- Límites propios para convertir «espectro» en números: energía sobre 6 kHz ≤ ${LIMITES.sobre6k} dB, sobre 8 kHz ≤ ${LIMITES.sobre8k} dB y bajo 300 Hz ≤ ${LIMITES.bajo300} dB, relativos al total.

## Eventos

La columna *Espectro* va como \`>6 kHz / >8 kHz / <300 Hz\` en dB, con el peor formato de cada par. *Fund.* son las frecuencias de las notas de la receta, en Hz.

| Paquete | Evento | Estándar ms | Medido ms | Pico dBTP | Techo | KB | Espectro dB | Fund. Hz | Estado |
|---|---|---|---|---|---|---|---|---|---|
${filas.join('\n')}

## Peso por paquete (KB)

El estándar pide ≤ ${LIMITES.peso} KB por paquete. Se mide **por formato**, porque cada cliente descarga solo uno.

| Paquete | WebM | M4A | Máximo | Estado |
|---|---|---|---|---|
${pesos.join('\n')}

## Música

El archivo arranca en el ataque de la primera nota, con la primera muestra en cero, y termina con una cola que se apaga. *Salto / fin* es la diferencia entre la última muestra y la primera, y el pico de los últimos 20 ms, ambos en dBFS; deben quedar por debajo de −40 dB. Con \`el.loop\` el navegador puede dejar un hueco breve, que cae sobre esa cola en silencio. El estándar no fija peso de música; aquí se limitó a ${LIMITES.musicaPeso} KB por archivo.

| Pista | Duración s | Pico dBTP | Techo | KB | Salto / fin dB | Espectro dB | Estado |
|---|---|---|---|---|---|---|---|
${filasMusica.join('\n')}

## Resultado

${fallos.length ? `**NO CUMPLE (${fallos.length}):**\n\n${fallos.map((f) => `- ${f}`).join('\n')}` : 'Todos los archivos cumplen los límites numéricos anteriores.'}

## Excepción declarada

El contrato pide fundamentales de 400 Hz a 2 kHz y también fija el motivo en sol4–do5–mi5. **Sol4 son 392 Hz**, 8 Hz por debajo. Se conservó sol4 porque la identidad sonora es explícita. Si se prefiere cumplir el rango, hay que subir el motivo una octava o transponerlo, decisión de la sesión coordinadora.

## Notas de integración

- **Lazo de pico en la codificación.** El AAC nativo de ffmpeg rebasa el pico de forma errática: hasta +3 dB en ataques fuertes, y no siempre baja al bajar la ganancia. \`codificar.sh\` mide cada archivo ya decodificado (\`ebur128\`, pico verdadero) y recodifica con menos ganancia hasta quedar ≤ −3,4 dBTP. Por eso algunos M4A suenan hasta 2,6 dB más bajos que su WebM: \`base/ingreso\`, \`salida\`, \`notificacion\`, \`abrir\` y \`halloween/ingreso\`. Solo afecta al respaldo AAC.
- **Duración en M4A.** Es 10 a 20 ms mayor por el relleno del último bloque AAC, que es silencio. Todas quedan dentro del rango.
- **Caché.** La regla de estáticos de \`nginx.conf\` marca \`webm\` y \`m4a\` como inmutables por un año, y estos nombres no llevan hash. Si se rehace un sonido después de desplegar, un cliente sin service worker (o con la caché HTTP ya llena) seguirá con el viejo. Hay dos salidas: cambiar el nombre del archivo o darle a \`/sonidos/\` una regla con caché corta.
- **Peso total servido.** \`public/sonidos/\` pesa unos 2,1 MB con ambos formatos y la música. El service worker los guarda bajo demanda (grupo \`sonidos\`, \`lazy\`), no en la instalación.

## Sin validar

- Calidad percibida de los 25 sonidos y de las 2 pistas.
- Melodías: *Noche de Paz* y *Adeste Fideles* se transcribieron de memoria. Una búsqueda de partitura abierta no dio una transcripción usable para compararlas. Revisar nota a nota con una partitura de dominio público.
- Reproducción real en Safari/iOS, WebView Android y Electron. La medición usa ffmpeg, no esos decodificadores.
- Empalme del bucle en el reproductor real.
`;

writeFileSync(informe, texto);
for (const f of fallos) console.error('NO CUMPLE:', f);
console.log(`${filas.length} eventos, ${filasMusica.length} pistas, ${fallos.length} fallos.`);
console.log(Object.entries(peso).map(([p, v]) => `${p}: webm ${v.webm.toFixed(1)} KB, m4a ${v.m4a.toFixed(1)} KB`).join(' · '));
process.exit(fallos.length ? 1 : 0);
