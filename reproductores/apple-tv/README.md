# Reproductor de turnos para Apple TV (tvOS 16+)

App nativa en SwiftUI + AVPlayer para las pantallas de sala. Sin dependencias ni SDK de terceros.
Contrato: `microservices/PLAN-TURNOS-NODO-OFICINA.md` §6.1, §6.2, §6.4, §6.5 y §10.

## Estado real: la app nunca se ha compilado

**En el servidor de TuApo no hay Mac ni Xcode. Esta app no se ha compilado, no se ha abierto en Xcode, no ha corrido en simulador ni en un Apple TV.**

| Parte | Qué se pudo comprobar en Linux |
|---|---|
| `Sources/TurnosCore` (modelos, decodificación, %, guion, sondeo, comandos, caché) | Compila y sus pruebas corren con `swift:5.10` |
| `App/` (SwiftUI, AVPlayer, Keychain) | **Solo análisis sintáctico** (`swiftc -parse`). No hay verificación de tipos: un error de API de SwiftUI o tvOS no se detecta aquí |
| `project.yml`, `Info.plist` | **Sin ejecutar.** XcodeGen no ha corrido nunca sobre este archivo |
| Nodo de Oficina | Al escribir esto, el nodo aún no implementa `emparejar`, `comandos` ni el latido con cuerpo. Las pruebas usan un nodo falso |

Espere errores de compilación en la primera pasada por Xcode.

## Estructura

```
Package.swift            Núcleo sin UI (Linux y Mac)
project.yml              Proyecto Xcode (XcodeGen)
Sources/TurnosCore/      Lógica: no importa SwiftUI ni UIKit
Tests/TurnosCoreTests/   Pruebas y un JSON de ejemplo escrito a mano desde los DTO
App/                     SwiftUI, AVPlayer, Keychain, campana.wav, Info.plist
```

El JSON de ejemplo se escribió a partir de `VistaPantallaOut` y `turnos.service.ts`. No es una captura de un servidor real.

## Probar el núcleo

En Linux:

```bash
cd reproductores/apple-tv
flock /var/tmp/tuapo-trabajo-pesado.lock nice -n 10 docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD":/src:ro -w /src swift:5.10 swift test --scratch-path /tmp/b
```

En un Mac: `swift test`.

Análisis sintáctico de la UI (no verifica tipos):

```bash
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD":/src:ro -w /src swift:5.10 sh -c 'swiftc -parse App/*.swift'
```

## Qué exige compilar y firmar

- Un Mac con Xcode (15 o superior), o una CI con macOS y Xcode. El SDK de tvOS solo existe ahí.
- **Cuenta de Apple Developer de pago** (Program, por año). Con una cuenta gratuita no hay TestFlight ni distribución.
- XcodeGen: `brew install xcodegen && xcodegen generate`, y abrir `TurnosTV.xcodeproj`.
- Definir `DEVELOPMENT_TEAM` y revisar el bundle id `co.tuapo.turnostv` (debe registrarse en esa cuenta).
- **Falta el ícono.** tvOS pide un ícono por capas y una imagen de Top Shelf en un catálogo de assets. Sin ellos no pasa la validación de subida. No se generaron aquí.

## Cómo distribuirla

| Vía | Para qué | Límite |
|---|---|---|
| **TestFlight** | Piloto | Las compilaciones caducan a los 90 días: no sirve como instalación definitiva |
| **Ad Hoc** | Pocos equipos, instalación directa con Apple Configurator o MDM | Cada equipo se registra por UDID; tope anual por tipo de equipo; el perfil caduca |
| **Custom Apps** (App Store Connect + Apple Business Manager) | **Recomendada para las oficinas**: app privada, se asigna por MDM | Pasa revisión de Apple; exige Apple Business Manager |

Revise las condiciones vigentes en Apple antes de decidir: estos datos pueden cambiar y no se verificaron contra una cuenta real.

## Modo Single App (quiosco)

Sin este modo, cualquiera con el control sale de la app con el botón Atrás o TV.

- Exige un equipo **supervisado**: con Apple Configurator desde un Mac (borra el equipo) o por inscripción automática con Apple Business Manager y un MDM.
- El MDM o Configurator aplica la restricción de app única (`Single App Mode`) con el bundle id.
- Hacer esto en cada oficina implica logística: un Mac o un MDM de pago. No es un paso de software de este repositorio.
- **Esta app no bloquea el equipo por sí sola.** Sin Single App, si alguien sale de ella, deja de sonar y mostrar turnos hasta que la abran de nuevo.

## Sin la app: detección sí, control no

tvOS no trae navegador. Sin esta app, el nodo puede **ver** el Apple TV por mDNS (`_airplay._tcp`) y listarlo, pero no puede mostrar nada en él ni controlarlo. Un equipo detectado no es un equipo que funcione: el estado sale solo del latido (§6.4). AirPlay desde otro equipo es solo una salida de emergencia.

## Decisiones de almacenamiento

**tvOS no garantiza almacenamiento local.** No hay carpeta Documents ni Application Support persistentes para una app normal, y `UserDefaults` tiene un tope pequeño (Apple documenta 500 KB).

| Dato | Dónde | Si se pierde |
|---|---|---|
| `reproductor_id`, URL del nodo, código de pantalla, silencio | `UserDefaults` + copia en **Keychain** | Se restaura desde la otra copia. Si se pierden ambos, el TV genera otra identidad y **hay que volver a emparejarlo** (§6.1) |
| Última copia de la pantalla | `Caches/turnos/ultima-pantalla.json` | **tvOS puede purgar Caches.** Al arrancar sin red y sin copia, la pantalla queda vacía con el aviso |
| Media | `Caches/turnos/media/`, tope 2 GB | **También purgable.** Se vuelve a bajar; hasta entonces el video sale por streaming y la imagen queda en blanco. Sin red y purgada, no se ve |

Keychain se usa porque cuesta poco y evita reasignar pantallas. Si Keychain persiste tras borrar la app depende del sistema: no lo dé por hecho.

**La copia en disco se guarda sin la cola** (`en_curso` y `en_espera` vacíos): no quedan nombres en el equipo.

**La caché no detecta archivos reemplazados:** se identifica por URL. Si se cambia el archivo de una pieza conservando su URL, el TV sigue con el anterior hasta purgar la caché o reinstalar.

## Comportamiento

- **Emparejar:** `POST …/reproductores/emparejar` cada 3 s con `tipo: APPLE_TV`, hasta `ASIGNADO`. También acepta un `codigo_publico` escrito a mano en Ajustes.
- **Ajustes:** botón Play/Pausa del control. **No tienen clave:** quien tenga el control puede cambiar la URL.
- **Sondeo:** cada 3 s, pantalla y comandos. **Latido:** cada 20 s, con `comandos_ok`.
- **Comandos:** cada `id` corre una sola vez aunque el nodo lo repita hasta recibir el acuse. Si el latido falla, el acuse se reenvía. Un tipo desconocido se acusa y se reporta en `ultimo_error`.
- **Tres 404** seguidos en la pantalla: vuelve a emparejar y borra la copia. Un 404 de `/comandos` no cuenta.
- **Sin red:** tras 3 fallos seguidos (unos 9 s), cola vacía y aviso discreto; diseño y media siguen. Volviendo la red, se recupera sola.
- **Llamado:** sin SSE, se deduce de un turno en `LLAMADO` con huella nueva (`id`, `llamadas`, `llamado_en`). Dura 12 s y suena la campana si `sonido` es verdadero y no está silenciado. Puede tardar hasta 3 s. El primer sondeo al abrir no suena.
- **`paso` del latido:** empieza en 0, como en `reproductor-guion.ts`. El contrato no lo fija.
- **`modo` del latido:** siempre `NODO`.
- **`volumen`:** 100 o 0 según el silencio. No refleja el volumen físico del televisor, que la app no controla.
- **Pantalla sin guion:** vista armada desde `layout` con los bloques por defecto del editor. Es una aproximación, **no** el diseño clásico de la web.

## Diferencias con la pantalla web

| Tema | Aquí |
|---|---|
| CROQUIS, QR, NOTIFICACIONES | En blanco y en `ultimo_error` |
| Piezas YouTube, Vimeo, HTML, CURSO, TEXTO, AUDIO | Se saltan y se reportan |
| SVG (incluido el logo por defecto `logos/logo_alianza.svg`) | tvOS no lo decodifica: en blanco y reportado. **Use PNG en los bloques LOGO** |
| Voz, avisos a pantalla completa, perifoneo, cama y música de fondo | No implementados. Solo campana |
| Reporte de emisiones (`/emision`) | No implementado: **las piezas de este TV no suman en los reportes de publicidad** |
| Rotación de publicidad | Sigue al bloque entre vistas; la web la reinicia en cada cambio de vista |
| Tipografía | Del sistema (la web usa Manrope). Los anchos varían un poco |
| Degradados | Dirección igual al ángulo; los extremos no calculan la esquina exacta como CSS |

## Lista de comprobación en equipo real

**Compilar**
- [ ] `xcodegen generate` funciona y `project.yml` no necesita cambios
- [ ] Compila sin errores para tvOS 16 y corre en el simulador
- [ ] `TurnosCoreTests` pasa en el Mac
- [ ] Se agregó el ícono y la subida a App Store Connect valida

**Red**
- [ ] tvOS muestra o no el aviso de **red local** (`NSLocalNetworkUsageDescription`). Si aparece, alguien debe aceptarlo con el control: verificar cómo se comporta con Single App
- [ ] HTTP a `http://<ip>:8787` funciona con `NSAllowsLocalNetworking`, en la API **y en AVPlayer**
- [ ] Empareja de punta a punta con el nodo real, y la asignación llega desde Control Oficina

**Fidelidad y reproducción**
- [ ] Comparar lado a lado con la web cada bloque en 1080p y 4K: posiciones, letras y radios
- [ ] Sin franjas por overscan del televisor
- [ ] Video MP4 y H.265 en pantalla, con audio y silenciado, encadenando piezas; un video único vuelve a empezar
- [ ] Transiciones de guion sin parpadeo, y salto al llamar y regreso
- [ ] La marquesina fluye; medir CPU y temperatura en varias horas
- [ ] La campana suena por HDMI y no corta el audio del video

**Comandos y estado**
- [ ] `identificar` (10 s), `recargar`, `silenciar`, `activar_audio`, `aplicar_diseno`
- [ ] El panel muestra `EN_LINEA` y luego `CAIDA` al desconectar; `ultimo_error` llega

**Resistencia**
- [ ] La pantalla no se atenúa ni entra el protector en 24 h (`isIdleTimerDisabled`); **revisar además si el televisor o el Apple TV se apagan por su ajuste de reposo**
- [ ] Desconectar la red: cola vacía y aviso en unos 9 s; al volver, se recupera sin tocar nada
- [ ] Reiniciar el equipo sin red: arranca con la copia (si no se purgó)
- [ ] Tras cortar la luz, ¿la app abre sola? Solo se espera con Single App: **verificar**
- [ ] Keychain se lee tras reinicio sin que nadie use el control
- [ ] Llenar el disco para forzar la purga de Caches y verificar la recuperación
- [ ] Single App en un equipo supervisado: no se sale con Atrás ni TV
- [ ] Sonda de memoria: varias horas rotando video, sin crecimiento
