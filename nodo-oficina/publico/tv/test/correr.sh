#!/bin/sh
# Corre las pruebas en un contenedor efímero SIN red externa (--network none): servidor, nodo y Chromium
# hablan por el localhost del contenedor, sin tocar puertos del host de producción.
# Uso: ./correr.sh [pruebas.js|pruebas-nodo.js]
set -eu
TV="$(cd "$(dirname "$0")/.." && pwd)"
APP="$(cd "$TV/../../.." && pwd)"
ARCH="${1:-pruebas.js}"
exec flock /var/tmp/tuapo-trabajo-pesado.lock nice -n 10 timeout 480 docker run --rm --name tv-pruebas-$$ --network none --shm-size=512m \
  --user "$(id -u):$(id -g)" -e HOME=/tmp -e NODE_PATH=/app/node_modules \
  -v "$APP/node_modules:/app/node_modules:ro" -v "$APP/nodo-oficina:/app/nodo-oficina:ro" \
  -v "$TV/test/capturas:/app/nodo-oficina/publico/tv/test/capturas" -w /app/nodo-oficina/publico/tv/test \
  mcr.microsoft.com/playwright:v1.63.0-noble node "$ARCH"
