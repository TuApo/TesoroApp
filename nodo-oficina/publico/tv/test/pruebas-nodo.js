// Pasada de /tv contra el NODO REAL (arrancarNodo + simulador de nube, vía test/ayuda.js del nodo).
// Mismo motor HTTP y SQLite que la línea de comandos; la nube sigue siendo simulada.
// OJO: Chromium con APIs borradas EMULA un TV viejo; no prueba un TV viejo real.
'use strict';
const path = require('path');
const { chromium } = require('playwright');
const { montar, aIsla, K, IDS } = require(path.join(__dirname, '..', '..', '..', 'test', 'ayuda.js'));

const PUERTO = 28788, ORIGEN = 'http://127.0.0.1:' + PUERTO, PUB = '/api/v1/public/turnos', OPS = '/api/v1/turnos';
const OPC = { puerto: PUERTO, host: '127.0.0.1', latidoMs: 1000, cambiosMs: 500 };
let pasa = 0, falla = 0;
function ok(n, c, d) { if (c) pasa++; else falla++; console.log('  ' + (c ? 'PASA ' : 'FALLA') + ' ' + n + (d !== undefined && !c ? ' → ' + JSON.stringify(d).slice(0, 900) : '')); }
const dormir = ms => new Promise(r => setTimeout(r, ms));
async function hasta(fn, ms) { const t = Date.now() + ms; let v; while (Date.now() < t) { v = await fn().catch(() => false); if (v) return v; await dormir(150); } return v; }
// page.evaluate de Playwright necesita Map en el mundo principal: con las APIs borradas no se puede usar.
// Por eso el estado se lee de atributos de <html> y con locators, que corren en el mundo aislado.
const NOMBRES = ["fetch","Promise","EventSource","Map","Set","Symbol","Proxy","ResizeObserver","requestAnimationFrame","WebSocket"];
const BORRAR = 'var __n = ' + JSON.stringify(NOMBRES) + '; for (var __i = 0; __i < __n.length; __i++) { try { delete window[__n[__i]]; window[__n[__i]] = undefined; } catch (e) {} } window.__mm("data-vivas", __n.filter(function (x) { return typeof window[x] !== "undefined"; }).join(","));';
const OBSERVAR = `(function () { var m = {}; window.__mm = function (k, v) { m[k] = v; var d = document.documentElement; if (d) { d.setAttribute(k, v); } }; document.addEventListener('DOMContentLoaded', function () { for (var k in m) { document.documentElement.setAttribute(k, m[k]); } }); window.__mm('data-carga', String(Math.random())); window.__mm('data-sonidos', '[]'); var p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { var s = this.currentSrc || this.src; var a = this; a.addEventListener('playing', function f() { a.removeEventListener('playing', f); var l = JSON.parse(m['data-sonidos']); l.push(s); window.__mm('data-sonidos', JSON.stringify(l)); }); return p.apply(this, arguments); }; })();`;

async function abrir(nav, ruta) {
  const ctx = await nav.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  p.errores = []; p.csp = []; p.emisiones = 0; p.fallidas = [];
  p.on('pageerror', e => p.errores.push(e.message));
  p.on('console', c => { if (/Content Security Policy/i.test(c.text())) p.csp.push(c.text()); });
  p.on('response', r => {
    if (/\/emision$/.test(r.url()) && r.status() < 300) p.emisiones++;
    if (r.status() >= 400 && /\/tv\//.test(r.url())) p.fallidas.push(r.url());
  });
  await p.addInitScript(OBSERVAR);
  await p.addInitScript(BORRAR);
  await p.goto(ORIGEN + ruta);
  return p;
}
const vista = p => p.locator('#tv-lienzo').getAttribute('data-vista');
const codigoEmp = async p => ((await p.locator('.emp__codigo').count()) ? p.locator('.emp__codigo').innerText() : '');
const carga = p => p.locator('html').getAttribute('data-carga');
const campanas = async p => JSON.parse((await p.locator('html').getAttribute('data-sonidos')) || '[]').filter(s => /campana\.wav/.test(s)).length;
const lienzo = p => p.locator('#tv-lienzo').innerText();

async function principal() {
  let m = await montar({ conTimers: true, opciones: OPC });
  console.log('Nodo real arriba en ' + m.nodo.url + ', driver ' + m.nodo.driver);
  const nav = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

  console.log('\n(N1) emparejar y mostrar, modo NUBE');
  let p = await abrir(nav, '/tv');
  ok('/tv sin barra carga en el nodo', /\/tv\/?$/.test(p.url()), p.url());
  const cod = await hasta(async () => (await codigoEmp(p)), 7000);
  ok('el nodo da código de 6 caracteres', /^[A-HJ-NP-Z2-9]{6}$/.test(cod || ''), cod);
  const r = await m.cliente.post(OPS + '/reproductores/asignar', { codigo_emparejamiento: cod, pantalla_id: IDS.pantalla });
  ok('asignar responde 200', r.status === 200, r);
  ok('el TV pasa a reproducir', await hasta(async () => !(await p.locator('#tv-emparejar').isVisible()), 7000) === true);
  await dormir(800);
  const datos = (await m.cliente.get(PUB + '/pantalla/TV-SALA')).json;
  console.log('  JSON del nodo: claves=' + Object.keys(datos).join(',') + '; diseno=' + (datos.diseno ? 'sí' : 'no') + '; piezas=' + (datos.piezas || []).length);
  ok('diseno sin guion ({origen:NINGUNO}) cae en la plantilla', (await vista(p)) === 'plantilla', await vista(p));
  ok('muestra la oficina del nodo', await hasta(async () => new RegExp(datos.oficina_nombre, 'i').test(await lienzo(p)), 2000) === true, await lienzo(p));
  await p.screenshot({ path: path.join(__dirname, 'capturas', '09-nodo-real.png') });

  console.log('\n(N2) latido, monitor y comandos');
  await hasta(async () => { const e = await m.nodo.monitor(); return JSON.stringify(e).indexOf('TV_VIEJO') >= 0; }, 22000);
  const mon = await m.nodo.monitor();
  console.log('  monitor: ' + JSON.stringify(mon).slice(0, 700));
  ok('el monitor ve el TV_VIEJO en línea', /TV_VIEJO/.test(JSON.stringify(mon)) && /EN_LINEA|SIN_AUDIO|ERROR/.test(JSON.stringify(mon)), mon);
  const c = await m.cliente.post(OPS + '/pantallas/' + IDS.pantalla + '/comando', { comando: 'identificar' });
  ok('comando encolado (202)', c.status === 202, c);
  ok('identificar aparece', await hasta(() => p.locator('#tv-identificar').isVisible(), 6000) === true);
  ok('muestra un nombre', (await p.locator('#tv-identificar').innerText()).trim().length > 0);
  ok('el acuse vacía la cola de comandos del nodo', await hasta(async () => (await m.cliente.get(PUB + '/pantalla/TV-SALA/comandos')).json.comandos.length === 0, 6000) === true);

  console.log('\n(N3) pasa a ISLA con el TV abierto, llamado real');
  const carga3 = await carga(p);
  await aIsla(m);
  await dormir(3500);
  ok('ISLA: el TV no se recarga', (await carga(p)) === carga3);
  ok('ISLA: sin aviso de sin conexión, porque el nodo responde', !(await p.locator('#tv-aviso').isVisible()));
  const k = await K(m.cliente, 'tv1');
  ok('kiosco saca turno', !!(k.json && k.json.turno_id), k);
  await m.cliente.post(OPS + '/atencion/abrir', { punto_id: IDS.punto1 });
  const ll = await m.cliente.post(OPS + '/atencion/llamar', { punto_id: IDS.punto1, turno_id: k.json.turno_id });
  ok('el asesor llama', ll.status < 300, ll);
  ok('el TV muestra A-501', await hasta(async () => /A-501/.test(await lienzo(p)), 6000) === true, await lienzo(p));
  ok('la campana suena', await hasta(async () => (await campanas(p)) === 1, 3000) === true);
  await p.reload();
  await dormir(4500);
  ok('tras recargar no canta lo ya en curso', (await campanas(p)) === 0);
  ok('tras recargar sigue mostrando A-501', /A-501/.test(await lienzo(p)));

  console.log('\n(N4) nodo apagado y vuelta');
  const carga4 = await carga(p);
  await m.nodo.detener();
  ok('aviso «sin conexión»', await hasta(() => p.locator('#tv-aviso').isVisible(), 18000) === true);
  await dormir(700);
  ok('cola vacía', !/A-501/.test(await lienzo(p)), await lienzo(p));
  m = await montar({ sim: m.sim, dirDatos: m.dir, conTimers: true, opciones: OPC });
  ok('vuelve sola sin recargar', await hasta(async () => !(await p.locator('#tv-aviso').isVisible()) && /A-501/.test(await lienzo(p)), 14000) === true);
  ok('sin recargar la página', (await carga(p)) === carga4);
  ok('el regreso no vuelve a cantar', (await campanas(p)) === 0);
  ok('sin errores de JS', p.errores.length === 0, p.errores);
  ok('sin violaciones de la CSP de /tv', p.csp.length === 0, p.csp);
  ok('sin assets de /tv en 4xx', p.fallidas.length === 0, p.fallidas);
  await p.context().close();

  console.log('\n(N5) 404 y ?completo');
  p = await abrir(nav, '/tv/?pantalla=NO-EXISTE');
  ok('3 × 404 reales del nodo vuelven a emparejar', await hasta(() => p.locator('#tv-emparejar').isVisible(), 15000) === true);
  ok('y piden código', await hasta(async () => /^[A-HJ-NP-Z2-9]{6}$/.test((await codigoEmp(p))), 6000) === true);
  await p.context().close();
  p = await abrir(nav, '/tv/?pantalla=TV-SALA&completo=1');
  await dormir(3000);
  ok('?completo=1 sin bundle Angular se queda en ES5', /\/tv\//.test(p.url()), p.url());
  await p.context().close();

  await nav.close();
  await m.nodo.detener();
  await m.sim.detener();
}
principal().catch(e => { console.error('ERROR DE LA PRUEBA:', e); falla++; }).then(() => {
  console.log('\n=== RESUMEN NODO REAL ===\nTOTAL: ' + pasa + ' pasaron, ' + falla + ' fallaron');
  console.log('Aviso: nube simulada; Chromium con APIs borradas emula, no prueba, un televisor viejo.');
  process.exit(falla ? 1 : 0);
});
