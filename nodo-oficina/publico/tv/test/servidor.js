// Servidor mínimo que imita al nodo para las pruebas de /tv. Sin dependencias.
// Uso: node servidor.js <puerto>. Control de la prueba en /__c/* (POST con JSON). Apagado: POST /__c/apagar.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const PUERTO = Number(process.argv[2] || 28787);
const RAIZ = path.join(__dirname, '..');
const API = '/api/v1/public/turnos';
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.png': 'image/png', '.svg': 'image/svg+xml' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="#9BD441"/><text x="80" y="55" font-size="28" text-anchor="middle" fill="#0B1020">LOGO</text></svg>';

function nuevo() {
  return { pantalla: { oficina_nombre: 'Oficina de prueba', nombre: 'TV Sala 1', sonido: true, en_curso: [], en_espera: [], piezas: [], avisos: [], diseno: null },
    reproductores: {}, forzar404: false, forzar500: false, completoResponde: false, comandos: [], latidos: [], emisiones: [], emparejar: [], peticiones: {} };
}
let e = nuevo(), serie = 0;
function codigoNuevo() { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c = ''; for (let i = 0; i < 6; i++) c += a[Math.floor(Math.random() * a.length)]; return c; }
function json(res, estado, o) { res.writeHead(estado, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); }
function cuerpo(req) { return new Promise(ok => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (x) { ok({}); } }); }); }

function control(ruta, d, res, srv) {
  switch (ruta) {
    case 'reiniciar': e = nuevo(); return json(res, 200, { ok: true });
    case 'pantalla': Object.assign(e.pantalla, d); return json(res, 200, { ok: true });
    case 'asignar': {
      const r = Object.values(e.reproductores).find(x => x.codigo === d.codigo_emparejamiento);
      if (!r) return json(res, 404, { error: 'codigo' });
      r.pantalla = d.codigo_pantalla; r.nombre = d.nombre || null; return json(res, 200, { ok: true });
    }
    case 'desasignar': Object.values(e.reproductores).forEach(r => { r.pantalla = null; }); return json(res, 200, { ok: true });
    case 'llamar': {
      const t = Object.assign({ id: 't' + (++serie), codigo: 'A-' + (100 + serie), estado: 'LLAMADO', punto_nombre: 'Módulo 3', area_nombre: 'Caja', llamadas: 1 }, d);
      e.pantalla.en_curso.unshift(t); return json(res, 200, t);
    }
    case 'comando': { const c = Object.assign({ id: 'c' + (++serie), args: {} }, d); e.comandos.push(c); return json(res, 200, c); }
    case '404': e.forzar404 = !!d.activo; return json(res, 200, { ok: true });
    case '500': e.forzar500 = !!d.activo; return json(res, 200, { ok: true });
    case 'completo': e.completoResponde = !!d.activo; return json(res, 200, { ok: true });
    case 'estado': return json(res, 200, { latidos: e.latidos, emisiones: e.emisiones, emparejar: e.emparejar, comandos: e.comandos, reproductores: e.reproductores, peticiones: e.peticiones, acusados: e.acusados || [] });
    case 'apagar': json(res, 200, { ok: true }); return setTimeout(() => { srv.close(); process.exit(0); }, 20);
    default: return json(res, 404, {});
  }
}

const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  e.peticiones[p] = (e.peticiones[p] || 0) + 1;
  if (p.indexOf('/__c/') === 0) return control(p.slice(5), await cuerpo(req), res, srv);
  if (p === API + '/reproductores/emparejar' && req.method === 'POST') {
    const d = await cuerpo(req); e.emparejar.push(d);
    const r = e.reproductores[d.reproductor_id] || (e.reproductores[d.reproductor_id] = { codigo: codigoNuevo(), pantalla: null, nombre: null });
    return json(res, 200, r.pantalla
      ? { estado: 'ASIGNADO', codigo_emparejamiento: null, codigo_pantalla: r.pantalla, nombre_pantalla: r.nombre }
      : { estado: 'PENDIENTE', codigo_emparejamiento: r.codigo, codigo_pantalla: null, nombre_pantalla: null });
  }
  let m = /^\/api\/v1\/public\/turnos\/pantalla\/([^/]+)(?:\/(latido|emision|comandos))?$/.exec(p);
  if (m) {
    if (e.forzar500) return json(res, 500, {});
    if (e.forzar404) return json(res, 404, { error: 'no existe' });
    if (m[2] === 'latido') { const d = await cuerpo(req); d._t = Date.now(); e.latidos.push(d); (d.comandos_ok || []).forEach(id => { e.comandos = e.comandos.filter(c => { if (c.id === id) { (e.acusados = e.acusados || []).push(id); return false; } return true; }); }); return json(res, 200, {}); }
    if (m[2] === 'emision') { e.emisiones.push(await cuerpo(req)); return json(res, 200, {}); }
    if (m[2] === 'comandos') return json(res, 200, { comandos: e.comandos });
    return json(res, 200, e.pantalla);
  }
  if (p === '/pantalla-prueba.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG); }
  if (p === '/logo-prueba.svg') { res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); return res.end(SVG); }
  if (p === '/video-roto.mp4') { res.writeHead(200, { 'Content-Type': 'video/mp4' }); return res.end('esto no es un video'); }
  if (p === '/video-prueba.mp4') { res.writeHead(200, { 'Content-Type': 'video/mp4' }); return res.end(fs.readFileSync(path.join(__dirname, 'prueba-vp9.mp4'))); }
  if (p.indexOf('/pantalla/') === 0) {
    if (!e.completoResponde) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><title>Angular</title><p id="angular">Angular</p>');
  }
  // Estáticos: /tv y /tv/* como pide §6.5.
  if (p === '/tv' || p === '/tv/' || p.indexOf('/tv/') === 0) {
    const rel = p === '/tv' || p === '/tv/' ? 'index.html' : p.slice(4);
    const f = path.normalize(path.join(RAIZ, rel));
    if (f.indexOf(RAIZ) !== 0 || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    return res.end(fs.readFileSync(f));
  }
  res.writeHead(404); res.end();
});
srv.listen(PUERTO, '127.0.0.1');
