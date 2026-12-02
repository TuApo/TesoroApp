#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Convierte este PC en el servidor de la oficina (PLAN-TURNOS-NODO-OFICINA.md §3). Se corre una vez, elevado.

.DESCRIPTION
  - Regla de firewall: TCP 8787 y UDP 8788 entrantes y UDP 8788 saliente, solo desde la subred local.
  - Tarea programada al arrancar, sin sesión iniciada, con ELECTRON_RUN_AS_NODE (proceso separado de la ventana).
  - Sin suspensión con corriente.

  NO SE HA PROBADO EN WINDOWS REAL: ver NO-VERIFICADO-WINDOWS.md.
  Se puede repetir sin efectos duplicados. -Desinstalar quita firewall y tarea, y deja nodo.db y media/ intactos (I1).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File instalar-nodo.ps1 -Exe "C:\Program Files\GestionTesoreria\GestionTesoreria.exe"
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $false)][string]$Exe,
  [string]$Script,
  [string]$DirDatos = (Join-Path $env:ProgramData 'TuApo\nodo-oficina'),
  [string]$UrlNube = 'https://api.tuapo.co',
  [int]$Puerto = 8787,
  [int]$PuertoBaliza = 8788,
  [switch]$Desinstalar
)

$ErrorActionPreference = 'Stop'
$Tarea = 'TuApo Nodo de Oficina'
$ReglaTcp = 'TuApo Nodo Oficina (TCP)'
$ReglaUdpEntra = 'TuApo Nodo Oficina baliza (UDP entrada)'
$ReglaUdpSale = 'TuApo Nodo Oficina baliza (UDP salida)'

function Quitar-Reglas {
  foreach ($r in @($ReglaTcp, $ReglaUdpEntra, $ReglaUdpSale)) {
    Get-NetFirewallRule -DisplayName $r -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  }
}

if ($Desinstalar) {
  Quitar-Reglas
  Unregister-ScheduledTask -TaskName $Tarea -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Quitadas la tarea y las reglas. Los datos siguen en $DirDatos."
  exit 0
}

if (-not $Exe) { throw 'Falta -Exe: la ruta al ejecutable de la aplicación.' }
if (-not (Test-Path -LiteralPath $Exe)) { throw "No existe el ejecutable: $Exe" }
if (-not $Script) {
  # Va dentro del asar (package.json, build.files). Electron lo lee aun con ELECTRON_RUN_AS_NODE; Test-Path no puede,
  # así que aquí solo se comprueba que el asar exista.
  $Asar = Join-Path (Split-Path -Parent $Exe) 'resources\app.asar'
  if (-not (Test-Path -LiteralPath $Asar)) { throw "No existe $Asar" }
  $Script = Join-Path $Asar 'nodo-oficina\index.js'
} elseif (-not (Test-Path -LiteralPath $Script)) {
  throw "No existe el script del nodo: $Script"
}

# ── Datos ───────────────────────────────────────────────────────────────────
# La tarea corre como SYSTEM; los usuarios normales no deben leer la base ni la llave.
New-Item -ItemType Directory -Force -Path $DirDatos | Out-Null
& icacls $DirDatos /inheritance:r /grant:r 'SYSTEM:(OI)(CI)F' 'BUILTIN\Administradores:(OI)(CI)F' 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  # Windows en inglés: el grupo tiene otro nombre. El SID sirve en cualquier idioma.
  & icacls $DirDatos /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'No se pudieron fijar los permisos de la carpeta de datos.' }
}

# ── Firewall: solo la subred (§10) ──────────────────────────────────────────
Quitar-Reglas
New-NetFirewallRule -DisplayName $ReglaTcp -Direction Inbound -Protocol TCP -LocalPort $Puerto -RemoteAddress LocalSubnet -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName $ReglaUdpEntra -Direction Inbound -Protocol UDP -LocalPort $PuertoBaliza -RemoteAddress LocalSubnet -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName $ReglaUdpSale -Direction Outbound -Protocol UDP -RemotePort $PuertoBaliza -Action Allow -Profile Any | Out-Null

# ── Tarea al arrancar, sin sesión ───────────────────────────────────────────
# Las variables van en un .cmd porque una tarea programada no recibe entorno propio.
$Lanzador = Join-Path $DirDatos 'arrancar-nodo.cmd'
@"
@echo off
set ELECTRON_RUN_AS_NODE=1
set NODE_ENV=production
set NODO_DATOS=$DirDatos
set NODO_URL_NUBE=$UrlNube
set NODO_PUERTO=$Puerto
"$Exe" "$Script" >> "$DirDatos\nodo.log" 2>&1
"@ | Set-Content -LiteralPath $Lanzador -Encoding ASCII

$accion = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$Lanzador`""
$disparador = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
# Reinicia si muere; sin tope de tiempo; también con batería.
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $Tarea -Action $accion -Trigger $disparador -Principal $principal -Settings $ajustes -Force | Out-Null

# ── Sin suspensión con corriente ────────────────────────────────────────────
& powercfg /change standby-timeout-ac 0
& powercfg /change hibernate-timeout-ac 0
& powercfg /change disk-timeout-ac 0

Start-ScheduledTask -TaskName $Tarea
Start-Sleep -Seconds 5
try {
  $info = Invoke-RestMethod -Uri "http://127.0.0.1:$Puerto/api/v1/nodo/info" -TimeoutSec 10
  Write-Host "Nodo arriba. Modo: $($info.modo). IP: $($info.ip_lan). URL para los TV: http://$($info.ip_lan):$Puerto"
} catch {
  Write-Warning "La tarea se lanzó pero el nodo aún no responde. Revise $DirDatos\nodo.log"
}
Write-Host 'Reserve esta IP en el router (§3) para que la URL de los televisores no cambie.'
