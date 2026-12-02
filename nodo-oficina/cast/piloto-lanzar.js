#!/usr/bin/env node
'use strict';
/*
 * EXPERIMENTAL. Solo para PILOTO-CHROMECAST.md; el nodo no lo usa.
 * Uso: node piloto-lanzar.js <APP_ID> <IP_CHROMECAST> "http://<ip-nodo>:8787/tv/?pantalla=<codigo>"
 * Imprime cada evento con hora. Ctrl-C ejecuta detener().
 */
const { crearCast } = require('./index');

const [appId, ip, urlPantalla] = process.argv.slice(2);
if (!appId || !ip || !urlPantalla) {
  console.error('Uso: node piloto-lanzar.js <APP_ID> <IP_CHROMECAST> <URL_TV>');
  process.exit(2);
}
const marca = (...a) => console.log(new Date().toISOString(), ...a);
const cast = crearCast({ appId });
for (const ev of ['estado', 'activo', 'reconectando', 'desplazado']) cast.on(ev, (d) => marca(ev, JSON.stringify(d)));
cast.on('error', (e) => marca('error', e.codigo, e.message));

process.on('SIGINT', async () => {
  await cast.detener();
  marca('detenido');
  process.exit(0);
});
setInterval(() => marca('resumen', JSON.stringify(cast.estado())), 60000);

const inicio = Date.now();
cast.lanzar({ ip, urlPantalla }).then(
  (r) => marca(`primer arranque ${Date.now() - inicio} ms`, JSON.stringify(r)),
  (e) => marca('primer intento falló, sigue reintentando:', e.codigo),
);
