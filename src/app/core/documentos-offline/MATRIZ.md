# Documentos sin red: matriz (2-nov-2026)

Código en `core/documentos-offline`. Contrato: `microservices/PLAN-OFFLINE-ESCRITORIO-MOVIL.md`.

**Qué significa «probado».** Nada se ha ejecutado aún en un `.exe` o un APK reales, ni sin red real
(fase 3). «Spec» = unidad en Chromium headless. «Oro» = comparado con el `PdfCanvasService` real.
«No» = el código queda conectado, pero ese documento no se ha generado de punta a punta sin red.

| Documento | Generador | Electron sin red | Móvil sin red | Probado |
|---|---|---|---|---|
| Plantilla EPS canvas | `motor-eps` (TS) | Sí, con `casos-eps` descargado (servidor sin desplegar) | Igual | Oro + spec; con plantillas reales no |
| Plantilla EPS solo HTML | servidor | No: `PLANTILLA_SOLO_HTML` | No | Spec del diagnóstico |
| Firma generada por tipografía | servidor | No (§6): recuadro en blanco y aviso | No | Spec del aviso |
| Memorandos de incapacidades | servidor | No (§6) | No | No aplica |
| Contrato Apoyo y Tu Alianza, otrosíes | GCD | Sí | Sí | No |
| Ficha Técnica (básica, completa, foráneos) | GCD + `ficha-tecnica-fill` | Sí | Sí | No |
| Ficha Social | GCD + `ficha-social-fill` | Sí | Sí | No |
| Entrega de documentos / inducciones (11) | GCD jsPDF | Sí | Sí | No |
| Hoja de vida Minerva | `minerva-fill` | Sí | Sí | No |
| Manejo de imagen, Sagaro (3), Autorización de datos | GCD | Sí | Sí | No |
| Auxilio alimentación, Daños y pérdidas, cartas Tu Alianza | GCD | Sí | Sí | No |
| Carné | `carnet-*-fill` | Sí | Sí | No |
| Remisión | `remision-fill` | Sí, con el asset empaquetado; sus datos no pasan por la fuente local | Igual | Spec previa |
| Firma | `firma.dialog` con `casoLocal` | Sí | Sí | Spec del servicio; diálogo no |
| Huella | `execFile` / agente / plugin + control local | Sí | Sí con lector soportado | Spec del control; lector no |
| Foto: validación local | `ValidacionFotoLocalService` | Sí, con modelos bajados | Igual | No |
| Foto: validación IA, cotejo, OCR | servidor | No: `PENDIENTE_*` | No | No aplica |

## HTML de ms-templates (12, Apoyo)

Sin red el modo parametrizado se lee como `OFF`, así que la pantalla usa los generadores legacy. Son
formatos parecidos, **no idénticos**; negocio debe aceptar que el código y la versión del formato pueden diferir.

| Plantilla | Equivalente legacy |
|---|---|
| ficha-tecnica-trabajador | Ficha Técnica |
| contrato-obra-labor | Contrato |
| ficha-social-apoyo | Ficha Social |
| acuerdo-uso-imagen | Manejo Imagen |
| autorizacion-derechos-imagen | Manejo Imagen |
| carne-trabajador | Carnet |
| entrega-documentos-autorizaciones | Inducción / Entrega |
| clausula-alimentacion-hospedaje | Auxilio Alimentación |
| clausula-jornada-flexible | OTRO SI Jornada Laboral |
| autorizacion-tratamiento-datos | Autorización de Datos |
| **referenciacion** | **Sin equivalente** (`Referenciación` es de subida manual) |
| **programa-foraneos** | **Sin equivalente** |

`printToPDF` no existe hoy: ni `app.js` ni `preload.js` lo exponen, y Android no tiene API de bytes sin plugin.
Además el HTML lo rellena ms-templates en el servidor, así que hacen falta plantilla y relleno en el cliente.

## Pesos del conjunto `documentos`

Medidos con `node scripts/manifiesto-documentos.mjs`: Docs 3,06 MB · logos 0,61 · firmas 0,29 · fuentes 0,16 ·
MediaPipe 30,72 (incluye el segmentador opcional). **Obligatorio 19,22 MB; total 34,84 MB.**
Fondos y fuentes EPS: **sin medir**, están en la BD de producción.

## Oro EPS

`node scripts/oro-eps/comparar.mjs <dir-temporal> [--actualizar]` corre `PdfCanvasService` en local sobre una
plantilla sintética, sin BD ni contenedores (necesita `ms-hr/target/classes`). Compara texto, posición, tamaño,
inclinación e imágenes con tolerancia de 0,05 pt: 32 elementos, 0 diferencias.
