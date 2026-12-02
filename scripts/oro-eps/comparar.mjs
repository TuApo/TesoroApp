// Compara el motor TS con el PdfCanvasService real. Uso, desde la raíz de TesoroApp:
//   node scripts/oro-eps/comparar.mjs <dir-temporal> [--actualizar]
// No toca la BD ni los contenedores: compila en local contra ms-hr/target/classes.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { fixture } from './fixture.mjs';

const raiz = process.cwd();
const tmp = resolve(process.argv[2]);
const actualizar = process.argv.includes('--actualizar');
const TOL = 0.05; // puntos: float de Java contra double de JS
mkdirSync(tmp, { recursive: true });

const m2 = join(homedir(), '.m2/repository');
function jar(prefijo) {
  const dir = join(m2, prefijo);
  const versiones = readdirSync(dir).filter((v) => statSync(join(dir, v)).isDirectory()).sort();
  const v = versiones[versiones.length - 1];
  return join(dir, v, readdirSync(join(dir, v)).find((f) => f.endsWith('.jar') && !/sources|javadoc/.test(f)));
}
const clases = process.env.MSHR_CLASSES || '/var/www/produccion/microservices/ms-hr/target/classes';
const cp = [clases, tmp, join(m2, 'com/github/librepdf/openpdf/2.0.3/openpdf-2.0.3.jar'),
  ...['org/slf4j/slf4j-api', 'com/fasterxml/jackson/core/jackson-databind', 'com/fasterxml/jackson/core/jackson-core',
    'com/fasterxml/jackson/core/jackson-annotations', 'org/springframework/data/spring-data-commons',
    'org/springframework/data/spring-data-jpa', 'jakarta/persistence/jakarta.persistence-api',
    'org/springframework/spring-core', 'org/springframework/spring-context', 'org/springframework/spring-beans',
  ].map(jar)].join(':');
const jdk = process.env.JDK_HOME || join(homedir(), 'java/jdk-21.0.5+11');

const fx = fixture(raiz);
const fxPath = join(tmp, 'fixture.json');
writeFileSync(fxPath, JSON.stringify(fx));
execFileSync(join(jdk, 'bin/javac'), ['-nowarn', '-cp', cp, '-d', tmp, 'scripts/oro-eps/OroEps.java'], { stdio: 'inherit' });
const pdfServidor = join(tmp, 'servidor.pdf');
execFileSync(join(jdk, 'bin/java'), ['-cp', cp, 'OroEps', fxPath, pdfServidor], { stdio: ['ignore', 'ignore', 'inherit'] });

// El motor TS, empaquetado como lo vería el navegador.
const entrada = join(tmp, 'entrada.ts');
writeFileSync(entrada, `export * from ${JSON.stringify(join(raiz, 'src/app/core/documentos-offline/motor-eps/lienzo.ts'))};`);
const bundle = join(tmp, 'motor.mjs');
execFileSync(join(raiz, 'node_modules/.bin/esbuild'), [entrada, '--bundle', '--platform=node', '--format=esm', `--outfile=${bundle}`,
  '--banner:js=import{createRequire}from"module";const require=createRequire(import.meta.url);', '--log-level=error'], { stdio: 'inherit', cwd: raiz, env: { ...process.env, NODE_PATH: join(raiz, 'node_modules') } });
const { planificar, pintar } = await import(pathToFileURL(bundle).href);

const b64 = (s) => new Uint8Array(Buffer.from(s.substring(s.indexOf(',') + 1), 'base64'));
const fuentes = { 7: b64(fx.fuentes[7]) };
const paginas = fx.paginas.map((p) => ({ numero: p.numero, tamano: p.tamano, fondo: p.fondo ? b64(p.fondo) : null }));
const campos = fx.campos.map((c) => ({ campo: c, texto: c.texto ?? null, imagen: c.imagen ? b64(c.imagen) : null }));
const pdfMotor = join(tmp, 'motor.pdf');
writeFileSync(pdfMotor, await pintar(planificar(paginas, campos, fuentes), { fuentes, fecha: new Date(0) }));

// Lectura neutral de los dos PDF con pdf.js: texto con su matriz, imágenes con su caja.
const pdfjs = await import(pathToFileURL(join(raiz, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href);
async function leer(ruta) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(ruta)), useSystemFonts: false, verbosity: 0 }).promise;
  const hojas = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const pag = await doc.getPage(n);
    const vp = pag.getViewport({ scale: 1 });
    const tc = await pag.getTextContent({ disableNormalization: true });
    const textos = tc.items.filter((i) => i.str.trim()).map((i) => ({
      s: i.str.trim(), x: i.transform[4], y: i.transform[5], fs: Math.hypot(i.transform[2], i.transform[3]), skew: i.transform[2] }));
    const ops = await pag.getOperatorList();
    const imagenes = [];
    const pila = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
    ops.fnArray.forEach((fn, i) => {
      if (fn === pdfjs.OPS.save) pila.push(ctm);
      else if (fn === pdfjs.OPS.restore) ctm = pila.pop() ?? ctm;
      else if (fn === pdfjs.OPS.transform) ctm = mul(ctm, ops.argsArray[i]);
      else if (fn === pdfjs.OPS.paintImageXObject) imagenes.push({ x: ctm[4], y: ctm[5], w: ctm[0], h: ctm[3] });
    });
    hojas.push({ w: vp.width, h: vp.height, textos, imagenes });
  }
  return hojas;
}
const [srv, ts] = [await leer(pdfServidor), await leer(pdfMotor)];

const fallos = [];
let revisados = 0;
if (srv.length !== ts.length) fallos.push(`hojas: servidor ${srv.length}, motor ${ts.length}`);
const cerca = (a, b) => Math.abs(a - b) <= TOL;
const clave = (t) => [t.y.toFixed(1), t.x.toFixed(1)].join();
srv.forEach((h, i) => {
  const o = ts[i]; if (!o) return;
  if (!cerca(h.w, o.w) || !cerca(h.h, o.h)) fallos.push(`hoja ${i + 1}: tamaño ${h.w}x${h.h} vs ${o.w}x${o.h}`);
  const ordenar = (l) => [...l].sort((a, b) => b.y - a.y || a.x - b.x);
  // pdf.js puede partir o unir corridas: se compara por carácter acumulado de cada línea.
  const lineas = (l) => {
    const m = new Map();
    for (const t of ordenar(l)) { const k = t.y.toFixed(0); (m.get(k) ?? m.set(k, []).get(k)).push(t); }
    return [...m.values()].map((f) => ({ y: f[0].y, x: f[0].x, fs: f[0].fs, s: f.map((t) => t.s).join(''), n: f.length, skew: f[0].skew }));
  };
  const a = lineas(h.textos), b = lineas(o.textos);
  if (a.length !== b.length) fallos.push(`hoja ${i + 1}: ${a.length} líneas vs ${b.length}: ${JSON.stringify(a.map(x => x.s))} / ${JSON.stringify(b.map(x => x.s))}`);
  a.forEach((la, j) => {
    const lb = b[j]; if (!lb) return;
    revisados++;
    if (la.s !== lb.s) fallos.push(`hoja ${i + 1} línea ${j}: «${la.s}» vs «${lb.s}»`);
    if (!cerca(la.x, lb.x) || !cerca(la.y, lb.y) || !cerca(la.fs, lb.fs)) {
      fallos.push(`hoja ${i + 1} «${la.s}»: x ${la.x.toFixed(3)}/${lb.x.toFixed(3)} y ${la.y.toFixed(3)}/${lb.y.toFixed(3)} fs ${la.fs.toFixed(3)}/${lb.fs.toFixed(3)}`);
    }
    if (!cerca(la.skew, lb.skew)) fallos.push(`hoja ${i + 1} «${la.s}»: cursiva ${la.skew} vs ${lb.skew}`);
  });
  if (h.imagenes.length !== o.imagenes.length) fallos.push(`hoja ${i + 1}: ${h.imagenes.length} imágenes vs ${o.imagenes.length}`);
  const ord = (l) => [...l].sort((p, q) => p.y - q.y || p.x - q.x);
  ord(h.imagenes).forEach((im, j) => {
    const ot = ord(o.imagenes)[j]; if (!ot) return;
    revisados++;
    for (const k of ['x', 'y', 'w', 'h']) if (!cerca(im[k], ot[k])) fallos.push(`hoja ${i + 1} imagen ${j} ${k}: ${im[k]} vs ${ot[k]}`);
  });
});

if (actualizar) {
  const salida = join(raiz, 'src/app/core/documentos-offline/motor-eps/oro-eps.json');
  writeFileSync(salida, JSON.stringify(srv.map((h) => ({
    ...h, textos: h.textos.map((t) => ({ ...t, x: +t.x.toFixed(3), y: +t.y.toFixed(3), fs: +t.fs.toFixed(3), skew: +t.skew.toFixed(3) })) })), null, 1));
  console.log('oro actualizado:', salida);
}
console.log(`revisados ${revisados} elementos, ${fallos.length} diferencias (tolerancia ${TOL} pt)`);
fallos.forEach((f) => console.log(' -', f));
process.exit(fallos.length ? 1 : 0);
