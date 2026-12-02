# Adaptador Chromecast clásico

> **EXPERIMENTAL. Requiere internet: sin confirmar.**
> Nunca se ha ejecutado contra un Chromecast real. No se ofrece como opción garantizada.
> Para comprar equipo nuevo, la recomendación es Google TV o TV Box Android con la APK `reproductor-tv` (§6.2 del plan).

## Qué hay

| Archivo | Qué es |
|---|---|
| `index.js` | Cliente CASTV2 sin dependencias: `crearCast({appId, log})` |
| `castmessage.js` | Marco de 4 bytes y protobuf `CastMessage`, a mano |
| `receptor/index.html`, `receptor/receptor.js` | Receptor personalizado. **Sin desplegar ni registrar** |
| `test/` | Pruebas con un simulador propio |
| `piloto-lanzar.js` | Línea de comandos para el piloto; el nodo no lo usa |
| `PILOTO-CHROMECAST.md` | Lista de pasos con equipo real |

## Uso

```js
const { crearCast } = require('./cast');
const cast = crearCast({ appId: 'XXXXXXXX', log: console });
cast.on('error', (e) => console.warn(e.codigo, e.message));
await cast.lanzar({ ip: '192.168.1.50', urlPantalla: 'http://192.168.1.10:8787/tv/?pantalla=PAN1' });
cast.estado();          // incluye experimental: true y requiereInternet: 'SIN_CONFIRMAR'
await cast.detener();
```

- **Destino:** solo IPv4 privada (10/8, 172.16/12, 192.168/16). Rechaza con `IP_NO_PRIVADA` nombres, IPv6, loopback y link-local.
- **URL:** solo `http(s)://<IP privada>/tv…`. Añade `tipo=CHROMECAST` si falta. El receptor repite esta validación, porque cualquier emisor de la LAN puede hablarle.
- **Estados:** `INACTIVO`, `CONECTANDO`, `LANZANDO`, `ACTIVO`, `RECONECTANDO`, `DESPLAZADO`, `ERROR`.
- **Eventos:** `error` (`.codigo`), `estado`, `activo`, `reconectando` (`{intento, esperaMs}`), `desplazado`. Sin oyente de `error`, el fallo queda en `log` y `estado().ultimoError`, y no tumba el proceso.
- **`lanzar()`** rechaza si falla el primer intento, pero sigue reintentando con espera creciente (1 s a 60 s) hasta `detener()`. La excepción es `URL_RECHAZADA`, que es definitiva.
- **Reconexión:** si el receptor sigue vivo, se reengancha sin recargarlo. Si otra app ocupa el equipo, queda `DESPLAZADO` y no se la arrebata; retoma cuando quede libre.
- **`ACTIVO` no significa «se ve».** `urlConfirmada` solo dice que el receptor acusó recibo, y `onload` del iframe también dispara con páginas de error. **El estado real sale del latido de `/tv` en el Monitor (§6.4).**

## Pruebas

```bash
cd nodo-oficina/cast && node --test 'test/*.test.js'
```

Necesitan `openssl` para generar un certificado desechable al correr; no se versiona ninguno.

**Validan el protocolo contra un simulador propio, no contra Google.** El simulador y el cliente salen de la misma lectura de la descripción comunitaria: si esa lectura está mal, ambos fallan igual y las pruebas pasan. La rama de navegador del receptor corre con `document` y SDK falsos; no prueba CAF ni el navegador del equipo.

## Limitaciones conocidas

- **Sin autenticación del equipo.** `rejectUnauthorized:false` hace falta por sus certificados propios, y no se implementa `deviceauth`. Otro host de la LAN con esa IP recibiría la URL de la pantalla.
- **El protocolo no es API pública.** CASTV2 se tomó de descripciones comunitarias, y Google podría cambiarlo.
- **Integración pendiente fuera de esta carpeta:** el nodo aún no llama a este adaptador. `publico/tv/tv.js` ya lee `tipo` y `pantalla` de la URL. Para abrirlo en iframe, el nodo no debe enviar `X-Frame-Options` ni un `frame-ancestors` que lo impida.
- **Identidad:** no se confía en `localStorage` para saber qué pantalla es; va `pantalla=` en la URL, porque en este equipo su persistencia está sin confirmar.

## Investigación

Consultada el 2-nov-2026. Marcas: **[Doc]** documentación consultada; **[Comunidad]** fuente no oficial; **[Inferencia]** razonamiento propio, sin probar.

### Registro

- **[Doc]** Un receptor personalizado debe registrarse para obtener un ID de aplicación. La cuenta cuesta **USD 5, no reembolsables**. [Registro](https://developers.google.com/cast/docs/registration)
- **[Doc]** Un receptor sin publicar solo corre en equipos registrados por **número de serie**. Tras registrarlo hay que esperar 15 minutos y reiniciar el equipo. Al publicarlo queda disponible para todos los equipos Cast. [Registro](https://developers.google.com/cast/docs/registration)

### URL del receptor

- **[Doc]** En desarrollo puede usar HTTP; al publicar debe ser HTTPS. Puede estar en una IP interna (NAT), pero no en `localhost`. [Registro](https://developers.google.com/cast/docs/registration), [Receptor básico](https://developers.google.com/cast/docs/web_receiver/basic)
- **[Doc]** El SDK se carga desde `//www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js`. [Receptor básico](https://developers.google.com/cast/docs/web_receiver/basic)
- **[Inferencia]** Un receptor publicado no puede vivir en el nodo, salvo que el nodo tenga HTTPS con un certificado que el equipo acepte. Sin publicar, sí podría servirse por HTTP en la LAN (caso D), a cambio de registrar cada equipo por serie.

### Contenido mixto HTTPS → HTTP

- **[Doc W3C]** Lo que no se puede actualizar es contenido bloqueable; XHR y scripts se nombran. Por exclusión, también `iframe`, `fetch` y WebSocket. Una navegación de nivel superior **no** se considera contenido mixto. Una URL con IP como host no se actualiza a HTTPS. [Mixed Content](https://www.w3.org/TR/mixed-content/)
- **[Inferencia]** Un receptor HTTPS no puede poner `http://<ip>:8787` en un iframe ni pedirle datos. Por eso `receptor.js` elige:
  - receptor HTTP o nodo HTTPS: `IFRAME`, conserva SDK y canal;
  - receptor HTTPS con nodo HTTP: `NAVEGACION` (`location.replace`), que evita el bloqueo pero abandona el SDK y el canal con el nodo.
- **Sin confirmar:** si el firmware de Cast mantiene viva una app que navegó fuera de su página. Ninguna documentación consultada lo trata.
- **[Inferencia]** HTTPS en el nodo con dominio público apuntando a la IP privada evitaría el contenido mixto, pero sin internet exige DNS local. Hay reportes de que el equipo usa DNS fijos de Google (8.8.8.8) **[Comunidad, anecdótico]**: [foro](https://tech.churchofjesuschrist.org/forum/viewtopic.php?p=129605), [DNSOP](https://mailarchive.ietf.org/arch/msg/dnsop/WCVv57IizUSjNb2RQNP84fBclI0). Esto no se implementó.

### Modo sin internet: «sin confirmar»

Ninguna página oficial consultada dice que un receptor personalizado arranque o siga vivo sin internet, ni tampoco lo niega. Lo que habría que comprobar:

| Punto | Estado |
|---|---|
| SDK desde `gstatic.com` sin internet | **Sin confirmar.** No se encontró caché ni copia local documentada |
| Traducir ID de aplicación a URL sin Google | **Sin confirmar.** [Inferencia] parece requerir a Google; la documentación no lo describe |
| Receptor ya cargado al cortar internet | **Sin confirmar** (caso B) |
| Arranque del equipo sin internet | **Sin confirmar.** Hay reportes de que no arranca bien sin DNS [Comunidad, anecdótico] (caso C) |
| `disableIdleTimeout` en una app sin medios | **Sin confirmar.** La referencia lo describe para «después de que para la reproducción». [CastReceiverOptions](https://developers.google.com/cast/docs/reference/web_receiver/cast.framework.CastReceiverOptions) |
| Otras vías sin internet | Solo firmware modificado en fuentes no oficiales ([rCast](https://www.xda-developers.com/turn-your-1st-gen-chromecast-into-a-stand-alone-media-player/)). No aplica |

### Otras decisiones con base

- **[Doc]** `customNamespaces`, `disableIdleTimeout` y `skipPlayersLoad`: [CastReceiverOptions](https://developers.google.com/cast/docs/reference/web_receiver/cast.framework.CastReceiverOptions). `maxInactivity` no se fija porque la guía recomienda evitarlo en producción: [Funciones básicas](https://developers.google.com/cast/docs/web_receiver/core_features). Allí también está el prefijo `urn:x-cast:` y el límite de 64 KB, usado como máximo de marco.
- **[Comunidad]** Marco, campos de `CastMessage`, canales, `sender-0`/`receiver-0`, y latido de «unos 5 segundos»: [node-castv2](https://github.com/thibauts/node-castv2).
- **[Inferencia]** Que el equipo envíe `RECEIVER_STATUS` sin pedirlo, que `namespaces` aparezca en el estado cuando arranca el receptor, y que `sendCustomMessage` llegue a `sender-0`. El simulador lo asume; el piloto lo verifica.
