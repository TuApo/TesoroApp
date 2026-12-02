// Genera public/documentos-offline/manifiesto.json con el sha y el peso real de cada asset.
// Correr antes de construir la app: el manifiesto viaja con el build que trae esos archivos.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const raiz = process.cwd();
const lista = (d) => readdirSync(d).flatMap((f) => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? lista(p) : [p];
});

const entradas = [];
const agregar = (origen, ruta, grupo, opcional) => {
  const b = readFileSync(origen);
  entradas.push({ ruta, sha256: createHash('sha256').update(b).digest('hex'), bytes: b.length, grupo, ...(opcional ? { opcional } : {}) });
};
for (const [dir, grupo] of [['Docs', 'docs'], ['logos', 'logos'], ['firma', 'firmas'], ['fonts', 'fuentes']]) {
  for (const f of lista(join(raiz, 'public', dir))) agregar(f, relative(join(raiz, 'public'), f).split('\\').join('/'), grupo);
}
agregar(join(raiz, 'public/mediapipe/face_landmarker.task'), 'mediapipe/face_landmarker.task', 'mediapipe');
const wasm = join(raiz, 'node_modules/@mediapipe/tasks-vision/wasm');
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) agregar(join(wasm, f), `mediapipe/wasm/${f}`, 'mediapipe');
// El segmentador solo blanquea el fondo de la foto: no valida ni bloquea nada.
agregar(join(raiz, 'public/mediapipe/models/selfie_multiclass_256x256.tflite'), 'mediapipe/models/selfie_multiclass_256x256.tflite', 'mediapipe', true);

entradas.sort((a, b) => a.ruta.localeCompare(b.ruta));
const version = createHash('sha256').update(entradas.map((e) => e.sha256).join()).digest('hex').slice(0, 16);
mkdirSync(join(raiz, 'public/documentos-offline'), { recursive: true });
writeFileSync(join(raiz, 'public/documentos-offline/manifiesto.json'),
  JSON.stringify({ version, generado: new Date().toISOString(), entradas }, null, 1));

const mb = (n) => (n / 1048576).toFixed(2).padStart(7) + ' MB';
const total = {};
for (const e of entradas) total[e.grupo] = (total[e.grupo] ?? 0) + e.bytes;
for (const [g, n] of Object.entries(total)) console.log(g.padEnd(10), mb(n));
console.log('obligatorio', mb(entradas.filter((e) => !e.opcional).reduce((s, e) => s + e.bytes, 0)));
console.log('total     ', mb(entradas.reduce((s, e) => s + e.bytes, 0)), `· ${entradas.length} archivos · versión ${version}`);
