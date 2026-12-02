# Informe de producción de sonido

Generado por `tools/sonidos/medir.mjs`. **No editar a mano:** se reescribe con `bash tools/sonidos/construir.sh`.
Contrato: `docs/experiencia/ESTANDAR-SONIDO.md`, secciones 2, 3, 5 y 10.

## Qué se midió

Cada archivo se decodificó **ya codificado** con ffmpeg y se midió aquí: duración por muestras, pico verdadero con sobremuestreo ×4 y reparto de energía por FFT. Los valores en pares son `webm / m4a`.

**Sin validar por oído.** Quien produjo este material no puede escuchar. Timbre, agrado, cansancio al repetirse, que el motivo se reconozca y la justeza de las melodías deben revisarse con `tools/sonidos/escucha.html`.

- Códecs: Opus/WebM con VBR restringido, 56 kbps, y AAC/M4A 56 kbps; música 48 y 56 kbps.
- Todos los archivos van a −3 dBTP como máximo: `SonidoService` aplica la columna **Nivel** y el bus de música (−12 dB). No aplicarlo dos veces.
- Límites propios para convertir «espectro» en números: energía sobre 6 kHz ≤ -20 dB, sobre 8 kHz ≤ -40 dB y bajo 300 Hz ≤ -20 dB, relativos al total.

## Eventos

La columna *Espectro* va como `>6 kHz / >8 kHz / <300 Hz` en dB, con el peor formato de cada par. *Fund.* son las frecuencias de las notas de la receta, en Hz.

| Paquete | Evento | Estándar ms | Medido ms | Pico dBTP | Techo | KB | Espectro dB | Fund. Hz | Estado |
|---|---|---|---|---|---|---|---|---|---|
| base | `ingreso` | 400–800 | 660 / 661 | −4.2 / −4.7 | −3.0 | 5.5 / 5.6 | −103.7 / −105.8 / −53.3 | 392–659 | OK |
| base | `salida` | 400–800 | 660 / 661 | −3.9 / −5.0 | −3.0 | 5.5 / 5.6 | −102.4 / −104.5 / −42.5 | 392–659 | OK |
| base | `tap` | 40–100 | 70 / 85 | −4.0 / −4.0 | −3.0 | 1.2 / 1.5 | −66.3 / −71.4 / −50.1 | 880–880 | OK |
| base | `navegar` | 40–100 | 85 / 85 | −4.0 / −3.9 | −3.0 | 1.3 / 1.5 | −70.3 / −74.9 / −45.9 | 784–784 | OK |
| base | `abrir` | 80–150 | 130 / 149 | −4.0 / −5.3 | −3.0 | 1.6 / 1.9 | −81.4 / −85.2 / −54.2 | 523–784 | OK |
| base | `confirmar` | 80–150 | 130 / 149 | −4.0 / −4.5 | −3.0 | 1.6 / 1.9 | −80.7 / −84.9 / −54.3 | 659–880 | OK |
| base | `exito` | 150–300 | 260 / 277 | −4.0 / −3.9 | −3.0 | 2.6 / 2.9 | −98.5 / −101.8 / −61.7 | 523–784 | OK |
| base | `exito-lote` | 300–500 | 460 / 469 | −3.7 / −4.3 | −3.0 | 4.1 / 4.2 | −101.7 / −104.1 / −59.9 | 392–1047 | OK |
| base | `advertencia` | 200–350 | 300 / 320 | −3.9 / −4.0 | −3.0 | 2.9 / 3.0 | −96.5 / −100.0 / −39.1 | 440–440 | OK |
| base | `error` | 250–400 | 360 / 363 | −3.9 / −4.1 | −3.0 | 3.4 / 3.4 | −98.2 / −102.2 / −43.9 | 466–659 | OK |
| base | `error-urgente` | 250–400 | 360 / 363 | −4.0 / −4.9 | −3.0 | 3.4 / 3.5 | −69.3 / −74.3 / −40.2 | 494–698 | OK |
| base | `notificacion` | 300–700 | 520 / 533 | −3.9 / −5.1 | −3.0 | 4.5 / 4.7 | −103.1 / −106.3 / −68.8 | 659–1047 | OK |
| base | `escaneo-ok` | 60–120 | 90 / 107 | −4.0 / −4.0 | −3.0 | 1.3 / 1.6 | −68.2 / −72.7 / −58.6 | 1047–1047 | OK |
| base | `escaneo-falla` | 200–300 | 260 / 277 | −4.0 / −4.1 | −3.0 | 2.6 / 2.8 | −92.9 / −96.5 / −33.6 | 440–466 | OK |
| base | `logro` | 800–1500 | 1250 / 1259 | −4.1 / −4.2 | −3.0 | 9.7 / 9.8 | −97.6 / −106.0 / −61.0 | 392–1319 | OK |
| navidad | `ingreso` | 400–800 | 720 / 725 | −4.1 / −4.0 | −3.0 | 6.0 / 6.1 | −81.8 / −93.6 / −54.9 | 392–1319 | OK |
| navidad | `salida` | 400–800 | 720 / 725 | −3.7 / −3.9 | −3.0 | 6.0 / 6.0 | −79.8 / −91.7 / −42.4 | 392–784 | OK |
| navidad | `exito-lote` | 300–500 | 480 / 491 | −4.1 / −4.0 | −3.0 | 4.2 / 4.4 | −77.6 / −89.7 / −60.0 | 392–1047 | OK |
| navidad | `notificacion` | 300–700 | 600 / 619 | −4.0 / −4.0 | −3.0 | 5.1 / 5.1 | −85.2 / −97.4 / −72.7 | 659–1047 | OK |
| navidad | `logro` | 800–1500 | 1350 / 1365 | −4.1 / −4.0 | −3.0 | 10.4 / 10.5 | −82.2 / −97.2 / −67.5 | 392–1319 | OK |
| halloween | `ingreso` | 400–800 | 740 / 747 | −4.0 / −6.4 | −3.0 | 6.1 / 6.2 | −103.1 / −104.6 / −60.3 | 392–659 | OK |
| halloween | `salida` | 400–800 | 740 / 747 | −4.2 / −4.0 | −3.0 | 6.1 / 6.3 | −103.3 / −104.9 / −49.3 | 392–659 | OK |
| halloween | `exito-lote` | 300–500 | 480 / 491 | −3.9 / −4.1 | −3.0 | 4.2 / 4.4 | −86.3 / −105.7 / −58.3 | 392–1047 | OK |
| halloween | `notificacion` | 300–700 | 620 / 640 | −4.0 / −4.0 | −3.0 | 5.2 / 5.3 | −89.9 / −100.6 / −68.2 | 659–1047 | OK |
| halloween | `logro` | 800–1500 | 1350 / 1365 | −4.1 / −4.0 | −3.0 | 10.4 / 10.6 | −45.0 / −102.7 / −60.7 | 392–1319 | OK |

## Peso por paquete (KB)

El estándar pide ≤ 60 KB por paquete. Se mide **por formato**, porque cada cliente descarga solo uno.

| Paquete | WebM | M4A | Máximo | Estado |
|---|---|---|---|---|
| base | 51.3 | 54.1 | 60 | OK |
| navidad | 31.6 | 32.2 | 60 | OK |
| halloween | 32.1 | 32.8 | 60 | OK |

## Música

El archivo arranca en el ataque de la primera nota, con la primera muestra en cero, y termina con una cola que se apaga. *Salto / fin* es la diferencia entre la última muestra y la primera, y el pico de los últimos 20 ms, ambos en dBFS; deben quedar por debajo de −40 dB. Con `el.loop` el navegador puede dejar un hueco breve, que cae sobre esa cola en silencio. El estándar no fija peso de música; aquí se limitó a 600 KB por archivo.

| Pista | Duración s | Pico dBTP | Techo | KB | Salto / fin dB | Espectro dB | Estado |
|---|---|---|---|---|---|---|---|
| `noche-de-paz` | 65.9 / 65.9 | −4.1 / −4.2 | −3.0 | 410 / 466 | −87.3 / −106.1 (webm) · −78.4 / −124.1 (m4a) | −55.8 / −78.7 / −55.5 | OK |
| `adeste-fideles` | 67.5 / 67.5 | −4.1 / −3.9 | −3.0 | 419 / 478 | −74.0 / −99.1 (webm) · −70.9 / −113.7 (m4a) | −54.2 / −89.2 / −55.7 | OK |

## Resultado

Todos los archivos cumplen los límites numéricos anteriores.

## Excepción declarada

El contrato pide fundamentales de 400 Hz a 2 kHz y también fija el motivo en sol4–do5–mi5. **Sol4 son 392 Hz**, 8 Hz por debajo. Se conservó sol4 porque la identidad sonora es explícita. Si se prefiere cumplir el rango, hay que subir el motivo una octava o transponerlo, decisión de la sesión coordinadora.

## Notas de integración

- **Lazo de pico en la codificación.** El AAC nativo de ffmpeg rebasa el pico de forma errática: hasta +3 dB en ataques fuertes, y no siempre baja al bajar la ganancia. `codificar.sh` mide cada archivo ya decodificado (`ebur128`, pico verdadero) y recodifica con menos ganancia hasta quedar ≤ −3,4 dBTP. Por eso algunos M4A suenan hasta 2,6 dB más bajos que su WebM: `base/ingreso`, `salida`, `notificacion`, `abrir` y `halloween/ingreso`. Solo afecta al respaldo AAC.
- **Duración en M4A.** Es 10 a 20 ms mayor por el relleno del último bloque AAC, que es silencio. Todas quedan dentro del rango.
- **Caché.** La regla de estáticos de `nginx.conf` marca `webm` y `m4a` como inmutables por un año, y estos nombres no llevan hash. Si se rehace un sonido después de desplegar, un cliente sin service worker (o con la caché HTTP ya llena) seguirá con el viejo. Hay dos salidas: cambiar el nombre del archivo o darle a `/sonidos/` una regla con caché corta.
- **Peso total servido.** `public/sonidos/` pesa unos 2,1 MB con ambos formatos y la música. El service worker los guarda bajo demanda (grupo `sonidos`, `lazy`), no en la instalación.

## Sin validar

- Calidad percibida de los 25 sonidos y de las 2 pistas.
- Melodías: *Noche de Paz* y *Adeste Fideles* se transcribieron de memoria. Una búsqueda de partitura abierta no dio una transcripción usable para compararlas. Revisar nota a nota con una partitura de dominio público.
- Reproducción real en Safari/iOS, WebView Android y Electron. La medición usa ffmpeg, no esos decodificadores.
- Empalme del bucle en el reproductor real.
