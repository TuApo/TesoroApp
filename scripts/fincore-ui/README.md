# Recorrido de Contabilidad en navegador real

`recorrido.mjs` abre cada ruta de `contabilidad.routes.ts` en Chromium headless y mide, por ancho y tema:
scroll horizontal del documento, del wrapper y del contenido, elementos recortados, HTTP ≥ 400, errores de consola,
textos sospechosos («undefined», «NaN», «No hay conexión»…) y contraste. Escribe `informe.json` e `informe.md`.

Nunca toca producción: `/api/v1/fincore` va al canario, el resto de la plataforma se simula, las escrituras se bloquean
(salvo `--escribir`) y cualquier otra salida a la red se aborta.

## Requisitos

1. Un `ms-fincore` canario en `127.0.0.1:18131` con una llave JWT aleatoria y una base `*_it`
   (ver `ms-fincore/tools/demo/instancia.sh`; nunca `db_fincore`).
2. El front compilado con la configuración `development` (`apiUrl` = `http://127.0.0.1:4545`, que el recorrido intercepta).

## Uso

```bash
docker run --rm --init --network host -u $(id -u):$(id -g) -e HOME=/tmp \
  -e PW_RESOLVER=$PWD/node_modules/x.js \
  -v /var/www/produccion:/var/www/produccion -v "$SALIDA":"$SALIDA" -w "$PWD" \
  mcr.microsoft.com/playwright:v1.63.0-noble \
  node scripts/fincore-ui/recorrido.mjs --dist="$DIST" --salida="$SALIDA" \
  --secreto="$CANARIO/jwt.secret" \
  --chrome=/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell \
  --routes=src/app/features/dashboard/submodule/contabilidad/contabilidad.routes.ts
```

Opciones: `--anchos=1920,1440,1280,1024,768,390`, `--temas=light,dark`, `--solo=ruta1,ruta2`,
`--capturas=ruta1,ruta2` (o `*`), `--empresa=DEMO_PRUEBAS`, `--fecha=2026-10-20T12:00:00-05:00`.
