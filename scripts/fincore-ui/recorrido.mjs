#!/usr/bin/env node
/**
 * Recorrido de Contabilidad en un navegador real (Chromium headless), ruta por ancho y por tema.
 * Sirve el front compilado, manda /api/v1/fincore a un ms-fincore CANARIO y simula el resto de la
 * plataforma. Bloquea cualquier otra salida a la red: nunca toca producción. Ver README.md.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(process.env.PW_RESOLVER || import.meta.url);
const { chromium } = require('playwright-core');

const args = Object.fromEntries(process.argv.slice(2).map(a => { const m = a.match(/^--([^=]+)=?(.*)$/); return [m[1], m[2] || '1']; }));
const DIST = args.dist; const SALIDA = args.salida; const CANARIO = args.canario || 'http://127.0.0.1:18131';
const SECRETO = fs.readFileSync(args.secreto, 'utf8').trim();
const API = args.api || 'http://127.0.0.1:4545';
const PUERTO = Number(args.puerto || 4611);
const ANCHOS = (args.anchos || '1920,1440,1280,1024,768,390').split(',').map(Number);
const TEMAS = (args.temas || 'light,dark').split(',');
const FECHA = args.fecha || '2026-10-20T12:00:00-05:00';
const EMPRESA = args.empresa || 'DEMO_PRUEBAS';
const SOLO = args.solo ? new Set(args.solo.split(',')) : null;
const CAPTURAS = args.capturas ? new Set(args.capturas.split(',')) : new Set();
const RUTAS_ARCHIVO = args.rutas;
fs.mkdirSync(SALIDA, { recursive: true });

// ── JWT de prueba, firmado con la llave aleatoria del canario ─────────────────────────────
const b64 = b => Buffer.from(b).toString('base64url');
function token() {
  const ahora = Math.floor(Date.parse(FECHA) / 1000);
  const real = Math.floor(Date.now() / 1000);
  const cab = { alg: 'HS512', typ: 'JWT', kid: 'demo' };
  const cla = { sub: '11111111-2222-4333-8444-555555555555', iss: 'tuapo-platform', iat: Math.min(ahora, real), nbf: Math.min(ahora, real), exp: Math.max(ahora, real) + 86400 * 30,
    typ: 'access', jti: crypto.randomUUID(), email: 'recorrido@example.com', doc: '1099999999', nombre: 'Recorrido UI', rol: args.rol || 'ADMIN', roles: [args.rol || 'ADMIN'], perms: [] };
  const base = b64(JSON.stringify(cab)) + '.' + b64(JSON.stringify(cla));
  return base + '.' + crypto.createHmac('sha512', SECRETO).update(base).digest('base64url');
}
const JWT = token();
const USUARIO = { id: 1, numero_de_documento: '1099999999', documento: '1099999999', nombre: 'Recorrido UI', primer_nombre: 'Recorrido', primer_apellido: 'UI', correo_electronico: 'recorrido@example.com',
  rol: { nombre: args.rol || 'ADMIN' }, roles: [args.rol || 'ADMIN'], sede: { nombre: 'Prueba' }, sedes: [], debe_cambiar_password: false,
  permisos_tree: [{ id: 'contab', nombre: 'Contabilidad', ruta: '/dashboard/contabilidad', icono: 'account_balance', leer: true, acciones: ['LEER'], permisos: ['LEER'], hijos: [] }] };

// ── Servidor estático con repliegue SPA ───────────────────────────────────────────────────
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/json', '.map': 'application/json' };
const raiz = fs.existsSync(path.join(DIST, 'browser')) ? path.join(DIST, 'browser') : DIST;
function indice() {
  const f = ['index.html', 'index.csr.html'].map(n => path.join(raiz, n)).find(fs.existsSync);
  return fs.readFileSync(f, 'utf8').replace('<base href="./">', '<base href="/">');
}
const INDICE = indice();
const servidor = http.createServer((req, res) => {
  const p = path.join(raiz, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (p.startsWith(raiz) && fs.existsSync(p) && fs.statSync(p).isFile()) {
    res.writeHead(200, { 'content-type': TIPOS[path.extname(p)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(p).pipe(res);
  } else { res.writeHead(200, { 'content-type': TIPOS['.html'] }); res.end(INDICE); }
});
await new Promise(r => servidor.listen(PUERTO, '127.0.0.1', r));
const ORIGEN = `http://127.0.0.1:${PUERTO}`;

// ── Rutas y datos de ejemplo del canario ──────────────────────────────────────────────────
async function llamar(ruta, empresa) {
  const r = await fetch(`${CANARIO}/api/v1/fincore${ruta}`, { headers: { Authorization: 'Bearer ' + JWT, ...(empresa ? { 'X-Fincore-Empresa': empresa } : {}) } });
  if (!r.ok) throw new Error(`${ruta} -> ${r.status}`);
  return r.json();
}
const empresas = await llamar('/empresas');
const lista = Array.isArray(empresas) ? empresas : (empresas.filas ?? empresas.empresas);
const empresa = lista.find(e => e.codigo === EMPRESA) ?? lista[0];
console.log('empresa', empresa.codigo, empresa.id);

function rutasDeModulo() {
  const fuente = fs.readFileSync(args.routes, 'utf8');
  return [...fuente.matchAll(/path:\s*'([^']+)'/g)].map(m => m[1]).filter(r => r !== '');
}
async function resolverParametros(rutas) {
  const ejemplos = {};
  try { const c = await llamar('/comprobantes?limite=3', empresa.id); ejemplos.comprobante = (c.filas ?? c)[0]?.id; } catch (e) { console.log('sin comprobante', e.message); }
  try { const f = await llamar('/facturacion/documentos?limite=3', empresa.id); ejemplos.factura = (f.filas ?? f.items ?? f)[0]?.id; } catch (e) { console.log('sin factura', e.message); }
  return rutas.map(r => r.replace(/^comprobantes\/:id/, m => ejemplos.comprobante ? `comprobantes/${ejemplos.comprobante}` : m)
                       .replace(/^facturacion\/documentos\/:id/, m => ejemplos.factura ? `facturacion/documentos/${ejemplos.factura}` : m));
}
const RUTAS = RUTAS_ARCHIVO ? JSON.parse(fs.readFileSync(RUTAS_ARCHIVO, 'utf8')) : await resolverParametros(rutasDeModulo());
const aRecorrer = RUTAS.filter(r => !SOLO || SOLO.has(r) || [...SOLO].some(s => r.startsWith(s + '/')));

// ── Medición dentro de la página ──────────────────────────────────────────────────────────
function medir() {
  const sel = el => { const c = (typeof el.className === 'string' ? el.className : '').split(/\s+/).filter(x => x && !x.startsWith('ng-') && !x.startsWith('mat-mdc')).slice(0, 2).join('.'); return el.tagName.toLowerCase() + (c ? '.' + c : ''); };
  const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const doc = document.scrollingElement;
  const wrap = document.querySelector('.dashboard-page-wrapper');
  const cont = document.querySelector('.fin-contenido');
  const rail = document.querySelector('.fin-rail');
  const out = { docX: doc.scrollWidth - doc.clientWidth, docY: doc.scrollHeight - doc.clientHeight, wrapX: wrap ? wrap.scrollWidth - wrap.clientWidth : -1, wrapScroll: wrap ? wrap.scrollLeft : 0, contX: cont ? cont.scrollWidth - cont.clientWidth : -1, recortes: [], railIzq: null };
  const menu = document.getElementById('app-sidebar')?.getBoundingClientRect();
  if (rail && vis(rail)) { const r = rail.getBoundingClientRect(); out.railIzq = Math.round(r.left - (getComputedStyle(document.documentElement).getPropertyValue('--app-menu-w') ? parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-menu-w')) : 0)); }
  if (cont) {
    const limite = cont.getBoundingClientRect();
    const scrollerX = el => { for (let p = el.parentElement; p && p !== cont; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true; } return false; };
    const malos = [];
    for (const el of cont.querySelectorAll('*')) {
      if (malos.length > 40) break;
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      if ((r.right > limite.right + 1 || r.left < limite.left - 1) && !scrollerX(el) && getComputedStyle(el).position !== 'fixed') malos.push(el);
    }
    // solo los más externos
    out.recortes = malos.filter(e => !malos.some(o => o !== e && o.contains(e))).slice(0, 4).map(e => { const r = e.getBoundingClientRect(); return `${sel(e)} [${Math.round(r.left)}..${Math.round(r.right)}]`; });
    // botones/controles apretados o recortados
  }
  return out;
}
function revisarContenido() {
  const cont = document.querySelector('.fin-contenido') || document.body;
  const texto = cont.innerText || '';
  const patrones = [/No hay conexi[oó]n[^\n]{0,60}/i, /\bundefined\b/, /\bNaN\b/, /\[object Object\]/, /Invalid Date/, /\bnull\b/];
  const hallazgos = [...new Set(patrones.flatMap(p => (texto.match(p) ? [texto.match(p)[0].trim()] : [])))];
  const errores = [...new Set([...cont.querySelectorAll('.fin-aviso--error, .fin-estado-vacio h3')].map(e => e.innerText.trim().slice(0, 140)))].slice(0, 5);
  const cargando = !!cont.querySelector('.fin-esqueleto, .fin-cargando');
  return { hallazgos, errores, cargando, largo: texto.length, h1: (cont.querySelector('h1')?.innerText || '').slice(0, 80) };
}
function contraste() {
  const cont = document.querySelector('.fin-contenido'); if (!cont) return { bajo: [], fondos: [] };
  const rgb = c => { const m = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
  const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c.r) + .7152 * f(c.g) + .0722 * f(c.b); };
  const fondo = el => { for (let p = el; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.backgroundImage !== 'none') return null; const c = rgb(s.backgroundColor); if (c.a > .95) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
  const bajo = new Map(); const fondos = new Map();
  const oscuro = document.documentElement.getAttribute('data-theme') === 'dark';
  for (const el of cont.querySelectorAll('*')) {
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || !el.getClientRects().length) continue;
    if (oscuro) { const b = rgb(s.backgroundColor); if (b.a > .9 && lum(b) > .6 && el.getBoundingClientRect().width > 40) fondos.set((el.className || el.tagName) + '', s.backgroundColor); }
    const propio = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!propio) continue;
    const bg = fondo(el); if (!bg) continue;
    const fg = rgb(s.color); if (fg.a < .5) continue;
    const a = lum(fg), b = lum(bg); const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    if (ratio < 3) bajo.set(((el.className && typeof el.className === 'string' ? el.className : el.tagName) + '').slice(0, 50), ratio.toFixed(1));
  }
  return { bajo: [...bajo].slice(0, 6), fondos: [...fondos].slice(0, 6) };
}

// ── Recorrido ─────────────────────────────────────────────────────────────────────────────
const navegador = await chromium.launch({ executablePath: args.chrome, headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
const ctx = await navegador.newContext({ viewport: { width: ANCHOS[0], height: 950 }, serviceWorkers: 'block', locale: 'es-CO', timezoneId: 'America/Bogota' });
await ctx.addInitScript(([t, u, e, tema]) => {
  try {
    localStorage.setItem('token', t); localStorage.setItem('user', JSON.stringify(u)); localStorage.setItem('fincore.empresa', e); localStorage.setItem('tuapo.ui.tema', tema);
    localStorage.setItem('offline.validado.' + u.documento, String(Date.now())); localStorage.setItem('tuapo.ui.acciones', '1');
  } catch {}
}, [JWT, USUARIO, empresa.id, 'claro']);

const MOCKS = [
  [/notificaciones?\/.*(unread|sin-leer|no-leidas)/i, { count: 3 }],
  [/turnos\/.*panel/, { casos: [] }],
  [/notificaciones?/i, []],
];
let enVuelo = 0; let actual = null;
await ctx.route('**/*', async route => {
  const req = route.request(); const url = new URL(req.url());
  if (url.origin === ORIGEN) return route.continue();
  if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
  const esFin = url.origin === API && url.pathname.startsWith('/api/v1/fincore');
  if (url.origin !== API) return route.abort();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
  if (!esFin) {
    if (req.method() !== 'GET') return route.fulfill({ status: 200, json: {}, headers: { 'access-control-allow-origin': '*' } });
    const m = MOCKS.find(([re]) => re.test(url.pathname));
    return route.fulfill({ status: 200, json: m ? m[1] : [], headers: { 'access-control-allow-origin': '*' } });
  }
  // Canario: solo lecturas salvo que se pida lo contrario (el recorrido no escribe).
  if (req.method() !== 'GET' && !args.escribir) { actual?.http.push({ m: req.method(), p: url.pathname, s: 'bloqueado-recorrido' }); return route.fulfill({ status: 200, json: {}, headers: { 'access-control-allow-origin': '*' } }); }
  enVuelo++;
  try {
    const hdr = { ...req.headers(), authorization: 'Bearer ' + JWT }; delete hdr.host; delete hdr.origin;
    const resp = await route.fetch({ url: CANARIO + url.pathname + url.search, headers: hdr, timeout: 60000 });
    const status = resp.status();
    if (status >= 400) { let msg = ''; try { msg = (await resp.text()).slice(0, 240); } catch {} actual?.http.push({ m: req.method(), p: url.pathname + url.search, s: status, msg }); }
    await route.fulfill({ response: resp, headers: { ...resp.headers(), 'access-control-allow-origin': '*', 'access-control-expose-headers': '*' } });
  } catch (e) { actual?.http.push({ m: req.method(), p: url.pathname, s: 'fallo', msg: String(e).slice(0, 200) }); try { await route.abort(); } catch {} } finally { enVuelo--; }
});

const page = await ctx.newPage();
// install y no setFixedTime: con el reloj fijo el debounceTime de rxjs nunca dispara.
await page.clock.install({ time: new Date(FECHA) });
page.on('pageerror', e => actual?.js.push(String(e.message).slice(0, 220)));
page.on('console', m => { if (m.type() === 'error') { const t = m.text(); if (!/Failed to load resource|net::ERR/.test(t)) actual?.js.push(t.slice(0, 220)); } });

async function esperarQuieto(maxMs = 12000) {
  const t0 = Date.now(); let quieto = 0;
  while (Date.now() - t0 < maxMs) {
    await page.waitForTimeout(120);
    quieto = enVuelo === 0 ? quieto + 120 : 0;
    if (quieto >= 500) return;
  }
}

await page.goto(`${ORIGEN}/#/dashboard/contabilidad/inicio`, { waitUntil: 'load' });
try { await page.waitForSelector('app-contabilidad-shell', { state: 'attached', timeout: 45000 }); }
catch { await page.screenshot({ path: path.join(SALIDA, 'fallo-arranque.png') }); console.log('NO ARRANCÓ', await page.evaluate(() => location.href + ' :: ' + document.body.innerText.slice(0, 300))); await navegador.close(); process.exit(1); }
await esperarQuieto(20000);

const informe = [];
for (const ruta of aRecorrer) {
  const fila = { ruta, http: [], js: [], anchos: {}, contenido: null, contraste: {} };
  actual = fila;
  if (ruta.includes(':')) { fila.saltada = 'sin datos de ejemplo'; informe.push(fila); continue; }
  await page.setViewportSize({ width: ANCHOS[0], height: 950 });
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await page.evaluate(r => { location.hash = '/dashboard/contabilidad/' + r; }, ruta);
  await page.waitForTimeout(150);
  await esperarQuieto();
  await page.waitForTimeout(250);
  fila.url = await page.evaluate(() => location.hash);
  fila.contenido = await page.evaluate(revisarContenido);
  for (const tema of TEMAS) {
    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light'), tema);
    for (const ancho of ANCHOS) {
      await page.setViewportSize({ width: ancho, height: 950 });
      await page.waitForTimeout(160);
      const m = await page.evaluate(medir);
      fila.anchos[`${ancho}-${tema}`] = m;
      if (CAPTURAS.has(ruta) || CAPTURAS.has('*')) await page.screenshot({ path: path.join(SALIDA, `${ruta.replace(/\W+/g, '_')}-${ancho}-${tema}.png`) });
    }
    await page.setViewportSize({ width: ANCHOS[1] ?? ANCHOS[0], height: 950 });
    await page.waitForTimeout(100);
    fila.contraste[tema] = await page.evaluate(contraste);
  }
  // Pestañas de la pantalla: cada una carga y pinta otra cosa.
  if (args.pestanas) {
    fila.pestanas = [];
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    const SELECTOR = '.fin-contenido :is(button[role=tab], a[role=tab], button[class*="pestana"], .mat-mdc-tab)';
    const n = Math.min(await page.locator(SELECTOR).count(), 16);
    for (let i = 0; i < n; i++) {
      const b = page.locator(SELECTOR).nth(i);
      let nombre = ''; try { nombre = (await b.innerText({ timeout: 800 })).replace(/\s+/g, ' ').trim().slice(0, 40); await b.click({ timeout: 1500 }); } catch { continue; }
      await page.waitForTimeout(120); await esperarQuieto(9000); await page.waitForTimeout(150);
      const reg = { nombre, anchos: {} };
      for (const w of [1440, 390]) { await page.setViewportSize({ width: w, height: 950 }); await page.waitForTimeout(160); reg.anchos[w] = await page.evaluate(medir); }
      await page.setViewportSize({ width: 1440, height: 950 });
      reg.contenido = await page.evaluate(revisarContenido);
      if (args.capturasPestanas) await page.screenshot({ path: path.join(SALIDA, `${ruta.replace(/\W+/g, '_')}__${i}.png`) });
      fila.pestanas.push(reg);
    }
  }
  fila.js = [...new Set(fila.js)].slice(0, 6);
  informe.push(fila);
  const peor = Object.entries(fila.anchos).filter(([, m]) => m.docX > 0 || m.wrapX > 1 || m.contX > 1 || m.recortes.length);
  console.log(`${ruta} http=${fila.http.length} js=${fila.js.length} overflow=${peor.length} ${fila.contenido.hallazgos.join('|')} ${fila.contenido.errores.join('|').slice(0, 100)}`);
  fs.writeFileSync(path.join(SALIDA, 'informe.json'), JSON.stringify(informe, null, 1));
}
await page.screenshot({ path: path.join(SALIDA, 'ultima.png') });
actual = null;

// ── Informe legible ───────────────────────────────────────────────────────────────────────
const lineas = ['# Recorrido de Contabilidad', '', `Generado con front \`${DIST}\`. Empresa ${empresa.codigo}. Fecha simulada ${FECHA}.`, '', '| Ruta | ' + ANCHOS.join(' | ') + ' | HTTP ≥400 | Contenido / errores |', '|---|' + ANCHOS.map(() => '---').join('|') + '|---|---|'];
for (const f of informe) {
  if (f.saltada) { lineas.push(`| ${f.ruta} | ${ANCHOS.map(() => '—').join(' | ')} | | ${f.saltada} |`); continue; }
  const celdas = ANCHOS.map(a => {
    const ms = TEMAS.map(t => f.anchos[`${a}-${t}`]).filter(Boolean); const m = ms[0];
    const pb = [m.docX > 0 && `doc+${m.docX}`, m.wrapX > 1 && `wrap+${m.wrapX}`, m.contX > 1 && `cont+${m.contX}`, m.recortes.length && `recorte:${m.recortes[0]}`].filter(Boolean);
    return pb.length ? '⚠ ' + pb.join(' ') : 'ok';
  });
  const hs = f.http.map(h => `${h.m} ${h.p.replace('/api/v1/fincore', '').slice(0, 40)} → ${h.s}`).slice(0, 3).join('<br>');
  const ct = [...f.contenido.hallazgos, ...f.contenido.errores, ...f.js.slice(0, 1).map(j => 'JS: ' + j.slice(0, 80))].join('; ').replaceAll('|', '/');
  lineas.push(`| ${f.ruta} | ${celdas.join(' | ')} | ${hs} | ${ct} |`);
}
fs.writeFileSync(path.join(SALIDA, 'informe.md'), lineas.join('\n') + '\n');
await navegador.close(); servidor.close();
console.log('FIN', informe.length);
process.exit(0);
