# Descubrimiento (plan §6.3)

Escanea mDNS (`_googlecast._tcp`, `_airplay._tcp`, `_androidtvremote2._tcp`) y SSDP DIAL. Sin dependencias. Solo guarda nombre, IP, modelo y tipo, con las marcas `servicios` y `visto_en`. La lista sale con la forma de §8.1: `id` (la IP), `pantalla_id` (de `op.pantallaDe`) y `requiere_internet: null` (sin confirmar).
**Detectado no significa que funcione:** el estado sale solo del latido (§6.4).

```js
const { crearDescubrimiento } = require('./descubrimiento');
const desc = crearDescubrimiento({ log: console.log });
desc.iniciar();                                  // ahora y cada 5 min
// Dentro del servidor, DETRÁS del control de token_equipo (no autentica):
if (desc.manejadorHttp(req, res)) return;        // GET equipos-detectados, POST equipos-detectados/escanear
```

Tipos: `ANDROID_TV | CHROMECAST | CAST_INTEGRADO | APPLE_TV | AIRPLAY | DIAL`. Salen de lo que el equipo anuncia; sin equipos reales, la clasificación solo está probada con paquetes simulados.

Pruebas: `node --test --test-force-exit test/descubrimiento.test.js`
