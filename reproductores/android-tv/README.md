# Reproductor TuApo (Android TV y kiosco tablet)

APK nativa `co.tuapo.reproductor`: un WebView a pantalla completa contra el **nodo de oficina**
(`microservices/PLAN-TURNOS-NODO-OFICINA.md`, §6 y §7). No lleva Capacitor ni dependencias, y es
independiente de la app TesoroApp y de su firma.

## Compilar

```bash
./compilar.sh                # deja reproductor-tuapo.apk en esta carpeta
pruebas-emulador/probar.sh   # opcional: emulador Android TV con KVM, unos 2 GB de descarga
```

Corre en Docker, con el cerrojo de trabajo pesado. Todo queda dentro de esta carpeta.

**Firma:** la primera compilación genera `keystore/reproductor.p12` y una clave aleatoria en
`keystore/firma.properties` (ignorados por git). También acepta la variable
`REPRODUCTOR_KEYSTORE_PASSWORD`. **Guarde una copia de `keystore/`:** sin ella, una versión nueva no
se instala encima y hay que desinstalar, lo que borra la identidad y obliga a emparejar otra vez.

## Instalar

Por `adb` (en el equipo: Ajustes > Información > pulsar 7 veces «Compilación», y activar depuración):

```bash
adb connect <ip-del-equipo>:5555     # o por cable USB
adb install -r reproductor-tuapo.apk
```

Por USB: copie la APK a una memoria y ábrala con un gestor de archivos, tras permitir «fuentes
desconocidas» para ese gestor.

## Configurar

Al primer arranque se abre la configuración:

1. **Dirección del nodo**, por ejemplo `http://192.168.1.20:8787`. El puerto es obligatorio.
   `http://` solo se admite hacia la red local (IP privada, nombre sin dominio, `.local`, `.lan`,
   `.home.arpa`, `.internal`, `.intranet`). Hacia un host público se exige `https://` con
   certificado válido: un certificado propio no se acepta y se ve como nodo caído.
2. **Modo:** Pantalla de TV abre `<nodo>/tv/?tipo=ANDROID_TV&completo=1`. Kiosco abre
   `<nodo>/kiosco/<codigo>`.
3. **Tope de la caché** de media en MB (1024 por defecto).

Para volver a la configuración:

- **Mando:** mantenga pulsado OK o Menú 3 segundos.
- **Táctil:** 5 toques seguidos en la esquina superior izquierda, en menos de 4 segundos.
- Si hay PIN configurado, lo pide antes. Tras 5 fallos espera 30 s, y la espera se duplica en cada
  fallo hasta 32 min.

La tecla atrás se ignora siempre.

**PIN olvidado:** `adb shell pm clear co.tuapo.reproductor` borra la configuración, el PIN, la caché
y la identidad. El equipo vuelve a emparejar.

## Activar el kiosco

Elija Kiosco, escriba el código y un PIN de 4 a 8 dígitos, y la orientación. Al guardar, la app llama
a `startLockTask()`.

**Límite importante:** sin device owner, esto es la *fijación de pantalla* de Android. El sistema pide
confirmación en cada fijado y quien conozca el gesto del sistema puede salir sin el PIN. El PIN protege
la configuración de la app, no al sistema. Un bloqueo sin salida exige que la app sea device owner, y
esta versión no lo implementa.

## Arranque automático

La app escucha `BOOT_COMPLETED` y abre la pantalla. **En Android 10 o superior, el sistema puede
bloquear que una app abra una actividad desde segundo plano.** Se probó en un emulador Android TV 16
(API 36): el receptor sí se ejecuta al encender, pero el sistema registra
`Background activity launch blocked! (BAL_BLOCK)` y queda el launcher de Google TV. Pasó igual con
la superposición concedida, porque desde Android 15 esa excepción exige una ventana superpuesta
visible.

Vías posibles. **Ninguna está confirmada todavía en equipo real.**

1. **Android 10 a 14:** conceder la superposición por `adb`. Es para lo único que se declara el
   permiso; la app no dibuja superposiciones.
   ```bash
   adb shell appops set co.tuapo.reproductor SYSTEM_ALERT_WINDOW allow
   ```
2. **Launcher por defecto.** La app trae un alias de inicio, apagado por defecto para que no salga el
   selector «¿Con qué app?»:
   ```bash
   adb shell pm enable co.tuapo.reproductor/.ComoLauncher
   adb shell cmd package set-home-activity co.tuapo.reproductor/.ComoLauncher
   # o bien: adb shell cmd role add-role-holder --user 0 android.app.role.HOME co.tuapo.reproductor
   ```
   En el emulador de Google TV el sistema no aceptó el cambio de rol y el launcher de Google siguió
   al frente. En tablets y TV Box Android genéricos suele funcionar; hay que probarlo en cada modelo.
   Para volver atrás: `adb shell pm disable co.tuapo.reproductor/.ComoLauncher`.
3. Muchos TV Box y televisores profesionales traen «app de inicio» o «abrir al encender» en sus
   propios ajustes.

## Comportamiento que conviene conocer

- **Nodo caído al abrir:** página local con reintento (3, 5, 10, 15 y luego cada 30 s) y recarga sola.
  El kiosco dice «Pida su turno en recepción» y nunca promete un tiquete.
- **Caché de media:** solo `GET /api/v1/public/turnos/media/{id}/archivo`. La primera reproducción va
  directa al nodo mientras se baja una copia completa. A partir de ahí sale del disco, con `Range`/206,
  también con el nodo caído. Se revalida como máximo cada hora; si la pieza cambió en el nodo se renueva.
- **Fuera del nodo:** el marco principal no sale del origen configurado. Solo se admiten marcos de
  YouTube y Vimeo con sus recursos por https; el resto se bloquea, incluidas fuentes o analítica de
  terceros que una página pudiera pedir.
- **Tráfico HTTP:** Network Security Config no admite rangos de IP, así que el límite «solo LAN» se
  aplica en código (`NodoUrl`, `PoliticaNavegacion`), no en `network_security_config.xml`.
- **`window.ReproductorNativo`** (`reproductorId()`, `version()`, `tipo()`) responde cadena vacía si el
  marco principal no es del nodo. **Límite:** `addJavascriptInterface` también se inyecta en los iframes
  y no dice quién llama, así que un iframe de YouTube o Vimeo dentro de una página del nodo podría leer
  esos tres valores. Ninguno es secreto.
- **Android 5-7:** el WebView del sistema puede ser antiguo. `/tv` es ES5, pero el kiosco es Angular y
  necesita un WebView moderno.
- **targetSdk 36 y no 37:** con 37 Android ignora la orientación fijada en tablets, y el kiosco la
  necesita configurable.

## Lista de comprobación en equipo real

Marque en cada modelo:

- [ ] Se instala y aparece en el launcher de Android TV con su banner.
- [ ] Sin configurar abre la configuración; se puede llenar con el mando (D-pad y teclado en pantalla).
- [ ] Abre el nodo y muestra el código de emparejamiento; tras asignarlo, muestra la pantalla.
- [ ] Mantener OK 3 s abre la configuración, y una pulsación corta sigue funcionando en la página.
- [ ] Apagar y encender: abre sola. Anote si necesitó el `appops` o launcher por defecto.
- [ ] El video arranca solo **con sonido** y se oye por HDMI.
- [ ] Decodifica los formatos reales: H.264 1080p, y 4K o HEVC si se usan. Sin cortes en una hora.
- [ ] La pantalla no se apaga ni entra en salvapantallas en varias horas.
- [ ] Reproducir todo una vez, desconectar el nodo y reiniciar la reproducción: la media sigue saliendo.
- [ ] Apagar el nodo y abrir la app: página local, sin pantalla en blanco; al volver, se recupera sola.
- [ ] Desconectar y reconectar wifi o cable: recarga sola.
- [ ] YouTube o Vimeo embebido se ve con internet, y sin internet no bloquea la pantalla.
- [ ] Tablet: confirmar el fijado; atrás e inicio no sacan; anotar cómo se sale sin PIN en ese modelo.
- [ ] Tablet: la orientación elegida se respeta. Toque y teclado numérico responden bien.
- [ ] Una noche encendido sin intervención: sigue reproduciendo.
