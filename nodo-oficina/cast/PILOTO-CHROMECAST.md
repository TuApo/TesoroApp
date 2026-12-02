# Piloto Chromecast clásico con equipo real

> **EXPERIMENTAL. Requiere internet: sin confirmar.** Este piloto decide ese estado. Sin él, el panel sigue mostrando «Requiere internet: sin confirmar».

Fuentes y marcas [Doc]/[Inferencia]: `README.md`. Anote cada resultado en la plantilla del final y **registre el resumen en la tabla §6.2 de `PLAN-TURNOS-NODO-OFICINA.md`, columna «Prueba»**.

## Prerrequisitos

- [ ] Chromecast clásico (anote generación y versión de firmware) y TV por HDMI.
- [ ] Cuenta en la [consola de Google Cast SDK](https://cast.google.com/publish) (USD 5, pago único, no reembolsable). **Decisión y pago de la persona responsable.**
- [ ] Receptor personalizado registrado con la URL del receptor; anote el ID de aplicación.
- [ ] Número de serie del equipo registrado en la consola. Espere 15 minutos y reinicie el Chromecast desconectándolo de la corriente (según la documentación).
- [ ] Carpeta `receptor/` publicada donde el equipo la alcance: HTTPS público para casos A a C, LAN para el D.
- [ ] **Red aislada:** router propio, con Wi-Fi solo para la prueba, conectado a internet por un único cable WAN que se pueda desconectar. No use la red de la oficina.
- [ ] PC con el nodo en IP fija de esa red, con `http://<ip-nodo>:8787/tv/` abriendo en un navegador normal y una pantalla asignada.
- [ ] Monitor de Control Oficina a la vista y cronómetro. Si el Monitor aún no existe, use los registros del nodo.
- [ ] `piloto-lanzar.js` guardando salida: `node piloto-lanzar.js <APP_ID> <IP_CAST> "http://<ip-nodo>:8787/tv/?pantalla=<codigo>" | tee piloto-<caso>.log`

Si el equipo se configura con Google Home, hágalo con internet: configurarlo sin él no es parte de esta prueba.

## Caso A: con internet

Si este caso falla, los demás no tienen sentido: corrija o cierre el piloto.

1. Internet conectado; TV en la pantalla de reposo del Chromecast.
2. Ejecute `piloto-lanzar.js` y cronometre hasta que `/tv` se vea.
3. Anote `modoApertura`. Con receptor HTTPS y nodo HTTP debería ser `NAVEGACION`.
4. **Compruebe si la app sigue viva tras navegar** (dato sin confirmar). ¿Vuelve a la pantalla de reposo? ¿Cuándo?
5. Confirme en el Monitor el latido `tipo=CHROMECAST` y `EN_LINEA`.
6. Llame un turno y mida cuánto tarda en verse (sondeo de 3 s en `/tv`).
7. Corte el nodo 2 minutos y vuelva a encenderlo: ¿`/tv` se recupera sola? Desconecte y reconecte el Wi-Fi del PC: ¿el cliente se reengancha sin recargar?
8. Ctrl-C: la TV debe volver a reposo.

## Caso B: cortar internet con el receptor ya cargado

1. Repita A hasta tener `EN_LINEA`.
2. Desconecte **solo el WAN del router**. Verifique que el PC no tiene internet y sigue viendo el Chromecast.
3. Observe 30 minutos: latido, turnos nuevos, recargas, mensajes de error, salida a pantalla de reposo.
4. Si aguanta, siga hasta completar 24 h.
5. Reconecte internet y anote el comportamiento.

## Caso C: reiniciar el Chromecast sin internet y lanzar desde el nodo

Es el caso que decide si sirve de verdad para la operación sin internet (ISLA).

1. WAN desconectado. Desenchufe el Chromecast y vuelva a enchufarlo.
2. Anote: ¿arranca? ¿Se une al Wi-Fi? ¿Mensaje en TV? ¿Responde en `<ip>:8009`?
3. Ejecute `piloto-lanzar.js`. Anote el código: `CONEXION_FALLIDA`, `LAUNCH_ERROR`, `NAMESPACE_AUSENTE`, otro.
4. Si llega `ACTIVO`, compruebe el latido en el Monitor. Sin latido, el caso falla.
5. Deje correr 10 minutos para ver si la reconexión lo logra.
6. Repita con corte de corriente de todo el conjunto (router, PC, Chromecast): así es un apagón real.

## Caso D: receptor en la LAN, si la consola lo permite

La documentación admite HTTP e IP interna para un receptor **sin publicar**. Evita el contenido mixto, y `/tv` debería abrir en `IFRAME`. No elimina la carga del SDK desde `gstatic.com`.

1. Sirva `receptor/` en la LAN, por ejemplo `python3 -m http.server 8788 -d receptor`.
2. Registre otra aplicación con `http://<ip-nodo>:8788/`. Anote si la consola la acepta y cuánto tarda en propagarse; el registro exige internet.
3. Repita A: `modoApertura` debe ser `IFRAME`. Verifique que el nodo no bloquea iframes.
4. Repita B y C. Anote qué se ve: mensaje «No cargó el SDK», pantalla negra, o intento de reabrir la última URL.
5. Anote si necesita registrar cada equipo por serie: es un costo operativo por oficina.

## Qué medir

| Medida | Cómo | Dónde |
|---|---|---|
| Primer arranque | Línea `primer arranque … ms` y cronómetro hasta ver `/tv` | A, B, C, D |
| Latido | `EN_LINEA`, huecos > 60 s, `tipo=CHROMECAST` | Monitor |
| Recargas de `/tv` no pedidas | Contar reinicios de la pantalla o de `reproductor_id` | 24 h |
| Reconexión | Tiempo hasta `ACTIVO` tras cortar Wi-Fi, nodo y corriente | A, B |
| Salidas a reposo | Hora y causa | 24 h |
| 24 h continuas | Sin intervención, con internet y sin él, por separado | A y B |
| Identidad | ¿`reproductor_id` sobrevive a reinicio? | C |
| Contenido | Imagen, video MP4 y audio de campana | A |
| Temperatura y memoria | ¿Se congela con el tiempo? | 24 h |

## Criterio

Hay dos veredictos independientes. Apruebe solo lo que vio.

**Con internet: APROBADO** si A cumple todo esto; **FALLIDO** si no:
- `/tv` visible y latido `EN_LINEA` en menos de 60 s;
- 24 h con huecos de latido < 3 minutos en total, y ninguna salida a reposo sin recuperación sola;
- recuperación sola tras cortar Wi-Fi o nodo en menos de 2 minutos desde que vuelven.

**Sin internet: APROBADO** si además B (24 h) y **C** pasan con los mismos números, incluido el apagón completo. El panel puede cambiar el estado solo con esto, y en la generación y firmware probados.
- **FALLIDO** si falla C, aunque B pase: el equipo no se recupera de un corte de corriente sin internet. Dejar en panel «Requiere internet».
- Si solo pasa B: **PARCIAL**, «aguanta un corte de internet, no un reinicio». No se ofrece para ISLA.

Con resultado fallido, el adaptador se queda experimental o se retira: no se fuerza con firmware modificado.

## Plantilla de registro

| Fecha | Modelo y firmware | Receptor (HTTPS/LAN) | Caso | Primer arranque | Modo | Latido | Recargas | Reconexión | Resultado | Responsable |
|---|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | | |

Texto para la columna «Prueba» de §6.2: `Piloto <fecha>, <modelo/firmware>: con internet <APROBADO|FALLIDO>; sin internet <APROBADO|PARCIAL|FALLIDO>. Detalle: <enlace al registro>`.

## Alternativa recomendada

**Para oficinas nuevas, compre Google TV o TV Box Android y use la APK `reproductor-tv`** (§6.2, fase 1): no depende de la consola de Google, arranca sola, guarda caché y su diseño contempla el modo sin internet. Falta probarla en equipo real, igual que este adaptador. Si un TV ya tiene HDMI libre, un TV Box barato suele resolverlo mejor que este piloto: su costo debe compararse con las horas del piloto y el registro por equipo. Conviene hacer su prueba en la misma red aislada para comparar.
