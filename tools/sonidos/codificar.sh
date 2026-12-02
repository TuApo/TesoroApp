#!/bin/sh
# Corre dentro de la imagen con ffmpeg. /work/wav -> /salida (webm, m4a) y /work/decod (f32 para medir).
# Lazo cerrado: si el pico YA DECODIFICADO supera el límite, recodifica con menos ganancia.
set -eu

LIMITE=-3.4   # dBTP; deja 0,4 dB de holgura frente al techo de −3 dBTP del estándar

pico_dbtp() {
  ffmpeg -nostdin -hide_banner -nostats -i "$1" -af ebur128=peak=true -f null - 2>&1 \
    | awk '/True peak:/{f=1;next} f&&/Peak:/{print $2; exit}'
}

# codificar_con_techo salida opciones-de-códec...
codificar_con_techo() {
  destino="$1"; shift
  gan=0
  for intento in 1 2 3 4 5 6; do
    ffmpeg -nostdin -v error -y -i "$ENTRADA" -map_metadata -1 -fflags +bitexact -flags:a +bitexact \
      -af "volume=${gan}dB" "$@" "$destino"
    p="$(pico_dbtp "$destino")"
    pasa="$(awk -v p="${p:--99}" -v l="$LIMITE" 'BEGIN{print (p<=l)?1:0}')"
    [ "$pasa" = 1 ] && return 0
    gan="$(awk -v g="$gan" -v p="$p" -v l="$LIMITE" 'BEGIN{printf "%.2f", g+(l-p)-0.1}')"
    echo "Ajuste $destino: pico $p dBTP, intento $intento, ganancia $gan dB"
  done
  echo "No se pudo ajustar $destino" >&2
}

codificar() { # entrada_relativa kbps_webm kbps_m4a
  rel="$1"
  ENTRADA="/work/wav/$rel.wav"
  mkdir -p "/salida/$(dirname "$rel")" "/work/decod/$(dirname "$rel")"
  codificar_con_techo "/salida/$rel.webm" -c:a libopus -b:a "${2}k" -vbr constrained -application audio -ac 1 -ar 48000 -f webm
  codificar_con_techo "/salida/$rel.m4a" -c:a aac -b:a "${3}k" -ac 1 -ar 48000 -movflags +faststart -f ipod
  ffmpeg -nostdin -v error -y -i "/salida/$rel.webm" -ac 1 -ar 48000 -f f32le "/work/decod/$rel.webm.f32"
  ffmpeg -nostdin -v error -y -i "/salida/$rel.m4a" -ac 1 -ar 48000 -f f32le "/work/decod/$rel.m4a.f32"
}

KBPS_WEBM="$1"; KBPS_M4A="$2"; KBPS_MUSICA_WEBM="$3"; KBPS_MUSICA_M4A="$4"

cd /work/wav
find . -name '*.wav' | sed 's|^\./||; s|\.wav$||' | sort | while read -r rel; do
  case "$rel" in
    */musica/*) codificar "$rel" "$KBPS_MUSICA_WEBM" "$KBPS_MUSICA_M4A" ;;
    *) codificar "$rel" "$KBPS_WEBM" "$KBPS_M4A" ;;
  esac
done
