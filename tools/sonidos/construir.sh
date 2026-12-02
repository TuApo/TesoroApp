#!/usr/bin/env bash
# Rehace todos los sonidos y su informe. Corre con el cerrojo de trabajo pesado del host.
#   bash tools/sonidos/construir.sh
# Sale con error si algún archivo no cumple la tabla del estándar.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
IMAGEN="bluenviron/mediamtx:1.21.1-ffmpeg"
TRABAJO="${TRABAJO_SONIDOS:-$(mktemp -d /var/tmp/tuapo-sonidos.XXXXXX)}"

mkdir -p "$TRABAJO/wav" "$RAIZ/public/sonidos"

read -r KW KM KMW KMM < <(node --input-type=module -e "
import('$DIR/recetas.mjs').then(r=>console.log(r.KBPS_WEBM,r.KBPS_M4A,r.KBPS_MUSICA_WEBM,r.KBPS_MUSICA_M4A));")

exec 9>/var/tmp/tuapo-trabajo-pesado.lock
flock 9
nice -n 10 node "$DIR/render.mjs" "$TRABAJO/wav"
nice -n 10 docker run --rm -u "$(id -u):$(id -g)" --entrypoint sh \
  -v "$DIR":/tools:ro -v "$TRABAJO":/work -v "$RAIZ/public/sonidos":/salida \
  "$IMAGEN" /tools/codificar.sh "$KW" "$KM" "$KMW" "$KMM"
nice -n 10 node "$DIR/medir.mjs" "$TRABAJO/decod" "$RAIZ/public/sonidos" "$DIR/INFORME.md"
flock -u 9
rm -rf "$TRABAJO"
