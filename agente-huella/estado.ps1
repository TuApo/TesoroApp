<#  Estado del agente de huella: proceso, vigilante, arranque y respuesta de /ping.
    Lo lanza ESTADO.cmd. Solo lee: no cambia nada. Guardar con BOM. #>
$ErrorActionPreference = 'Continue'
$destino = 'C:\TuApo\agente-huella'
function Linea($ok, $texto) { if ($ok) { Write-Host "  [OK]  $texto" -ForegroundColor Green } else { Write-Host "  [NO]  $texto" -ForegroundColor Red } }

Write-Host ''
Write-Host "  Equipo $env:COMPUTERNAME  -  usuario $env:USERNAME" -ForegroundColor White
$ver = '?'; try { $ver = ([IO.File]::ReadAllText((Join-Path $destino 'VERSION'))).Trim() } catch { }
Write-Host "  Paquete instalado: $ver" -ForegroundColor Gray
Write-Host ''

$procs = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue)
$ag = @($procs | Where-Object { $_.CommandLine -like '*huellero-agente*' })
$vg = @($procs | Where-Object { $_.CommandLine -like '*vigilante-huella*' })
Linea ($ag.Count -gt 0) ("agente corriendo en esta sesion" + $(if ($ag.Count) { " (PID $($ag[0].ProcessId))" } else { '' }))
Linea ($vg.Count -gt 0) ("vigilante corriendo en esta sesion" + $(if ($vg.Count) { " (PID $($vg[0].ProcessId))" } else { '' }))

$t = $null; try { $t = Get-ScheduledTask -TaskPath '\TuApo\' -TaskName 'Agente de huella' -ErrorAction Stop } catch { }
Linea ([bool]$t) ("tarea programada \TuApo\Agente de huella" + $(if ($t) { " ($($t.State))" } else { ' (no existe: ejecutar INSTALAR.cmd /forzar como TI)' }))
$comun = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\StartUp\TuApo - Agente de huella.vbs'
Linea (Test-Path $comun) 'arranque en la carpeta Inicio comun'

try {
  $r = Invoke-RestMethod 'http://127.0.0.1:52181/ping' -TimeoutSec 5
  Linea $true ("responde en 127.0.0.1:52181  motor=$($r.motor)  paquete=$($r.paquete)  usuario del agente=$($r.usuario)")
  Linea ([bool]$r.ok) $(if ($r.ok) { "lector: $($r.dispositivo)" } else { 'el agente NO ve ningun lector: revisar el cable USB' })
} catch {
  Linea $false 'no responde en 127.0.0.1:52181 (el vigilante lo relanza en ~20 s; si no, ver logs\)'
}
Write-Host ''
Write-Host "  Registros: $destino\agente.log  y  $destino\logs\vigilante-<usuario>.log" -ForegroundColor DarkGray
Write-Host ''
