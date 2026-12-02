# Agente de huella — guía para Soporte TI (paquete v26)

La web (tesoro.tuapo.co) captura la huella hablando con un programa del equipo
(el **agente**, en `127.0.0.1:52181`). Desde la v26 el agente arranca solo para
**cualquier usuario de Windows** y un **vigilante** lo relanza si se cierra o se
cuelga. Si algo falla, la web lo informa al servidor y llega una alerta por
WhatsApp cuando se repite.

## Instalar o actualizar (una vez por equipo)

1. Descomprimir el ZIP en cualquier carpeta y doble clic en **`INSTALAR.cmd`**.
2. Aceptar **las ventanas de permiso de administrador** (una para registrar el
   arranque, otra solo si hay que instalar el driver del lector).
   - Sin administrador la instalación sigue, pero el arranque queda **solo para
     ese usuario** (el instalador lo avisa en amarillo). Repetir luego con
     credenciales de TI: `INSTALAR.cmd /forzar`.
3. Al final debe decir **`agente activo · motor NATIVO dpfpdd`**.

Queda instalado en `C:\TuApo\agente-huella`, con:

| Pieza | Qué hace |
|---|---|
| Tarea programada `\TuApo\Agente de huella` | Al iniciar sesión cualquier usuario lanza el vigilante en su sesión; se repite cada 10 min por si alguien lo cerró |
| Inicio común (`C:\ProgramData\...\StartUp\TuApo - Agente de huella.vbs`) | Respaldo, por si una directiva bloquea las tareas programadas |
| `vigilante-huella.ps1` | Cada 20 s: si nadie escucha en 52181 arranca el agente; si no contesta ~2 min, lo reinicia |
| `huellero-agente.ps1` | El agente (sin ventana) |

## Cuando un equipo falla

Ejecutar **`ESTADO.cmd`** (en `C:\TuApo\agente-huella`). Dice en verde/rojo:
agente, vigilante, tarea programada, si responde y si ve el lector.

| La web / la alerta dice | Causa | Qué hacer |
|---|---|---|
| **Chrome bloquea el acceso al lector** (`sin-permiso`) | Chrome 142+ pide permiso para hablar con el equipo y alguien pulsó «Bloquear» | Candado junto a `tesoro.tuapo.co` → **Aplicaciones en el dispositivo** (o **Acceso a la red local**) → Permitir → recargar la página |
| **El agente no responde** (`sin-agente`) | No está corriendo o es un paquete viejo | `ESTADO.cmd`. Si falta la tarea programada → `INSTALAR.cmd /forzar` como administrador. Si está todo en verde y aun así no responde, ver los registros |
| **Lector desconectado** (`sin-lector`) | El agente funciona pero Windows no ve el U.are.U | Cambiar el cable USB de puerto; en el Administrador de dispositivos debe salir «U.are.U». Luego «Reintentar detección» en la web |
| **Otro error de captura** (`otro`) | Dedo no puesto a tiempo, lector ocupado, DLL faltante | `VER-LOG.cmd` muestra lo que hace el agente |

Registros: `C:\TuApo\agente-huella\agente.log` (agente) y
`C:\TuApo\agente-huella\logs\vigilante-<usuario>.log` (vigilante).

**Varios usuarios a la vez en el mismo equipo** (cambio rápido de usuario): el
puerto es uno solo por equipo, así que el agente corre en la sesión del primero
que entró. Si ese usuario cierra sesión, el vigilante del otro toma el relevo en
unos 20 s. Si el primero solo «bloqueó» la pantalla y su agente falla, cerrar su
sesión (o reiniciar el equipo).

## Ver qué equipos fallan (servidor)

```bash
/var/www/produccion/microservices/scripts/huella-fallas.sh        # últimas 24 h
/var/www/produccion/microservices/scripts/huella-fallas.sh 72 crudo
```

En Grafana → Explore → Loki: `{service="ms-hr"} |= "HUELLA_FALLA"`.
API (con sesión): `GET https://api.tuapo.co/gestion_contratacion/huella/fallas/resumen?horas=24`.

Alertas por WhatsApp (3024670656): un mismo equipo falla 3 veces en 30 min, o
hay fallas en 2 o más sedes entre las 05:00 y las 12:00.

## Desinstalar

`DESINSTALAR.cmd`: detiene vigilante y agente, quita la tarea programada y los
lanzadores (pide administrador para la tarea). No borra la carpeta.
