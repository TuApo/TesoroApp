# Vacantes por LAN: regla de firewall y prueba

Los computadores de una oficina se cuentan cómo van los cupos cuando no hay internet (`electron-lan.js`,
`PLAN-OFFLINE-ESCRITORIO-MOVIL.md` §5). Para eso necesitan recibir tráfico entrante.

## Qué hay que abrir

| Sentido | Protocolo | Puerto | Para qué |
|---|---|---|---|
| Entrante | UDP | 47810 | Baliza de descubrimiento (firmada) |
| Entrante | TCP | 47811 | HTTPS con mTLS entre equipos del roster |

**Solo desde la subred de la oficina** (`LocalSubnet`) y solo en perfiles Dominio/Privado.

## Por qué no lo hace el instalador

El instalador corre `asInvoker`, sin administrador, y Windows exige administrador para crear reglas. Si la
regla no existe, Windows puede mostrar su aviso al abrir el puerto, y un usuario sin permisos no puede
aceptarlo. Nadie debe depender de ese aviso: **se despliega por GPO o Intune, antes de activar el flag de la oficina.**

## Cómo desplegarla

GPO: *Configuración del equipo → Directivas → Configuración de Windows → Configuración de seguridad → Windows
Defender Firewall con seguridad avanzada → Reglas de entrada*, con los mismos datos. Intune: *Seguridad de los
extremos → Firewall → Reglas de Microsoft Defender Firewall*. Equivalente en PowerShell, para un script de
Intune o para probar en un equipo (como administrador):

```powershell
New-NetFirewallRule -DisplayName "TuApo LAN vacantes (baliza)" -Direction Inbound -Action Allow -Protocol UDP -LocalPort 47810 -RemoteAddress LocalSubnet -Profile Domain,Private
New-NetFirewallRule -DisplayName "TuApo LAN vacantes (mTLS)"   -Direction Inbound -Action Allow -Protocol TCP -LocalPort 47811 -RemoteAddress LocalSubnet -Profile Domain,Private
```

La regla va por puerto y no por programa: la ruta del `.exe` por usuario (`%LOCALAPPDATA%\Programs`) cambia
con cada perfil. Si la red de la oficina Windows la clasifica como **Pública**, estas reglas no aplican: hay que
marcarla como Privada o ampliar el perfil a sabiendas.

## Qué pasa sin la regla

Nada se rompe. El equipo opera con sus cupos reservados y al volver la red sube todo. No ve a sus vecinos (y si
solo uno de los dos tiene la regla, tampoco se completa el intercambio de forma fiable). En `LanVacantesService.estado()`
se ve como `pares` vacío o con `error`.

## Comprobarlo en un equipo

```powershell
Get-NetFirewallRule -DisplayName "TuApo LAN vacantes*" | Select DisplayName,Enabled,Profile
Test-NetConnection <ip-del-vecino> -Port 47811
```

## Prueba automática (dos procesos Electron reales, red sin internet)

```bash
node --test scripts/electron-lan.test.cjs
```

```bash
docker network create --internal tuapo-lan-prueba
```

```bash
flock /var/tmp/tuapo-trabajo-pesado.lock nice -n 10 docker run --rm --init --network tuapo-lan-prueba --ulimit nofile=65536:65536 -v "$PWD":/app:ro -w /app mcr.microsoft.com/playwright:v1.49.1-noble xvfb-run -a node scripts/lan-e2e/orquestador.cjs
```

```bash
docker network rm tuapo-lan-prueba
```
