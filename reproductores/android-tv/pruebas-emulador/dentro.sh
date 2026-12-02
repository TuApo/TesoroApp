#!/usr/bin/env bash
# Corre dentro del contenedor. Cada paso deja una línea PASO/OK/FALLO en salida/resultado.txt.
set -uo pipefail
S=/app/pruebas-emulador/salida; R=$S/resultado.txt; mkdir -p "$S"; : > "$R"; : > "$S/nodo.log"
PAQ=co.tuapo.reproductor
SYS="system-images;android-36;android-tv;x86_64"
export ANDROID_AVD_HOME=/app/.sdk/avd ANDROID_EMULATOR_HOME=/app/.sdk/avd
mkdir -p "$ANDROID_AVD_HOME"
trap 'kill $(jobs -p) 2>/dev/null; adb kill-server 2>/dev/null; chown -R "$DUENO" /app/.sdk /app/pruebas-emulador /app/.gradle-cache' EXIT

ok(){ echo "OK    $*" | tee -a "$R"; }
fallo(){ echo "FALLO $*" | tee -a "$R"; }
nota(){ echo "NOTA  $*" | tee -a "$R"; }
comprueba(){ d="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$d"; else fallo "$d"; fi; }
a(){ timeout 180 adb -s emulator-5554 "$@"; }
ctl(){ curl -s -m 5 "http://127.0.0.1:8787/control/$1" >/dev/null; }
informes(){ grep INFORME "$S/nodo.log"; }

DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null 2>&1
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends python3 curl ffmpeg libpulse0 libnss3 libgl1 libxcomposite1 libxcursor1 libxdamage1 libxi6 libxtst6 libasound2t64 libxkbcommon0 libdbus-1-3 libbsd0 libxkbfile1 >/dev/null 2>&1 || { fallo "apt"; exit 1; }
# SDK propio y completo: sdkmanager no puede instalar sobre un punto de montaje, y las
# cmdline-tools de la imagen (2 años) no entienden el índice actual de system-images.
SDK=/app/.sdk/emu; mkdir -p "$SDK/licenses"; cp -n /opt/android-sdk/licenses/* "$SDK/licenses/" 2>/dev/null
[ -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ] || sdkmanager --sdk_root="$SDK" "cmdline-tools;latest" >/dev/null 2>&1
export ANDROID_HOME="$SDK" ANDROID_SDK_ROOT="$SDK"
export PATH="$SDK/cmdline-tools/latest/bin:$SDK/platform-tools:$SDK/emulator:$PATH"
yes 2>/dev/null | sdkmanager --licenses >/dev/null 2>&1
[ -x "$SDK/platform-tools/adb" ] && [ -x "$SDK/emulator/emulator" ] && [ -d "$SDK/system-images/android-36/android-tv/x86_64" ] \
  || sdkmanager platform-tools emulator "$SYS" >/dev/null 2>&1
command -v adb >/dev/null && command -v emulator >/dev/null || { fallo "no se instaló el SDK del emulador"; exit 1; }

ffmpeg -loglevel error -y -f lavfi -i testsrc=size=640x360:rate=25:duration=30 -f lavfi -i sine=frequency=440:duration=30 \
    -c:v libx264 -profile:v baseline -pix_fmt yuv420p -c:a aac -movflags +faststart "$S/prueba.mp4"
python3 /app/pruebas-emulador/nodo_falso.py "$S" "$S/prueba.mp4" & 

[ -d "$ANDROID_AVD_HOME/tv.avd" ] || echo no | avdmanager create avd -n tv -k "$SYS" -d tv_1080p --force >/dev/null
# La llave de adb debe ser la misma para el servidor y la imagen, o adb queda "unauthorized".
[ -f "$ANDROID_AVD_HOME/adbkey" ] || adb keygen "$ANDROID_AVD_HOME/adbkey" >/dev/null 2>&1
export ADB_VENDOR_KEYS="$ANDROID_AVD_HOME/adbkey"
adb kill-server >/dev/null 2>&1; adb start-server >/dev/null 2>&1
arrancar(){
  find "$ANDROID_AVD_HOME/tv.avd" -maxdepth 1 -name '*.lock' -exec rm -rf {} + 2>/dev/null
  emulator "$@" -avd tv -no-metrics -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -memory 2560 -cores 2 -netfast > "$S/emulador.log" 2>&1 &
}
espera_boot(){
  a wait-for-device
  for i in $(seq 1 180); do [ "$(a shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && return 0; sleep 2; done; return 1
}
arrancar -wipe-data
espera_boot && ok "emulador Android TV API 36 arrancó" || { fallo "emulador no arrancó"; tail -20 "$S/emulador.log" >> "$R"; exit 1; }
sleep 15
nota "kvm: $(ls -l /dev/kvm)"; nota "WebView: $(a shell dumpsys webviewupdate | grep -m1 'Current WebView package')"

a install -r /app/reproductor-tuapo.apk >> "$S/adb.log" 2>&1 && ok "adb install" || { fallo "adb install"; exit 1; }

xml(){ a shell uiautomator dump /sdcard/d.xml >/dev/null 2>&1; a shell cat /sdcard/d.xml; }
tocar(){ # toca el nodo cuyo text o resource-id contiene $1; si no se ve, desplaza hacia abajo
  for vuelta in 1 2 3; do xml > "$S/d.xml"; c=$(python3 - "$1" <<'P'
import re,sys
d=open('/app/pruebas-emulador/salida/d.xml',encoding='utf-8',errors='replace').read()
for m in re.finditer(r'<node [^>]*>',d):
    n=m.group(0)
    if sys.argv[1] in n:
        b=re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',n)
        print((int(b[1])+int(b[3]))//2,(int(b[2])+int(b[4]))//2);break
P
); [ -n "$c" ] && { a shell input tap $c; return 0; }; a shell input swipe 960 900 960 250 300; sleep 1; done; return 1; }
foto(){ a exec-out screencap -p > "$S/$1.png"; }
primer_plano(){ a shell dumpsys activity activities | grep -E 'topResumedActivity|ResumedActivity' | head -1; }
tipo_en(){ tocar "id/$1"; sleep 1; a shell input keyevent KEYCODE_MOVE_END; for i in $(seq 1 30); do a shell input keyevent 67; done; a shell input text "$2"; sleep 1; a shell input keyevent KEYCODE_ESCAPE 2>/dev/null; sleep 1; }

# 1. Primer arranque: configuración
a shell am start -n $PAQ/.MainActivity >/dev/null; sleep 6; foto 01-primer-arranque
xml | grep -q "Configuración del reproductor" && ok "primer arranque sin nodo abre configuración" || fallo "primer arranque"

# 2. URL inválida y pública rechazadas
tocar "id/guardar"; sleep 2; xml | grep -q "Use el formato" && ok "rechaza el http://<ip>:8787 de ejemplo" || fallo "no rechaza ejemplo"
tipo_en url "http://8.8.8.8:8787"; tocar "id/guardar"; sleep 2; xml | grep -q "red local" && ok "rechaza http a IP pública" || fallo "no rechaza pública"
foto 02-validacion

# 3. Modo TV contra el nodo
tipo_en url "http://10.0.2.2:8787"; tocar "id/guardar"; sleep 15; foto 03-tv
grep -q 'PAGINA /tv/?tipo=ANDROID_TV&completo=1' "$S/nodo.log" && ok "abre /tv/?tipo=ANDROID_TV&completo=1" || fallo "url tv"
L=$(informes | grep '"carga"' | tail -1); nota "carga: ${L#*INFORME }"
echo "$L" | grep -q '"nativo":true' && echo "$L" | grep -qE '"id":"[0-9a-f-]{36}"' && echo "$L" | grep -q '"tipo":"ANDROID_TV"' && echo "$L" | grep -q '"version":"1.0.0"' && ok "window.ReproductorNativo id/version/tipo" || fallo "puente"
ID1=$(echo "$L" | sed -E 's/.*"id":"([0-9a-f-]{36})".*/\1/')
informes | grep -q 'video_playing' && ok "video reproduce sin gesto (autoplay)" || fallo "autoplay"
informes | grep 'video_playing' | head -1 | grep -q '"muted":false' && ok "autoplay con sonido (muted=false, emulador sin audio)" || nota "autoplay no consta sin silenciar"
informes | grep '"pulso"' | tail -1 | grep -qE '"tiempo":[1-9]' && ok "currentTime avanza" || fallo "currentTime"
grep -E 'MEDIA GET .*rango=bytes' "$S/nodo.log" | head -3 >> "$R"
a shell dumpsys window | grep -m1 -E 'mHoldScreenWindow|mHoldScreen' >> "$R"

# 4. Bloqueo fuera de origen
grep -q 'ESCAPE /fuera-img' "$S/nodo.log" && fallo "subrecurso a otro origen NO se bloqueó" || ok "subrecurso http a otro origen bloqueado"
ctl salir; sleep 8; ctl no_salir
grep -q 'ESCAPE /fuera-nav' "$S/nodo.log" && fallo "navegación fuera del origen NO se bloqueó" || ok "navegación fuera del origen bloqueada"
sleep 2; informes | tail -1 | grep -q '10.0.2.2:8787/tv/' && ok "sigue en el nodo tras intento de salida" || fallo "se salió"

# 5. Caché: la media cae en el nodo y el video sigue saliendo del disco
sleep 10; ctl media_caida; : > "$S/antes.txt"; ANTES=$(grep -c 'video_playing' "$S/nodo.log")
ctl recargar; sleep 10
DESP=$(grep -c 'video_playing' "$S/nodo.log")
[ "$DESP" -gt "$ANTES" ] && ok "video vuelve a reproducir con media del nodo en 503 (servido de caché)" || fallo "caché no sirvió: playing $ANTES -> $DESP"
informes | grep '"pulso"' | tail -1 >> "$R"
grep -E 'caida=True' "$S/nodo.log" | grep -v HEAD | head -3 >> "$R"; nota "GET de media al nodo durante la caída: $(grep -E 'MEDIA GET .*caida=True' "$S/nodo.log" | wc -l)"
ctl saltar; sleep 6; T=$(informes | grep '"pulso"' | tail -1 | sed -E 's/.*"tiempo":([0-9]+).*/\1/')
[ "${T:-0}" -ge 25 ] && ok "salto a 25 s con el nodo en 503: Range servido de caché (t=$T)" || fallo "salto en caché (t=${T:-?})"
nota "GET de media al nodo tras el salto: $(grep -E 'MEDIA GET .*caida=True' "$S/nodo.log" | wc -l)"
foto 04-cache

# 6. Nodo caído: página local, y recuperación sola
pkill -f nodo_falso.py; sleep 1
a shell am force-stop $PAQ; a shell am start -n $PAQ/.MainActivity >/dev/null; sleep 10; foto 05-nodo-caido
nota "página local: juzgar en captura 05-nodo-caido.png (uiautomator no ve el texto del WebView)"
python3 /app/pruebas-emulador/nodo_falso.py "$S" "$S/prueba.mp4" &
T0=$(date +%s); : ; for i in $(seq 1 25); do sleep 2; n=$(grep -c 'PAGINA /tv/' "$S/nodo.log"); [ "$n" -ge 2 ] && break; done
[ "$n" -ge 2 ] && ok "reconecta sola al volver el nodo ($(( $(date +%s)-T0 )) s)" || fallo "no reconecta"
sleep 4; foto 06-recuperado

# 7. Identidad persistente
L=$(informes | grep '"carga"' | tail -1); ID2=$(echo "$L" | sed -E 's/.*"id":"([0-9a-f-]{36})".*/\1/')
[ -n "$ID1" ] && [ "$ID1" = "$ID2" ] && ok "UUID persiste tras cerrar la app" || fallo "UUID cambió"
# 8. Kiosco: acceso, PIN, fijado
a shell am start -n $PAQ/.MainActivity >/dev/null; sleep 8
for i in 1 2 3 4 5; do a shell input tap 40 40; done; sleep 4; foto 09-gesto
xml | grep -q "Configuración del reproductor" && ok "5 toques en la esquina abren configuración (sin PIN aún)" || fallo "gesto oculto"
tocar "id/modo_kiosco"; sleep 1; tocar "id/guardar"; sleep 2
xml | grep -q "código del kiosco" && ok "kiosco exige código" || fallo "kiosco sin código"
tipo_en codigo "ABC123"; tocar "id/guardar"; sleep 2
xml | grep -q "necesita un PIN" && ok "kiosco exige PIN" || fallo "kiosco sin PIN"
tipo_en pin "4321"; tocar "id/guardar"; sleep 5; foto 10-kiosco
grep -q 'PAGINA /kiosco/ABC123' "$S/nodo.log" && ok "abre /kiosco/ABC123" || fallo "url kiosco"
informes | grep '"carga"' | tail -1 | grep -q '"tipo":"ANDROID_KIOSCO"' && ok "tipo ANDROID_KIOSCO" || fallo "tipo kiosco"
xml > "$S/d.xml"; grep -qiE "fijar|pin|anclar|Got it|OK" "$S/d.xml" && nota "diálogo de fijado visible: $(grep -oE 'text="[^"]{3,60}"' "$S/d.xml" | head -6 | tr '\n' ' ')"
tocar 'text="Got it"' ; tocar 'text="Entendido"'; tocar 'id/button1'; sleep 3; foto 11-fijado
nota "lock task: $(a shell dumpsys activity activities | grep -m1 -i 'mLockTaskModeState')"
a shell input keyevent KEYCODE_BACK; sleep 2; primer_plano | grep -q $PAQ && ok "tecla atrás no saca del kiosco" || fallo "atrás sale"
for i in 1 2 3 4 5; do a shell input tap 40 40; done; sleep 3; foto 12-pin
xml | grep -q "PIN de administración" && ok "con PIN configurado el gesto pide PIN" || fallo "no pide PIN"
a shell input text 0000; a shell input keyevent KEYCODE_ENTER; sleep 3; xml | grep -q "PIN de administración" && fallo "el diálogo no se cerró al confirmar"
xml | grep -q "Configuración del reproductor" && fallo "PIN incorrecto entró" || ok "PIN incorrecto rechazado"
for i in 1 2 3 4 5; do a shell input tap 40 40; done; sleep 3
xml | grep -q "PIN de administración" && ok "tras un fallo el gesto vuelve a pedir PIN" || fallo "no vuelve a pedir PIN"
a shell input text 4321; a shell input keyevent KEYCODE_ENTER; sleep 4; foto 13-pin-ok
xml | grep -q "Configuración del reproductor" && ok "PIN correcto abre configuración" || fallo "PIN correcto no entró"
nota "lock task tras PIN: $(a shell dumpsys activity activities | grep -m1 -i 'mLockTaskModeState')"

# 9. Arranque automático: apagado y encendido en frío
a shell input keyevent KEYCODE_HOME; sleep 3
reinicio(){ a emu kill >/dev/null 2>&1; sleep 12; arrancar; sleep 5; espera_boot >/dev/null; sleep 60
  a logcat -d | grep -iE "tuapo|background activity|BAL|abort.*start" | cut -c1-260 > "$S/boot-$1.txt"; primer_plano; }
P=$(reinicio a); nota "tras encendido SIN permiso: $P"; foto 14-boot-sin-permiso
echo "$P" | grep -q $PAQ && ok "BOOT: abre sola sin nada" || nota "BOOT: sin permiso NO abre sola (esperado en Android 10+)"
a shell appops set $PAQ SYSTEM_ALERT_WINDOW allow; nota "appops: $(a shell appops get $PAQ SYSTEM_ALERT_WINDOW)"
P=$(reinicio b); nota "tras encendido CON superposición: $P"; foto 15-boot-con-permiso
echo "$P" | grep -q $PAQ && ok "BOOT: abre sola con superposición concedida" || nota "BOOT: con superposición tampoco abre en Android 16 (desde 15 exige ventana superpuesta visible)"
a shell pm enable $PAQ/.ComoLauncher >/dev/null
nota "rol HOME: $(a shell cmd role add-role-holder --user 0 android.app.role.HOME $PAQ 2>&1; a shell cmd role get-role-holders --user 0 android.app.role.HOME 2>&1 | tr -d '\r')"
P=$(reinicio c); nota "tras encendido como launcher por defecto: $P"; foto 16-boot-launcher
echo "$P" | grep -q $PAQ && ok "BOOT: abre sola como launcher por defecto" || fallo "BOOT: no abre ni como launcher"
a shell input keyevent KEYCODE_HOME; sleep 3; primer_plano | grep -q $PAQ && ok "HOME vuelve al reproductor (launcher)" || nota "HOME no vuelve al reproductor"
grep -hiE "background|BAL|abort" "$S"/boot-*.txt | grep -i tuapo | head -4 >> "$R"

a logcat -d -t 2000 | grep -E "FATAL|AndroidRuntime|$PAQ" | tail -30 > "$S/logcat.txt"
grep -q 'FATAL EXCEPTION' "$S/logcat.txt" && fallo "hay FATAL en logcat" || ok "sin FATAL de la app en logcat"
a emu kill >/dev/null 2>&1; sleep 3
echo FIN >> "$R"
