// Pruebas de /tv en Chromium (Playwright). Ejecutar con test/correr.sh.
// OJO: Chromium con APIs borradas EMULA un TV viejo; no prueba un TV viejo real.
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), cp = require('child_process');
const { chromium } = require('playwright');
const acorn = require('acorn');

const PUERTO = 28787, ORIGEN = 'http://127.0.0.1:' + PUERTO, RAIZ = path.join(__dirname, '..'), CAPT = path.join(__dirname, 'capturas');
const API = '/api/v1/public/turnos';
const resultados = {};
let seccion = '';
function ok(nombre, cond, detalle) {
  const r = resultados[seccion] = resultados[seccion] || { pasa: 0, falla: 0 };
  if (cond) r.pasa++; else r.falla++;
  console.log('  ' + (cond ? 'PASA ' : 'FALLA') + ' ' + nombre + (detalle !== undefined && !cond ? ' → ' + JSON.stringify(detalle) : ''));
}
function sec(s) { seccion = s; console.log('\n' + s); }
const dormir = ms => new Promise(r => setTimeout(r, ms));
async function hasta(fn, ms) { const t = Date.now() + ms; let v; while (Date.now() < t) { v = await fn(); if (v) return v; await dormir(150); } return v; }

let servidor = null;
function encender() {
  servidor = cp.spawn(process.execPath, [path.join(__dirname, 'servidor.js'), String(PUERTO)], { stdio: 'inherit' });
  return hasta(() => pedir('reiniciarNo', {}).then(() => true).catch(() => false), 5000);
}
function pedir(ruta, d) {
  return new Promise((res, rej) => {
    const b = JSON.stringify(d || {});
    const q = http.request(ORIGEN + '/__c/' + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, r => { let t = ''; r.on('data', x => { t += x; }); r.on('end', () => { try { res(JSON.parse(t)); } catch (e) { res(null); } }); });
    q.on('error', rej); q.end(b);
  });
}
function apagar() { return pedir('apagar').then(() => new Promise(r => servidor.once('exit', r))); }

// Borra lo moderno ANTES de cargar la página. Audio observado por fuera de tv.js.
// page.evaluate de Playwright necesita Map en el mundo principal: con las APIs borradas no se puede usar.
// Por eso el estado se lee de atributos de <html> y con locators, que corren en el mundo aislado.
const NOMBRES = ["fetch","Promise","EventSource","Map","Set","Symbol","Proxy","ResizeObserver","requestAnimationFrame","WebSocket"];
const BORRAR = 'var __n = ' + JSON.stringify(NOMBRES) + '; for (var __i = 0; __i < __n.length; __i++) { try { delete window[__n[__i]]; window[__n[__i]] = undefined; } catch (e) {} } window.__mm("data-vivas", __n.filter(function (x) { return typeof window[x] !== "undefined"; }).join(","));';
const OBSERVAR = `(function () { var m = {}; window.__mm = function (k, v) { m[k] = v; var d = document.documentElement; if (d) { d.setAttribute(k, v); } }; document.addEventListener('DOMContentLoaded', function () { for (var k in m) { document.documentElement.setAttribute(k, m[k]); } }); window.__mm('data-carga', String(Math.random())); window.__mm('data-sonidos', '[]'); var p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { var s = this.currentSrc || this.src; var a = this; a.addEventListener('playing', function f() { a.removeEventListener('playing', f); var l = JSON.parse(m['data-sonidos']); l.push(s); window.__mm('data-sonidos', JSON.stringify(l)); }); return p.apply(this, arguments); }; })();`;

const vA = { id: 'vista-a', fondo: { tipo: 'DEGRADADO', color: '#0B1020', color2: '#1E3A8A', angulo: 135 }, bloques: [
  { id: 'b-of', tipo: 'OFICINA', x: 2.5, y: 2, w: 50, h: 8, z: 2, estilo: { color: '#94A3B8', tamano: 2.6, negrita: true }, props: { texto: '' } },
  { id: 'b-re', tipo: 'RELOJ', x: 78, y: 2, w: 20, h: 12, z: 2, estilo: { color: '#F8FAFC', tamano: 4.2, alinear: 'derecha' }, props: { mostrar_fecha: true, formato: '24h' } },
  { id: 'b-tu', tipo: 'TURNO_LLAMADO', x: 2.5, y: 12, w: 40, h: 44, z: 1, estilo: { fondo: '#2B59F0', color: '#FFFFFF', radio: 2.4, relleno: 2, sombra: true }, props: { etiqueta: 'Turno', vacio: 'Tome su turno y espere a ser llamado' } },
  { id: 'b-at', tipo: 'LISTA_ATENCION', x: 2.5, y: 58, w: 19.5, h: 32, z: 1, estilo: { fondo: '#121A33', color: '#F8FAFC', radio: 2, relleno: 1.4, borde: '#334155' }, props: { titulo: 'En atención', max: 3 } },
  { id: 'b-es', tipo: 'LISTA_ESPERA', x: 23, y: 58, w: 19.5, h: 32, z: 1, estilo: { fondo: '#121A33', color: '#F8FAFC', radio: 2, relleno: 1.4 }, props: { titulo: 'Siguientes', max: 3, mostrar_servicio: true } },
  { id: 'b-pu', tipo: 'PUBLICIDAD', x: 44.33, y: 16, w: 53.67, h: 50, z: 1, estilo: { fondo: '#000000', radio: 2 }, props: { playlist_id: null, ajuste: 'CONTENER' } },
  { id: 'b-im', tipo: 'IMAGEN', x: 44.33, y: 68, w: 17, h: 22, z: 1, estilo: { radio: 1.5, fondo: '#334155' }, props: { url: '/pantalla-prueba.png', ajuste: 'CUBRIR' } },
  { id: 'b-lo', tipo: 'LOGO', x: 63, y: 68, w: 17, h: 22, z: 1, estilo: {}, props: { url: '/logo-prueba.svg', ajuste: 'CONTENER' } },
  { id: 'b-tx', tipo: 'TEXTO', x: 2.5, y: 91, w: 95, h: 7.5, z: 3, estilo: { fondo: '#9BD441', color: '#0B1020', tamano: 3.2, radio: 1.2, negrita: true, alinear: 'centro' }, props: { texto: 'Bienvenidos. Por favor tome su turno en recepción. Tenga a mano su documento.', marquesina: true, velocidad: 45 } },
  { id: 'b-es2', tipo: 'TEXTO', x: 81, y: 68, w: 17, h: 22, z: 1, estilo: { fondo: '#121A33', color: '#F8FAFC', tamano: 2.2, relleno: 1, alinear: 'centro', radio: 1 }, props: { texto: 'Texto fijo\nsin marquesina' } }
] };
const vB = { id: 'vista-b', fondo: { tipo: 'COLOR', color: '#14213D' }, bloques: [{ id: 'bb', tipo: 'TEXTO', x: 10, y: 10, w: 80, h: 80, z: 1, estilo: { tamano: 8, alinear: 'centro' }, props: { texto: 'Vista B, sin turno' } }] };
const vL = { id: 'vista-llamado', fondo: { tipo: 'COLOR', color: '#7C2D12' }, bloques: [{ id: 'bl', tipo: 'TURNO_LLAMADO', x: 5, y: 5, w: 90, h: 90, z: 1, estilo: { fondo: '#B91C1C', color: '#FFF', tamano: 28, radio: 2 }, props: {} }] };
const vNo = { id: 'vista-no', fondo: { tipo: 'COLOR', color: '#0B1020' }, bloques: [
  { id: 'n-cr', tipo: 'CROQUIS', x: 5, y: 5, w: 40, h: 40, z: 1, estilo: { fondo: '#121A33' }, props: {} },
  { id: 'n-qr', tipo: 'QR', x: 55, y: 5, w: 40, h: 40, z: 1, estilo: { fondo: '#FFFFFF' }, props: {} },
  { id: 'n-no', tipo: 'NOTIFICACIONES', x: 5, y: 55, w: 40, h: 40, z: 1, estilo: { fondo: '#121A33' }, props: { titulo: 'Avisos' } },
  { id: 'n-ok', tipo: 'TEXTO', x: 55, y: 55, w: 40, h: 40, z: 1, estilo: { tamano: 4 }, props: { texto: 'Este sí se ve' } } ] };
const piezaImg = { id: 'p-img', tipo: 'IMAGEN', titulo: 'Campaña imagen', url: '/logo-prueba.svg', duracion_seg: 3, ajuste: 'CONTENER' };
const piezaTxt = { id: 'p-txt', tipo: 'TEXTO', titulo: 'Aviso de prueba', descripcion: 'Texto de la pieza', duracion_seg: 3 };
const piezaYt = { id: 'p-yt', tipo: 'YOUTUBE', titulo: 'Un YouTube', url: 'https://youtu.be/x', duracion_seg: 3 };
const dis = (vistas, pasos, extra) => Object.assign({ firma: 'firma-' + vistas.map(v => v.id).join('-') + '-' + pasos.length, guion: { id: 'guion-1', pasos, al_llamar_vista_id: null, al_llamar_seg: 0 }, vistas, playlists: {} }, extra || {});
const espera = [{ id: 'e1', codigo: 'B-201', estado: 'EN_ESPERA', servicio_nombre: 'Contratación' }, { id: 'e2', codigo: 'B-202', estado: 'EN_ESPERA', servicio_nombre: 'Nómina' }];

let navegador, navegadorNormal;
async function abrir(ruta, opciones) {
  const o = opciones || {};
  const ctx = await (o.nav || navegador).newContext({ viewport: o.viewport || { width: 1920, height: 1080 } });
  const page = await ctx.newPage();
  page.errores = [];
  page.on('pageerror', e => page.errores.push(e.message));
  await page.addInitScript(OBSERVAR);
  if (o.init) await page.addInitScript(o.init);
  if (o.borrar !== false) await page.addInitScript(BORRAR);
  await page.goto(ORIGEN + ruta);
  return page;
}
const attr = p => p.locator('#tv-lienzo').getAttribute('data-vista');
const texto = (p, id) => p.locator('[data-bloque="' + id + '"]').innerText();
const vis = (p, sel) => p.locator(sel).isVisible();
const sonidos = async p => JSON.parse((await p.locator('html').getAttribute('data-sonidos')) || '[]');
const codigoEmp = async p => ((await p.locator('.emp__codigo').count()) ? p.locator('.emp__codigo').innerText() : '');
const carga = p => p.locator('html').getAttribute('data-carga');
const fsz = async l => parseFloat(/font-size:\s*([\d.]+)px/.exec(await l.getAttribute('style'))[1]);
const ls = async (p, k) => { const st = await p.context().storageState(); const o = st.origins.find(x => x.origin === ORIGEN); const i = o && o.localStorage.find(x => x.name === k); return i ? i.value : null; };
const campanas = async p => (await sonidos(p)).filter(s => /campana\.wav/.test(s)).length;
const ultimoLatido = async () => { const e = await pedir('estado'); return e.latidos[e.latidos.length - 1]; };
async function cerrar(p) { await p.context().close(); }

async function principal() {
  // ── (a) estático ──
  sec('(a) análisis estático');
  const fuente = fs.readFileSync(path.join(RAIZ, 'tv.js'), 'utf8');
  let es5 = true, er = null, comentarios = [];
  try { acorn.parse(fuente, { ecmaVersion: 5, onComment: comentarios }); } catch (e) { es5 = false; er = e.message; }
  ok('tv.js parsea con acorn ecmaVersion:5', es5, er);
  let sin = fuente; comentarios.slice().reverse().forEach(c => { sin = sin.slice(0, c.start) + sin.slice(c.end); });
  for (const p of ['fetch', 'Promise', 'EventSource', 'classList', 'requestAnimationFrame', 'ResizeObserver', 'AudioContext', 'WebSocket', 'Map', 'Set', 'Symbol', 'Proxy'])
    ok('tv.js no usa ' + p, !new RegExp('\\b' + p + '\\b').test(sin));
  ok("tv.js en modo estricto", /'use strict'/.test(sin));
  const css = fs.readFileSync(path.join(RAIZ, 'tv.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const p of [/calc\(/, /\d(vh|vw)\b/, /var\(/, /display:\s*(inline-)?flex/, /@keyframes/]) ok('tv.css sin ' + p, !p.test(css));
  const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
  ok('index.html con assets absolutos', /src="\/tv\/tv\.js"/.test(html) && /href="\/tv\/tv\.css"/.test(html));
  const wav = fs.statSync(path.join(RAIZ, 'campana.wav')).size;
  ok('campana.wav pequeña (<32 KB)', wav < 32768, wav);

  await encender();
  navegador = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  navegadorNormal = await chromium.launch({ args: ['--autoplay-policy=document-user-activation-required'] });

  // ── (b) APIs borradas, empareja y muestra diseño ──
  sec('(b) con APIs modernas borradas: empareja y muestra diseño');
  await pedir('reiniciar');
  await pedir('pantalla', { diseno: dis([vA], [{ vista_id: 'vista-a', duracion_seg: 30 }]), piezas: [piezaImg, piezaTxt], en_espera: espera });
  let p = await abrir('/tv');   // Sin barra final.
  const borradas = await p.locator('html').getAttribute('data-vivas');
  ok('las 10 APIs quedaron sin definir en la página', borradas === '', borradas);
  ok('/tv sin barra final carga tv.js', (await hasta(() => vis(p, '#tv-emparejar'), 3000)) === true);
  const cod = await hasta(async () => { return codigoEmp(p); }, 6000);
  ok('muestra código de 6 caracteres sin confundibles', /^[A-HJ-NP-Z2-9]{6}$/.test(cod || ''), cod);
  const fsCod = await fsz(p.locator('.emp__codigo'));
  ok('código gigante (24 % de la altura)', Math.abs(fsCod - 259.2) < 1, fsCod);
  ok('muestra IP y puerto del nodo', (await p.locator('.emp__nodo').innerText()).indexOf('127.0.0.1:' + PUERTO) >= 0);
  await p.screenshot({ path: path.join(CAPT, '01-emparejamiento.png') });
  await dormir(3500);
  let est = await pedir('estado');
  ok('repite POST emparejar con reproductor_id, tipo y resolución', est.emparejar.length >= 2 && est.emparejar[0].tipo === 'TV_VIEJO' && est.emparejar[0].resolucion === '1920x1080' && !!est.emparejar[0].reproductor_id, est.emparejar[0]);
  ok('mismo reproductor_id entre intentos', est.emparejar.every(x => x.reproductor_id === est.emparejar[0].reproductor_id));
  const idGuardado = await ls(p, 'tuapo_tv_reproductor_id');
  ok('reproductor_id persistido en localStorage', idGuardado === est.emparejar[0].reproductor_id);
  await pedir('asignar', { codigo_emparejamiento: cod, codigo_pantalla: 'SALA1', nombre: 'TV Sala 1' });
  ok('al asignar muestra el diseño', (await hasta(async () => (await attr(p)) === 'vista-a', 6000)) === true);
  ok('oculta el emparejamiento', !(await vis(p, '#tv-emparejar')));
  ok('sin errores de JavaScript', p.errores.length === 0, p.errores);
  await dormir(500);
  ok('nombre de oficina visible', /OFICINA DE PRUEBA/i.test(await texto(p, 'b-of')));
  ok('lista de espera con turnos', /B-201/.test(await texto(p, 'b-es')) && /Contratación/.test(await texto(p, 'b-es')));
  ok('turno vacío con su texto', /Tome su turno/i.test(await texto(p, 'b-tu')));
  ok('reloj con hora', /\d\d:\d\d/.test(await texto(p, 'b-re')));
  const fondoDeg = await p.locator('#tv-lienzo').getAttribute('style');
  ok('fondo degradado aplicado', /linear-gradient/.test(fondoDeg), fondoDeg);
  const lefts = [];
  for (let i = 0; i < 3; i++) { lefts.push(await p.locator('.marquesina span').getAttribute('style')); await dormir(300); }
  ok('marquesina se mueve por JS (el CSS no tiene @keyframes)', new Set(lefts).size === 3, lefts);
  await p.screenshot({ path: path.join(CAPT, '02-diseno-1080p.png') });
  // Publicidad: rota y reporta emisión.
  ok('publicidad muestra pieza imagen o texto', (await hasta(async () => /Aviso de prueba/.test(await texto(p, 'b-pu')), 8000)) === true);
  ok('POST emision al terminar pieza', (await hasta(async () => (await pedir('estado')).emisiones.some(x => x.media_id === 'p-img' && x.segundos >= 2), 8000)) === true);
  await cerrar(p);

  // ── (c) cajas ──
  sec('(c) cajas de bloques iguales al diseño, ±1 px');
  await pedir('reiniciar');
  await pedir('pantalla', { diseno: dis([vA], [{ vista_id: 'vista-a', duracion_seg: 300 }]), piezas: [piezaImg] });
  p = await abrir('/tv/?pantalla=SALA1');
  await hasta(async () => (await attr(p)) === 'vista-a', 6000);
  for (const [w, h] of [[1920, 1080], [1280, 720], [1080, 1920]]) {
    await p.setViewportSize({ width: w, height: h });
    await dormir(900);
    let malas = [];
    for (const b of vA.bloques) {
      const r = await p.locator('[data-bloque="' + b.id + '"]').boundingBox();
      const esp = { x: b.x * w / 100, y: b.y * h / 100, width: b.w * w / 100, height: b.h * h / 100 };
      for (const k of Object.keys(esp)) if (!r || Math.abs(r[k] - esp[k]) > 1) malas.push(b.id + '.' + k + '=' + (r && r[k]) + ' vs ' + esp[k]);
    }
    ok(w + 'x' + h + ': ' + vA.bloques.length + ' bloques en su caja', malas.length === 0, malas);
    const fsReloj = await fsz(p.locator('[data-bloque="b-re"] .reloj__hora'));
    ok(w + 'x' + h + ': tam(b, n) recalculado (reloj 4,2 u)', Math.abs(fsReloj - 4.2 * h / 100) < 0.1, fsReloj);
    const fsLista = await fsz(p.locator('[data-bloque="b-es"] .lista__titulo'));
    ok(w + 'x' + h + ': defecto 3,6 u × 0,55 en lista', Math.abs(fsLista - 3.6 * 0.55 * h / 100) < 0.1, fsLista);
    if (h > w) await p.screenshot({ path: path.join(CAPT, '03-vertical.png') });
  }
  await cerrar(p);

  // ── (d) llamado ──
  sec('(d) llamado, campana y vuelta; no canta al recargar');
  await pedir('reiniciar');
  await pedir('pantalla', { diseno: dis([vA, vB, vL], [{ vista_id: 'vista-a', duracion_seg: 4 }, { vista_id: 'vista-b', duracion_seg: 4 }], { guion: { id: 'guion-1', pasos: [{ vista_id: 'vista-a', duracion_seg: 4 }, { vista_id: 'vista-b', duracion_seg: 4 }], al_llamar_vista_id: 'vista-llamado', al_llamar_seg: 6 } }) });
  p = await abrir('/tv/?pantalla=SALA1');
  ok('el guion rota: pasa a vista-b', (await hasta(async () => (await attr(p)) === 'vista-b', 7000)) === true);
  ok('y vuelve a vista-a', (await hasta(async () => (await attr(p)) === 'vista-a', 7000)) === true);
  const t = await pedir('llamar', { codigo: 'A-501', nombre: 'Ana Prueba' });
  const t0 = Date.now();
  ok('salta a al_llamar_vista_id', (await hasta(async () => (await attr(p)) === 'vista-llamado', 5000)) === true);
  ok('muestra el código, sin añadir datos', /A-501/.test(await texto(p, 'bl')) && /Módulo 3/.test(await texto(p, 'bl')));
  ok('la campana suena una vez', (await hasta(async () => (await campanas(p)) === 1, 2000)) === true, await sonidos(p));
  await p.screenshot({ path: path.join(CAPT, '04-llamado.png') });
  await hasta(async () => (await attr(p)) !== 'vista-llamado', 10000);
  const durado = (Date.now() - t0) / 1000;
  ok('dura al_llamar_seg (6 s, con 4 s de tolerancia por sondeo)', durado >= 5 && durado <= 10, durado);
  ok('vuelve al guion', ['vista-a', 'vista-b'].indexOf(await attr(p)) >= 0);
  await dormir(3500);
  ok('no vuelve a sonar en sondeos siguientes', (await campanas(p)) === 1, await campanas(p));
  const copia = await ls(p, 'tuapo_tv_copia_SALA1');
  ok('la copia local no guarda la cola ni nombres', !!copia && copia.indexOf('Ana Prueba') < 0 && copia.indexOf('en_curso') < 0);
  await p.reload();
  await dormir(4500);
  ok('tras recargar NO canta lo ya en curso', (await campanas(p)) === 0, await sonidos(p));
  ok('tras recargar sí lo muestra en la lista/turno', (await attr(p)) !== 'vista-llamado');
  await pedir('llamar', { codigo: 'A-502' });
  ok('un turno nuevo tras recargar sí canta', (await hasta(async () => (await campanas(p)) === 1, 6000)) === true);
  await cerrar(p);
  // Sin vista de llamado: 12 s por defecto y vista propia si la actual no tiene dónde mostrarlo.
  await pedir('reiniciar');
  await pedir('pantalla', { diseno: dis([vB], [{ vista_id: 'vista-b', duracion_seg: 60 }]) });
  p = await abrir('/tv/?pantalla=SALA1');
  await hasta(async () => (await attr(p)) === 'vista-b', 6000);
  await dormir(500);
  await pedir('llamar', { codigo: 'A-503' });
  ok('sin vista de llamado ni bloque: lo muestra igual', (await hasta(async () => (await attr(p)) === 'llamado', 5000)) === true);
  const t1 = Date.now();
  await hasta(async () => (await attr(p)) !== 'llamado', 16000);
  const dur12 = (Date.now() - t1) / 1000;
  ok('dura 12 s por defecto', dur12 >= 11 && dur12 <= 13.5, dur12);
  await cerrar(p);
  await pedir('reiniciar'); // Sonido apagado en la pantalla.
  await pedir('pantalla', { sonido: false });
  p = await abrir('/tv/?pantalla=SALA1');
  await hasta(async () => (await attr(p)) === 'plantilla', 5000);
  await dormir(3500);
  await pedir('llamar', { codigo: 'A-504' });
  await hasta(async () => /A-504/.test(await texto(p, 'p-turno')), 6000);
  await dormir(1000);
  ok('sonido:false no suena la campana', (await campanas(p)) === 0);
  await p.screenshot({ path: path.join(CAPT, '05-plantilla-sin-diseno.png') });
  ok('sin diseño usa plantilla con turno y listas', /A-504/.test(await texto(p, 'p-turno')) && /En atención/i.test(await texto(p, 'p-atencion')) && /Siguientes/i.test(await texto(p, 'p-espera')));
  await cerrar(p);

  // ── (e) comandos ──
  sec('(e) comandos y acuses');
  await pedir('reiniciar');
  await pedir('pantalla', { diseno: dis([vB], [{ vista_id: 'vista-b', duracion_seg: 60 }]) });
  p = await abrir('/tv/?pantalla=SALA1');
  await hasta(async () => (await attr(p)) === 'vista-b', 6000);
  const c1 = await pedir('comando', { tipo: 'identificar' });
  ok('identificar muestra el nombre', (await hasta(() => vis(p, '#tv-identificar'), 5000)) === true && /TV Sala 1/.test(await p.locator('#tv-identificar').innerText()));
  const t2 = Date.now();
  const fsId = await fsz(p.locator('#tv-identificar span'));
  ok('nombre gigante', fsId > 100, fsId);
  await p.screenshot({ path: path.join(CAPT, '06-identificar.png') });
  ok('acuse de identificar en comandos_ok', (await hasta(async () => (await pedir('estado')).acusados.indexOf(c1.id) >= 0, 3000)) === true);
  await hasta(async () => !(await vis(p, '#tv-identificar')), 12000);
  const durId = (Date.now() - t2) / 1000;
  ok('dura 10 s', durId >= 8.5 && durId <= 11.5, durId);
  const c2 = await pedir('comando', { tipo: 'silenciar' });
  ok('silenciar: volumen 0 en el latido con acuse', (await hasta(async () => { const l = await ultimoLatido(); return l.volumen === 0 && (l.comandos_ok || []).indexOf(c2.id) >= 0; }, 6000)) === true);
  await pedir('llamar', { codigo: 'A-601' });
  await hasta(async () => /A-601/.test(await p.locator('#tv-lienzo').innerText()), 6000);
  await dormir(600);
  ok('silenciado: la campana no suena', (await campanas(p)) === 0);
  const c3 = await pedir('comando', { tipo: 'activar_audio' });
  ok('activar_audio: volumen 100 con acuse', (await hasta(async () => { const l = await ultimoLatido(); return l.volumen === 100 && (l.comandos_ok || []).indexOf(c3.id) >= 0; }, 6000)) === true);
  await pedir('llamar', { codigo: 'A-602' });
  ok('activado: la campana vuelve a sonar', (await hasta(async () => (await campanas(p)) === 1, 6000)) === true);
  await hasta(async () => (await attr(p)) === 'vista-b', 15000);
  await pedir('pantalla', { diseno: dis([vA], [{ vista_id: 'vista-a', duracion_seg: 60 }]) });
  // Mismo guion con firma igual no rearma; el comando sí.
  const d2 = dis([vB], [{ vista_id: 'vista-b', duracion_seg: 60 }]);
  await pedir('pantalla', { diseno: d2 });
  const c4 = await pedir('comando', { tipo: 'aplicar_diseno' });
  ok('aplicar_diseno acusado', (await hasta(async () => (await pedir('estado')).acusados.indexOf(c4.id) >= 0, 6000)) === true);
  const cargaIni = await carga(p);
  const c5 = await pedir('comando', { tipo: 'recargar' });
  ok('recargar recarga la página', (await hasta(async () => (await carga(p).catch(() => cargaIni)) !== cargaIni, 7000)) === true);
  ok('recargar acusado antes de recargar, y una sola vez', (await pedir('estado')).acusados.filter(x => x === c5.id).length === 1);
  await dormir(1500);
  const cargaTras = await carga(p);
  await dormir(7000);
  ok('no entra en bucle de recargas', (await carga(p)) === cargaTras && (await pedir('estado')).comandos.length === 0);
  await cerrar(p);

  // ── (f) latido ──
  sec('(f) latido con la forma de §6.4');
  await pedir('reiniciar');
  await pedir('pantalla', { diseno: dis([vA], [{ vista_id: 'vista-a', duracion_seg: 60 }]), piezas: [piezaImg] });
  p = await abrir('/tv/?pantalla=SALA1&tipo=ANDROID_TV', { init: 'window.ReproductorNativo = { reproductorId: function () { return "id-nativo-7"; } };' });
  const l0 = await hasta(async () => { const e = await pedir('estado'); return e.latidos.find(x => x.vista_id === 'vista-a'); }, 8000) || await hasta(async () => (await pedir('estado')).latidos[0], 3000);
  const CAMPOS = ['reproductor_id', 'tipo', 'version', 'resolucion', 'vista_id', 'guion_id', 'paso', 'pieza_id', 'pieza_nombre', 'volumen', 'audio_desbloqueado', 'modo', 'firma_diseno', 'media_faltante', 'ultimo_error', 'comandos_ok'];
  ok('están los ' + CAMPOS.length + ' campos', CAMPOS.every(c => Object.prototype.hasOwnProperty.call(l0, c)), l0);
  await dormir(21000);
  const es = (await pedir('estado')).latidos;
  const lf = es[es.length - 1];
  ok('valores correctos', lf.reproductor_id === 'id-nativo-7' && lf.tipo === 'ANDROID_TV' && lf.version === '1.0.0' && lf.resolucion === '1920x1080' && lf.vista_id === 'vista-a' && lf.guion_id === 'guion-1' && lf.paso === 0 && lf.pieza_id === 'p-img' && lf.pieza_nombre === 'Campaña imagen' && lf.volumen === 100 && lf.modo === 'NODO' && lf.firma_diseno === 'firma-vista-a-1' && lf.media_faltante === 0 && lf.ultimo_error === null && Array.isArray(lf.comandos_ok), lf);
  ok('audio_desbloqueado true con autoplay permitido', lf.audio_desbloqueado === true, lf.audio_desbloqueado);
  const deltas = es.slice(1).map((x, i) => x._t - es[i]._t);
  ok('cadencia de 20 s (±1,5 s) entre latidos periódicos', deltas.some(d => Math.abs(d - 20000) < 1500), deltas);
  await cerrar(p);
  await pedir('reiniciar');
  p = await abrir('/tv/?pantalla=SALA1', { nav: navegadorNormal });
  const l1 = await hasta(async () => { const e = await pedir('estado'); return e.latidos[e.latidos.length - 1]; }, 8000);
  await dormir(1000);
  ok('audio bloqueado por el navegador: audio_desbloqueado=false', l1 && l1.audio_desbloqueado === false, l1);
  await p.mouse.click(300, 300);
  await dormir(800);
  const sonSil = (await sonidos(p)).filter(s => /silencio\.wav/.test(s)).length;
  ok('tras un clic (gesto) el audio se desbloquea de verdad', sonSil >= 1, await sonidos(p));
  await cerrar(p);

  // ── (g) servidor caído ──
  sec('(g) servidor caído y regreso sin recargar');
  await pedir('reiniciar');
  const disG = dis([vA], [{ vista_id: 'vista-a', duracion_seg: 300 }]);
  await pedir('pantalla', { diseno: disG, piezas: [piezaImg], en_espera: espera });
  p = await abrir('/tv/?pantalla=SALA1');
  await hasta(async () => (await attr(p)) === 'vista-a', 6000);
  await pedir('llamar', { codigo: 'A-701', estado: 'ATENDIENDO' });
  await hasta(async () => /A-701/.test(await texto(p, 'b-at')), 6000);
  const cargaG = await carga(p);
  ok('aviso oculto con servidor arriba', !(await vis(p, '#tv-aviso')));
  await apagar();
  ok('aparece aviso «sin conexión»', (await hasta(() => vis(p, '#tv-aviso'), 18000)) === true);
  ok('conserva el diseño', (await attr(p)) === 'vista-a');
  await dormir(700);
  ok('cola vacía', !/B-201/.test(await texto(p, 'b-es')) && /Nadie en espera/.test(await texto(p, 'b-es')) && !/A-701/.test(await texto(p, 'b-at')));
  const ai = await p.locator('#tv-aviso').boundingBox();
  ok('aviso discreto (menos del 1 % de la pantalla)', ai.width * ai.height < 0.01 * 1920 * 1080, ai);
  await p.screenshot({ path: path.join(CAPT, '07-sin-conexion.png') });
  await encender();
  await pedir('pantalla', { diseno: disG, piezas: [piezaImg], en_espera: espera });
  ok('vuelve sola al regresar el servidor', (await hasta(async () => !(await vis(p, '#tv-aviso')) && /B-201/.test(await texto(p, 'b-es')), 12000)) === true);
  ok('sin recargar la página', (await carga(p)) === cargaG);
  ok('el regreso no canta sin turno nuevo', (await campanas(p)) === 0);
  await cerrar(p);
  // Arranque sin red: reproducción desde la copia local.
  p = await abrir('/tv/?pantalla=SALA1');
  await hasta(async () => (await attr(p)) === 'vista-a', 6000);
  await p.context().route('**' + API + '/**', r => r.abort());
  await p.reload();
  await dormir(1500);
  ok('al recargar sin red arranca desde la copia local', (await attr(p)) === 'vista-a' && (await vis(p, '#tv-aviso')));
  await cerrar(p);

  // ── (h) no soportado ──
  sec('(h) bloque no soportado');
  await pedir('reiniciar');
  await pedir('pantalla', { diseno: dis([vNo], [{ vista_id: 'vista-no', duracion_seg: 60 }]) });
  p = await abrir('/tv/?pantalla=SALA1');
  await hasta(async () => (await attr(p)) === 'vista-no', 6000);
  await dormir(600);
  for (const id of ['n-cr', 'n-qr', 'n-no']) ok(id + ' en blanco', (await p.locator('[data-bloque="' + id + '"]').innerHTML()) === '');
  ok('el bloque soportado sigue visible', /Este sí se ve/.test(await texto(p, 'n-ok')));
  const lh = await hasta(async () => { const e = await pedir('estado'); return e.latidos.find(x => x.ultimo_error); }, 8000);
  ok('ultimo_error nombra los tipos', !!lh && /CROQUIS/.test(lh.ultimo_error) && /QR/.test(lh.ultimo_error) && /NOTIFICACIONES/.test(lh.ultimo_error), lh);
  ok('no rompió la página', p.errores.length === 0, p.errores);
  await p.screenshot({ path: path.join(CAPT, '08-no-soportados.png') });
  await cerrar(p);

  // ── Extras del contrato ──
  sec('(extra) 404, completo, sin localStorage, media');
  await pedir('reiniciar');
  await pedir('pantalla', { diseno: dis([vB], [{ vista_id: 'vista-b', duracion_seg: 60 }]) });
  p = await abrir('/tv');
  const cod2 = await hasta(async () => (await codigoEmp(p)), 6000);
  const id2 = await ls(p, 'tuapo_tv_reproductor_id');
  await pedir('asignar', { codigo_emparejamiento: cod2, codigo_pantalla: 'SALA1' });
  await hasta(async () => (await attr(p)) === 'vista-b', 7000);
  await dormir(2000);
  await pedir('desasignar');
  await pedir('404', { activo: true });
  ok('3 × 404 vuelve a emparejar', (await hasta(() => vis(p, '#tv-emparejar'), 14000)) === true);
  const tras = await hasta(async () => (await codigoEmp(p)), 6000);
  ok('mismo reproductor_id y mismo código', tras === cod2 && (await ls(p, 'tuapo_tv_reproductor_id')) === id2, tras);
  ok('olvida solo la asignación', (await ls(p, 'tuapo_tv_codigo_pantalla')) === null && !!(await ls(p, 'tuapo_tv_copia_SALA1')));
  await pedir('404', { activo: false });
  await pedir('asignar', { codigo_emparejamiento: tras, codigo_pantalla: 'SALA1' });
  ok('se puede reasignar', (await hasta(async () => !(await vis(p, '#tv-emparejar')) && (await attr(p)) === 'vista-b', 7000)) === true);
  await cerrar(p);

  await pedir('reiniciar');
  p = await abrir('/tv/?pantalla=SALA1&completo=1');
  await hasta(async () => (await attr(p)) === 'plantilla', 5000);
  await dormir(2000);
  ok('?completo=1 sin Angular sigue en ES5', /\/tv\//.test(p.url()) && (await attr(p)) === 'plantilla', p.url());
  await cerrar(p);
  await pedir('completo', { activo: true });
  p = await abrir('/tv/?pantalla=SALA1&completo=1');
  ok('?completo=1 con Angular navega a /pantalla/<codigo>', (await hasta(async () => /\/pantalla\/SALA1$/.test(p.url()), 5000)) === true, p.url());
  await cerrar(p);

  await pedir('reiniciar');
  await pedir('pantalla', { diseno: dis([vB], [{ vista_id: 'vista-b', duracion_seg: 60 }]) });
  p = await abrir('/tv', { init: 'Object.defineProperty(window, "localStorage", { get: function () { throw new Error("sin almacén"); } });' });
  const cod3 = await hasta(async () => (await codigoEmp(p)), 6000);
  await pedir('asignar', { codigo_emparejamiento: cod3, codigo_pantalla: 'SALA1' });
  ok('sin localStorage empareja y reproduce en memoria', (await hasta(async () => (await attr(p)) === 'vista-b', 7000)) === true);
  ok('sin errores de JavaScript sin localStorage', p.errores.length === 0, p.errores);
  await cerrar(p);

  await pedir('reiniciar');
  const video = { id: 'p-mp4', tipo: 'VIDEO', titulo: 'Video', url: '/video-prueba.mp4', mime: 'video/mp4; codecs="vp09.00.10.08"', duracion_seg: 2 };
  const roto = { id: 'p-roto', tipo: 'VIDEO', titulo: 'Roto', url: '/video-roto.mp4', mime: 'video/mp4', duracion_seg: 2 };
  const fijo = { id: 'pu', tipo: 'PUBLICIDAD', x: 0, y: 0, w: 100, h: 100, z: 1, estilo: { fondo: '#000' }, props: {} };
  const vM = { id: 'vista-m', fondo: { tipo: 'COLOR', color: '#000' }, bloques: [fijo] };
  await pedir('pantalla', { diseno: dis([vM], [{ vista_id: 'vista-m', duracion_seg: 300 }]), piezas: [piezaYt, roto, video, piezaTxt] });
  p = await abrir('/tv/?pantalla=SALA1');
  ok('mp4 reproducido hasta terminar (VP9 en mp4; este Chromium no trae H.264)', (await hasta(async () => (await pedir('estado')).emisiones.some(x => x.media_id === 'p-mp4'), 25000)) === true, (await pedir('estado')).emisiones);
  est = await pedir('estado');
  ok('mp4 roto: se salta sin emisión', !est.emisiones.some(x => x.media_id === 'p-roto'), est.emisiones);
  ok('YouTube: se salta sin emisión', !est.emisiones.some(x => x.media_id === 'p-yt'), est.emisiones);
  const lm = await hasta(async () => { const e = await pedir('estado'); const u = e.latidos[e.latidos.length - 1]; return u && u.media_faltante >= 1 ? u : null; }, 22000);
  ok('media_faltante cuenta el roto y ultimo_error nombra YOUTUBE', !!lm && lm.media_faltante === 1 && /YOUTUBE/.test(lm.ultimo_error), lm);
  await cerrar(p);
  await pedir('reiniciar');
  await pedir('pantalla', { diseno: dis([vM], [{ vista_id: 'vista-m', duracion_seg: 300 }]), piezas: [video, piezaTxt] });
  p = await abrir('/tv/?pantalla=SALA1', { init: 'HTMLMediaElement.prototype.canPlayType = function () { return ""; };' });
  ok('sin soporte en canPlayType: salta el video', (await hasta(async () => (await p.locator('video').count()) === 0 && /Aviso de prueba/.test(await texto(p, 'pu')), 6000)) === true);
  await cerrar(p);
  await pedir('reiniciar');
  // Turnos con HTML: se pintan como texto.
  p = await abrir('/tv/?pantalla=SALA1');
  await hasta(async () => (await attr(p)) === 'plantilla', 5000);
  await dormir(3200);
  await pedir('llamar', { codigo: '<img src=x onerror=window.__xss=1>' });
  await hasta(async () => /<img/.test(await texto(p, 'p-turno')), 6000);
  ok('datos con HTML se escapan', (await p.locator('[data-bloque="p-turno"] img').count()) === 0);
  await cerrar(p);

  await navegador.close(); await navegadorNormal.close();
  await apagar();
}

principal().catch(e => { console.error('ERROR DE LA PRUEBA:', e); const r = resultados[seccion] = resultados[seccion] || { pasa: 0, falla: 0 }; r.falla++; }).then(async () => {
  try { if (servidor) servidor.kill(); } catch (e) {}
  console.log('\n=== RESUMEN ===');
  let P = 0, F = 0;
  for (const s of Object.keys(resultados)) { const r = resultados[s]; P += r.pasa; F += r.falla; console.log(s + ': ' + r.pasa + ' pasaron, ' + r.falla + ' fallaron'); }
  console.log('TOTAL: ' + P + ' pasaron, ' + F + ' fallaron');
  console.log('Aviso: Chromium con APIs borradas emula, no prueba, un televisor viejo.');
  process.exit(F ? 1 : 0);
});
