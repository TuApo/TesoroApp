# Estándar de sonido de TuApo

Versión 1 · 2026-11-09. Aplica a TesoroApp (web, Electron, APK) y sirve de base para las demás apps.
Los valores numéricos son criterio de diseño propio salvo donde se cita norma: no existe un estándar publicado de sonoridad para interfaz.

## 1. Principios

1. **Primero no estorbar.** Un sonido que se oye 100 veces al día debe poder pasar desapercibido.
2. **El sonido nunca es el único canal.** Todo evento sonoro tiene equivalente visual (WCAG 1.3.3).
3. **Lo operativo manda.** Turnos, alarmas de seguridad, llamadas, radio y parlante no se decoran, no cambian por temporada y no dependen del perfil de sonido.
4. **Una sola familia tímbrica:** redonda, cálida, sin imitar objetos ni usar beeps cuadrados.
5. **Si no puede sonar, se omite en silencio.** Nunca se muestra un error por audio.

## 2. Identidad sonora

Motivo TuApo de tres notas ascendentes: **sol4 – do5 – mi5**. Ingreso lo presenta completo; salida lo invierte; éxito lote y logro lo desarrollan.
Las temporadas cambian el timbre, no el contorno: el usuario sigue reconociendo qué significa cada sonido.

## 3. Catálogo

| Evento | Uso | Duración | Nivel | Esencial | Completo | Paquete de temporada |
|---|---|---|---|---|---|---|
| `ingreso` | Inicio de sesión correcto, una vez | 400–800 ms | −6 dB | Sí | Sí | Sí |
| `salida` | Cierre de sesión voluntario | 400–800 ms | −6 | Sí | Sí | Sí |
| `tap` | Clic en controles primarios | 40–100 ms | −9 | No | Sí | No |
| `navegar` | Cambio de pantalla | 40–100 ms | −9 | No | Sí | No |
| `abrir` | Se abre un diálogo | 80–150 ms | −9 | No | Sí | No |
| `confirmar` | Acción aceptada, snackbar | 80–150 ms | −6 | No | Sí | No |
| `exito` | Operación rutinaria correcta | 150–300 ms | −6 | No | Sí | No |
| `exito-lote` | Fin de proceso largo: nómina, cargues | 300–500 ms | −3 | Sí | Sí | Sí |
| `advertencia` | Requiere atención, no bloquea | 200–350 ms | −3 | Sí | Sí | No |
| `error` | Falló, se puede reintentar | 250–400 ms | −3 | Sí | Sí | No |
| `error-urgente` | Bloqueo o pérdida de sesión | 250–400 ms | 0 | Sí | Sí | No |
| `notificacion` | Mensaje dirigido a la persona | 300–700 ms | 0 | Sí | Sí | Sí |
| `escaneo-ok` | Lectura correcta, también huella y firma | 60–120 ms | −3 | Solo en pantallas de captura | Sí | No |
| `escaneo-falla` | Lectura fallida | 200–300 ms | −3 | Solo en pantallas de captura | Sí | No |
| `logro` | Celebración, carné, metas | 800–1500 ms | −6 | No | Sí | Sí |

Música de temporada: −12 dB, solo con inicio manual (WCAG 1.4.2), control visible de pausa y volumen.

El catálogo tiene 15 eventos porque incluye los pares de captura e ingreso/salida. No se agregan eventos sin actualizar este documento.

## 4. Perfiles y preferencias

- **Silencio**, **Esencial** (por defecto) y **Completo**.
- Volumen maestro, interruptor por categoría, atajo de silencio a un clic en la barra.
- Horario de silencio opcional definido por la persona.
- Claves `localStorage`: `tuapo.sonido.perfil`, `tuapo.sonido.volumen`, `tuapo.sonido.categorias`, `tuapo.sonido.horario`. Deben sobrevivir al cierre de sesión (`core/utils/safe-storage.ts`).
- La preferencia es por dispositivo en esta versión; llevarla al servidor queda como fase posterior.
- Volumen inicial 50 %; en móvil −3 dB adicionales.

## 5. Especificación técnica

| Parámetro | Valor |
|---|---|
| Pico | ≤ −3 dBTP |
| Espectro | 300 Hz – 6 kHz; fundamental 400 Hz – 2 kHz; nada punzante sobre 8 kHz |
| Formato | Opus en WebM mono 48–64 kbps; respaldo AAC en M4A |
| Peso | ≤ 60 KB por paquete, sin contar música |
| Rutas | `public/sonidos/<paquete>/<evento>.webm` y `.m4a`; música en `public/sonidos/<paquete>/musica/` |
| Paquetes | `base`, `navidad`, `halloween`; un evento sin archivo en el paquete usa `base` |
| Producción | Síntesis propia renderizada a archivo; sin grabaciones ni bancos de terceros |
| Latencia objetivo | ≤ 50 ms |

## 6. Motor

Servicio único `SonidoService` en `src/app/core/sonido/`, sin dependencias nuevas:

```ts
export type EventoSonido =
  | 'ingreso' | 'salida' | 'tap' | 'navegar' | 'abrir' | 'confirmar' | 'exito' | 'exito-lote'
  | 'advertencia' | 'error' | 'error-urgente' | 'notificacion' | 'escaneo-ok' | 'escaneo-falla' | 'logro';

tocar(evento: EventoSonido): void;
```

- Un solo `AudioContext` con `latencyHint: 'interactive'` y buses `ui`, `alerta` y `musica` hacia el máster.
- Se crea y reanuda con el primer gesto `pointerdown`/`keydown`. Se reanuda también en `visibilitychange`, en `statechange` y antes de cada reproducción (iOS puede quedar `interrupted`).
- Carga por `fetch` + `decodeAudioData` en tiempo ocioso tras el desbloqueo. Decidir el formato probando la decodificación, no con `canPlayType`. nginx responde HTML con 200 para archivos ausentes: un fallo de decodificación debe tratarse como «sin sonido».
- Cambios de ganancia con `setTargetAtTime`, nunca asignando `gain.value` en vivo.
- Máximo 2 voces; una alerta desplaza la voz más antigua; sin cola.
- Antirrepetición: 150 ms en interacción, 1000 ms en notificación, 2000 ms en error. Más de 3 notificaciones en 10 s suenan una sola vez.
- Variación en `tap` y `navegar`: ±3 % de tono y ±1,5 dB.
- Con micrófono activo, llamada, reunión, asistente de voz o video propio solo suena `error-urgente`, a −6 dB. La música baja −12 dB (100 ms entrada, 400 ms salida).
- No fijar `audioSession.type = 'playback'`: el modo silencio de iOS debe seguir mandando.

## 7. Enganches

No existe wrapper central de alertas (2.364 `Swal.fire`, 580 snackbars, 174 diálogos), así que no se migran llamadas: se observa.

| Origen | Mecanismo | Evento |
|---|---|---|
| SweetAlert2 | `MutationObserver` único sobre `.swal2-popup`, según su clase de ícono | `exito`, `error`, `advertencia` |
| Snackbar | Observador de `mat-snack-bar-container` | `confirmar` |
| Diálogos Material | `MatDialog.afterOpened` | `abrir` |
| Router | `NavigationEnd` del dashboard | `navegar` |
| Login | `login.component.ts`, éxito y error | `ingreso`, `error` |
| Logout | `sesion.service.ts`, solo si es voluntario | `salida` |
| Expulsión | `auth.interceptor.ts` (`manejar401`) | `error-urgente` |
| Notificaciones | `notification-bell` y `notification-center.service` | `notificacion` |
| Escáner, QR, firma, huella | Sus componentes | `escaneo-ok`, `escaneo-falla` |
| Procesos largos | Llamada explícita al terminar | `exito-lote` |
| Celebración | `celebracion-escena` | `logro` |

Dos sonidos por el mismo hecho: gana el primero y el segundo se descarta en una ventana de 300 ms.

## 8. Sonidos que no entran al motor por perfil

`panel-atencion`, `contexto-turnos`, `pantalla-sala`, `seguimiento`, `seguridad-vivo`, `parlante`, `agente-supervision`, `radio`, `llamada.service`, `alerta-nuevos` y las voces TTS.
En esta versión siguen como están. Deuda registrada: varios crean un `AudioContext` nuevo por sonido sin cerrarlo y sin `resume()`, y `seguridad-vivo.sonar()` sale sin avisar si el contexto está suspendido.

El motor tampoco suena en rutas públicas u operativas (`rutaSinSonido`): pantalla de sala, kiosco, parlante, turno por QR, agente del APK, acuse de alarma, escáner de documento y QR de campo.

EconomiAPP conserva su catálogo lúdico (25 sonidos) y su clave `economiapp.sonido`.

Los audios no llevan hash y nginx los guarda un año: al rehacer un sonido hay que subir `VERSION_AUDIO`.

## 9. Código a retirar

`playSound()` en cuatro componentes de incapacidades: sin llamadores y apunta a archivos que no existen.

## 10. Licencias

- Solo arreglos propios, sintetizados, de melodías en dominio público: *Noche de Paz* (Gruber †1863), *Adeste Fideles* y villancicos tradicionales de autor desconocido.
- **Prohibido** usar grabaciones de terceros. Una grabación antigua puede seguir protegida en Colombia (Ley 1915 de 2018).
- **Excluidos:** *Mi burrito sabanero* (autor identificado) y *Tutaina* (autoría contradictoria en las fuentes).
- Registrar en `public/sonidos/CREDITOS.md` el autor original y la composición de cada pista.
