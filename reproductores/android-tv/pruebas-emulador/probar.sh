#!/usr/bin/env bash
# Prueba la APK en un emulador Android TV (API 36) con KVM, dentro de Docker y sin ventana.
# Requiere haber corrido ../compilar.sh. Descarga unos 2 GB a .sdk/. Tope: 20 min y 4 CPU.
# Resultado en pruebas-emulador/salida/resultado.txt (más capturas). El contenedor no queda vivo.
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
[ -e /dev/kvm ] || { echo "Sin /dev/kvm: no se puede correr el emulador."; exit 2; }
mkdir -p "$DIR/.sdk/avd" "$DIR/.gradle-cache"
exec flock /var/tmp/tuapo-trabajo-pesado.lock nice -n 10 docker run --rm \
    --name "reproductor-tv-emu-$$" --device /dev/kvm --cpus=4 --memory=7g \
    -e "DUENO=$(id -u):$(id -g)" -e LANG=C.UTF-8 -e LC_ALL=C.UTF-8 \
    -v "$DIR:/app" \
    thyrlian/android-sdk:latest timeout -k 20 1200 bash /app/pruebas-emulador/dentro.sh
