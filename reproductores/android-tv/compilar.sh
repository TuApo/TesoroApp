#!/usr/bin/env bash
# Compila, prueba y firma el reproductor dentro de Docker. Uso: ./compilar.sh
# Escribe solo en esta carpeta. No publica nada ni toca la firma de producción.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
IMAGEN="thyrlian/android-sdk:latest"
PLATAFORMA="platforms;android-36"
BUILD_TOOLS="build-tools;36.0.0"
DUENO="$(id -u):$(id -g)"

mkdir -p "$DIR/.gradle-cache" "$DIR/.sdk/platforms" "$DIR/.sdk/build-tools" "$DIR/keystore"
chmod 700 "$DIR/keystore"

# La llave es propia de esta app. La clave se genera aquí, nunca se imprime y queda en un
# archivo ignorado por git. Perder keystore/ obliga a desinstalar para actualizar.
if [ ! -f "$DIR/keystore/firma.properties" ]; then
    ( umask 077; printf 'clave=%s\n' "$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')" > "$DIR/keystore/firma.properties" )
fi

exec flock /var/tmp/tuapo-trabajo-pesado.lock nice -n 10 docker run --rm \
    --name "reproductor-tv-build-$$" \
    --cpus=4 --memory=5g \
    -e "DUENO=$DUENO" -e "PLATAFORMA=$PLATAFORMA" -e "BUILD_TOOLS=$BUILD_TOOLS" \
    -e LANG=C.UTF-8 -e LC_ALL=C.UTF-8 \
    -v "$DIR:/app" \
    -v "$DIR/.gradle-cache:/root/.gradle" \
    -v "$DIR/.sdk/platforms:/opt/android-sdk/platforms" \
    -v "$DIR/.sdk/build-tools:/opt/android-sdk/build-tools" \
    -w /app \
    "$IMAGEN" \
    bash -c '
        set -euo pipefail
        trap "chown -R \"$DUENO\" /app" EXIT

        yes 2>/dev/null | sdkmanager --licenses >/dev/null 2>&1 || true
        [ -f "/opt/android-sdk/$(echo "$PLATAFORMA" | tr ";" "/")/android.jar" ] || sdkmanager "$PLATAFORMA" >/dev/null
        [ -x "/opt/android-sdk/$(echo "$BUILD_TOOLS" | tr ";" "/")/aapt2" ] || sdkmanager "$BUILD_TOOLS" >/dev/null

        if [ ! -f keystore/reproductor.p12 ]; then
            REPRODUCTOR_CLAVE="$(sed -n "s/^clave=//p" keystore/firma.properties)" \
            keytool -genkeypair -keystore keystore/reproductor.p12 -storetype PKCS12 -alias reproductor \
                -keyalg RSA -keysize 3072 -validity 10000 \
                -storepass:env REPRODUCTOR_CLAVE -keypass:env REPRODUCTOR_CLAVE \
                -dname "CN=Reproductor TuApo, OU=Turnos, O=Tu Apoyo, L=Bogota, C=CO" 2>/dev/null
        fi
        chmod 600 keystore/reproductor.p12 keystore/firma.properties

        if [ ! -f gradlew ]; then
            # En carpeta vacía: el Gradle 8.10 de la imagen no puede evaluar este proyecto (AGP 8.13).
            T="$(mktemp -d)"; touch "$T/settings.gradle"
            ( cd "$T" && gradle --no-daemon -q wrapper --gradle-version 8.14.3 --distribution-type bin )
            cp -r "$T/gradlew" "$T/gradlew.bat" "$T/gradle" /app/
        fi
        ./gradlew --no-daemon --console=plain testReleaseUnitTest lintRelease assembleRelease

        APK=app/build/outputs/apk/release/app-release.apk
        cp "$APK" reproductor-tuapo.apk
        echo "=== APK: $(du -h reproductor-tuapo.apk | cut -f1) reproductor-tuapo.apk"
    '
