<#  Detiene y quita el agente de huella: vigilante, agente, tarea programada y
    lanzadores de Inicio. No borra la carpeta C:\TuApo\agente-huella.
    Quitar la tarea y el Inicio comun requiere administrador: si no se esta
    elevado, se pide en un proceso aparte. Guardar con BOM. #>
param([switch] $Elevado)
$ErrorActionPreference = 'Continue'

if (-not $Elevado) {
  # 1 · procesos de esta sesion (primero el vigilante, o relanza al agente)
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue)
  foreach ($patron in '*vigilante-huella*', '*huellero-agente*') {
    $procs | Where-Object { $_.CommandLine -like $patron } | ForEach-Object {
      try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch { }
    }
  }
  # 2 · lanzador del usuario
  Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup" -Filter '*uella*' -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue
  Write-Host '  Agente y vigilante detenidos en esta sesion.' -ForegroundColor Green
  # 3 · tarea + Inicio comun (administrador)
  try {
    Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden `
      -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',"`"$PSCommandPath`"",'-Elevado'
    Write-Host '  Tarea programada y arranque comun quitados.' -ForegroundColor Green
  } catch {
    Write-Host '  Sin permiso de administrador: la tarea programada sigue (TI puede quitarla).' -ForegroundColor Yellow
  }
  exit 0
}

# Parte elevada
try { Unregister-ScheduledTask -TaskPath '\TuApo\' -TaskName 'Agente de huella' -Confirm:$false -ErrorAction Stop } catch { }
Get-ChildItem (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\StartUp') -Filter '*uella*' -ErrorAction SilentlyContinue |
  Remove-Item -Force -ErrorAction SilentlyContinue
# Agentes/vigilantes de OTRAS sesiones (solo un administrador puede).
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*vigilante-huella*' -or $_.CommandLine -like '*huellero-agente*' } |
  ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch { } }
