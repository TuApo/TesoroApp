# Nodo de Oficina

Servidor local de turnos, televisores y kiosco, para que la oficina siga sin internet. El contrato está en
`microservices/PLAN-TURNOS-NODO-OFICINA.md` (§3, §4, §5, §8.1 y §9). JS plano; corre con Node, sin Electron.

```
index.js            arrancarNodo(): junta todo. También es la línea de comandos
electron.js         adaptador para la app de escritorio (§8.1)
lib/db.js           SQLite WAL; sqlite3 o, si no carga, node:sqlite
lib/motor.js        máquina de estados: port de TurnoService, TurnoMapper y ReglasCierre
lib/sse.js          reparto de eventos, como EventoHub
lib/baliza.js       baliza UDP firmada (8788) y su cliente
lib/util.js         fechas, firmas, IP privada, cifrado en reposo
sync/nube.js        cliente de §9.1 y §9.2
sync/espejo.js      foto, cambios y media por sha256
sync/oplog.js       op_log persistente e idempotente
sync/modos.js       NUBE / ISLA / RECONCILIANDO
http/app.js         API, reproductor /tv y bundle
instalar-nodo.ps1   firewall, tarea programada, sin suspensión
test/               pruebas y simulador de la nube
descubrimiento/ cast/ publico/tv/   de turnos-reproductores
```

## Levantarlo contra el simulador

Dos terminales, desde `TesoroApp/`:

```bash
node nodo-oficina/test/simulador-nube.js 8199
```

```bash
NODO_URL_NUBE=http://127.0.0.1:8199 NODO_PUERTO=8787 NODO_DATOS=/tmp/nodo-prueba NODO_CODIGO_REGISTRO=REGISTRO1 node nodo-oficina/index.js
```

Ya registrado, `NODO_CODIGO_REGISTRO` se ignora. El simulador reinicia sus datos en cada arranque: si se reinicia,
borre también `NODO_DATOS`, porque el nodo guardaría un `nodo_id` que el simulador ya no conoce.

Una pantalla de prueba, con el simulador y el nodo arriba:

- TV ligero: `http://127.0.0.1:8787/tv/?pantalla=TV-SALA`
- Angular: `http://127.0.0.1:8787/pantalla/TV-SALA` (redirige a `/#/pantalla/TV-SALA`; requiere `dist/tesoreria/browser`)
- Kiosco: `http://127.0.0.1:8787/kiosco/KIOSCO-1`

### Variables

| Variable | Por defecto | Qué es |
|---|---|---|
| `NODO_URL_NUBE` | lo guardado | Base de la API, sin barra final |
| `NODO_DATOS` | `./nodo-datos` | `nodo.db`, `media/`, `llave.bin` |
| `NODO_PUERTO` / `NODO_HOST` | `8787` / `0.0.0.0` | Puerto 0 = cualquiera libre |
| `NODO_CODIGO_REGISTRO`, `NODO_NOMBRE` | | Registro al arrancar |
| `NODO_NUMERO_BASE` | el de la foto, 501 | §4.2 |
| `NODO_LIMITE_MEDIA_GB` | 20 | §6.6 |
| `NODO_BUNDLE` | `../dist/tesoreria/browser` | Web servida |
| `NODO_LATIDO_MS`, `NODO_CAMBIOS_MS` | 15000, 2000 | Solo para pruebas |
| `NODO_SIN_BALIZA`, `NODO_SIN_DESCUBRIMIENTO` | | Apagan esos servicios |
| `NODO_SQLITE3_PATH` | | Carpeta de otro `sqlite3` |
| `NODO_SQLITE_DRIVER=node` | | Fuerza `node:sqlite` |
| `NODO_TZ` | `America/Bogota` | Zona de `fecha` y de los `LocalDateTime` |

## Simulador de nube para las otras sesiones

`test/simulador-nube.js` implementa §9.1 (firma real), §9.2, §9.3 (idempotencia y regla del más avanzado), el kiosco y el
QR 409 de §9.7. Datos fijos: oficina, un área, servicios `A` y `B`, dos puestos, una pantalla, un kiosco y una pieza.
Código de registro `REGISTRO1`, pantalla `TV-SALA`, kiosco `KIOSCO-1`, cartel `CARTEL-1`. Los UUID salen en `GET /__sim/estado`.

**No sustituye a ms-turnos:** no hay MySQL ni Kafka, y solo cubre lo que usa el nodo (no sirve las rutas JWT del panel, por
ejemplo). Pasar contra él prueba que se cumple el contrato escrito, no que el contrato y Java coincidan.

Control sin autenticación:

| Llamada | Efecto |
|---|---|
| `POST /__sim/cortar`, `POST /__sim/restaurar` | Internet caído y de vuelta (corta sockets) |
| `GET /__sim/estado` | Nodo, turnos, operaciones, cesiones, códigos e ids |
| `POST /__sim/turno` `{servicio_id?,canal?}` | Emite en la nube, numerando desde 1 |
| `POST /__sim/turno/{id}` `{estado:…}` | Mueve un turno en la nube |
| `POST /__sim/config` | Cambia `firma_config`: el nodo pide foto |
| `POST /__sim/comando` `{comando}` | Comando en la respuesta del próximo latido |
| `POST /__sim/codigo` `{codigo?}` | Nuevo código de registro |
| `POST /__sim/asignar` `{codigo_emparejamiento}` | Asignación de TV hecha en la web |
| `POST /__sim/fallos` | `{cortarTrasAplicar:n, cortarEnTipo:'turno.llamar', demoraOpMs, fallarOps5xx, revocado, cursorVencido, ignorarRange, cortarKiosco}` |

Desde código: `const { SimuladorNube } = require('./test/simulador-nube'); const sim = await new SimuladorNube().iniciar();`

## Usarlo desde Electron (§8.1)

```js
const { arrancarNodo, escucharBaliza } = require('./nodo-oficina/electron');
const { url, detener } = await arrancarNodo({ dirDatos, logger });
const detenerBaliza = escucharBaliza({ onNodo, secreto: secretoBaliza }); // onNodo({ ip, puerto, modo, nodo_id })
```

El nodo de la tarea programada es otro proceso (§3). Este adaptador lo arranca dentro de la app mientras la tarea no esté instalada.

**La baliza exige `secreto`.** El equipo lo recibe como `secreto_baliza` al emparejarse. Sin él, `escucharBaliza` no llama nunca a `onNodo`: creerle a una baliza sin firma
haría que cualquiera en la LAN se llevara el `X-Token-Equipo`. Antes de emparejar se usa la IP escrita a mano y `GET /api/v1/nodo/info`.

## Peticiones de asesores

Cabeceras `X-Token-Equipo` y `X-Usuario-Id` (o el `Authorization: Bearer` de siempre: se lee `sub` sin validar). Si el usuario no está en el roster,
mande también `X-Usuario-Nombre` con `encodeURIComponent`. En modo `NUBE` las escrituras responden `409 NODO_EN_NUBE`: el asesor va a la nube.

## Pruebas

```bash
cd nodo-oficina && node --test --test-force-exit test/modos.test.js test/api.test.js
```

Con 45 s reales, en vez de `latir()` a mano:

```bash
cd nodo-oficina && node --test --test-force-exit test/corte-real.test.js
```

Lo que no se puede probar aquí: [NO-VERIFICADO-WINDOWS.md](NO-VERIFICADO-WINDOWS.md).

## Decisiones a revisar

- **Roster incompleto (§9.2).** Trae solo a quien ms-turnos conoce, sin roles. Un asesor que entra por rol no está: si se le rechazara, no podría trabajar sin internet.
  Se acepta en equipo emparejado, y cada operación queda con `usuario_id` y `equipo_id`. Por eso tampoco se aplican en ISLA las restricciones de área por rol.
- **Kiosco con la nube sin contestar en `NUBE`.** Se emite local (`A-501`) para no dejar a la persona sin turno. Si la nube ya lo había creado y se perdió la respuesta, `idempotency_key` evita el duplicado y el nodo pasa lo pendiente al id real; ese tiquete en papel dice `A-501` y el turno vivo es otro código: la persona queda con un número que la TV no cantará. Es raro, pero queda abierto.
- **Seguimiento público (`/turno/{id}`)** va recortado, sin PII. En la nube sale completo; aquí viaja por HTTP (§10).
- **Emparejar TV:** `/reproductores/emparejar` (§6.5) es local y vale en cualquier modo. Sus códigos suben en el latido y la asignación web baja en la respuesta. `/emparejar` (§9.6) se reenvía a la nube y en ISLA da 503.
- **Espejo por sondeo de `cambios` (2 s) + SSE de la nube como disparador:** el SSE solo acelera; los turnos entran por `cambios`, que lleva `version` y evita cantar dos veces.
