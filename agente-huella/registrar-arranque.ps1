<#
  ARRANQUE PARA TODOS LOS USUARIOS (se ejecuta ELEVADO, como administrador)
  ========================================================================

  setup.ps1 lo lanza en un proceso aparte con "Ejecutar como administrador";
  el resto de la instalacion sigue corriendo como el usuario normal.

  Deja, de forma idempotente:
    1. Permiso de Modificar para "Usuarios" en la carpeta del agente: cualquier
       usuario de Windows escribe agent.log, logs\ y el shim precompilado.
    2. Tarea programada \TuApo\Agente de huella: al iniciar sesion CUALQUIER
       usuario (grupo Usuarios, token interactivo, sin elevar) lanza el
       vigilante en SU sesion. Repite cada 10 min: si alguien mato el
       vigilante, vuelve solo (una segunda copia sale al instante por mutex).
    3. Respaldo en la carpeta Inicio COMUN (todos los usuarios), por si una
       directiva de dominio bloquea las tareas programadas.

  Escribe el resultado en arranque.json, que setup.ps1 lee para informar.
  Sintaxis PowerShell 5.1. Guardar con BOM.
#>
param(
  [string] $Carpeta = 'C:\TuApo\agente-huella'
)

$ErrorActionPreference = 'Continue'
$vbs = Join-Path $Carpeta 'iniciar-oculto.vbs'
$res = [ordered]@{ fecha = (Get-Date).ToString('yyyy-MM-dd HH:mm'); permisos = $false; tarea = $false; repeticion = $false; inicioComun = $false; errores = @() }

# SID de BUILTIN\Users traducido al nombre local ("Usuarios" en Windows en espanol).
$sidUsuarios = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-545')
$grupo = 'BUILTIN\Users'
try { $grupo = $sidUsuarios.Translate([System.Security.Principal.NTAccount]).Value } catch { }

# 1 · Permisos de la carpeta
try {
  & icacls.exe $Carpeta /grant '*S-1-5-32-545:(OI)(CI)M' /T /C /Q | Out-Null
  $res.permisos = ($LASTEXITCODE -eq 0)
  if (-not $res.permisos) { $res.errores += "icacls devolvio $LASTEXITCODE" }
} catch { $res.errores += ('icacls: ' + $_.Exception.Message) }

# 2 · Tarea programada
function Registrar([bool]$conRepeticion) {
  $accion  = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`"" -WorkingDirectory $Carpeta
  $disparo = New-ScheduledTaskTrigger -AtLogOn
  if ($conRepeticion) {
    $rep = (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 10)).Repetition
    $disparo.Repetition = $rep
  }
  $quien   = New-ScheduledTaskPrincipal -GroupId $grupo -RunLevel Limited
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
               -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances Parallel -StartWhenAvailable
  Register-ScheduledTask -TaskPath '\TuApo\' -TaskName 'Agente de huella' -Action $accion -Trigger $disparo `
    -Principal $quien -Settings $ajustes -Description 'Mantiene vivo el agente local del lector de huella (TuApo) en la sesion de cada usuario.' `
    -Force -ErrorAction Stop | Out-Null
}
try {
  Registrar $true
  $res.tarea = $true; $res.repeticion = $true
} catch {
  $res.errores += ('tarea con repeticion: ' + $_.Exception.Message)
  try { Registrar $false; $res.tarea = $true } catch { $res.errores += ('tarea: ' + $_.Exception.Message) }
}

# 3 · Inicio comun (respaldo). Apunta por ruta absoluta al .vbs instalado.
try {
  $comun = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\StartUp'
  Get-ChildItem $comun -Filter '*uella*' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
  @"
' Lanza el vigilante del agente de huella de TuApo para cualquier usuario.
' Generado por registrar-arranque.ps1; no editar a mano.
CreateObject("WScript.Shell").Run "wscript.exe ""$vbs""", 0, False
"@ | Set-Content -Path (Join-Path $comun 'TuApo - Agente de huella.vbs') -Encoding ASCII
  $res.inicioComun = $true
} catch { $res.errores += ('inicio comun: ' + $_.Exception.Message) }

try { $res | ConvertTo-Json | Set-Content -Path (Join-Path $Carpeta 'arranque.json') -Encoding UTF8 } catch { }
if ($res.tarea -or $res.inicioComun) { exit 0 } else { exit 1 }
