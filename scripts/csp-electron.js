#!/usr/bin/env node
// Abre el puerto del Nodo de Oficina en la CSP SOLO del build de Electron (plan de nodo §5). La web
// comparte src/index.html y no cambia. Se ejecuta después de `ng run Tesoreria:build-electron`.
// Falla con código 1 si no puede aplicarlo: un parche que no entra dejaría la app sin nodo, en silencio.
// Uso: node scripts/csp-electron.js [ruta/index.html]
const fs = require('fs');
const path = require('path');

const FUENTE = 'http://*:8787';
const DIRECTIVAS = ['connect-src', 'media-src', 'img-src'];
const META = /(<meta\b[^>]*\bhttp-equiv\s*=\s*["']Content-Security-Policy["'][^>]*\bcontent\s*=\s*")([^"]*)(")/gi;

function parchear(html) {
  const sinComentarios = html.replace(/<!--[\s\S]*?-->/g, (c) => ' '.repeat(c.length));
  const metas = [...sinComentarios.matchAll(META)];
  if (metas.length !== 1) {
    throw new Error(`Se esperaba una meta Content-Security-Policy y hay ${metas.length}`);
  }
  const m = metas[0];
  let csp = m[2];
  for (const directiva of DIRECTIVAS) {
    const re = new RegExp(`(^|;)(\\s*)${directiva}(\\s[^;]*)?(?=;|$)`);
    const d = re.exec(csp);
    if (!d) throw new Error(`La CSP no tiene la directiva ${directiva}`);
    const valores = (d[3] || '').trim().split(/\s+/);
    if (valores.includes(FUENTE)) continue;
    csp = csp.replace(re, `$1$2${directiva} ${[...valores.filter(Boolean), FUENTE].join(' ')}`);
  }
  const inicio = m.index + m[1].length;
  return html.slice(0, inicio) + csp + html.slice(inicio + m[2].length);
}

if (require.main === module) {
  const ruta = path.resolve(process.argv[2] || 'dist/tesoreria/browser/index.html');
  try {
    fs.writeFileSync(ruta, parchear(fs.readFileSync(ruta, 'utf8')));
    console.log(`[csp-electron] ${FUENTE} admitido en ${DIRECTIVAS.join(', ')}: ${ruta}`);
  } catch (e) {
    console.error(`[csp-electron] ERROR en ${ruta}: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { parchear, FUENTE, DIRECTIVAS };
