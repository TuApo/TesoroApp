<#
  VIGILANTE DEL AGENTE DE HUELLA
  ==============================

  Corre SIN VENTANA en la sesion de cada usuario que entra a Windows (lo lanza
  la tarea programada "\TuApo\Agente de huella" o la carpeta Inicio comun, via
  iniciar-oculto.vbs). Su unico trabajo: que SIEMPRE haya un agente
  escuchando en 127.0.0.1:52181, sin que nadie tenga que llamar a soporte.

  Cada 20 s:
    - Si NADIE escucha en el puerto -> arranca el agente en ESTA sesion.
      (El puerto es de todo el equipo: si otro usuario de Windows ya tiene su
      agente, no se arranca otro. Cuando ese usuario cierra sesion su agente
      muere y el vigilante de la sesion que queda toma el relevo en <= 20 s.)
    - Si alguien escucha pero no contesta /ping durante ~2 min seguidos
      (una captura dura como mucho 40 s) -> agente colgado: si es de ESTA
      sesion se mata y se relanza; si es de otra sesion solo se anota (un
      usuario normal no puede matar procesos de otro).

  Una sola copia por sesion (mutex Local\). Registro en
  logs\vigilante-<usuario>.log junto al agente. Nunca registra datos
  biometricos: no habla con /capturar.
#>

$ErrorActionPreference = 'Continue'
$Aqui   = $PSScriptRoot
$Puerto = 52181
$Agente = Join-Path $Aqui 'huellero-agente.ps1'

$creado = $false
try {
  $script:Unico = New-Object System.Threading.Mutex($true, 'Local\TuApoVigilanteHuella', [ref]$creado)
} catch { $creado = $false }
if (-not $creado) { exit 0 }   # ya hay un vigilante en esta sesion

$dirLog = Join-Path $Aqui 'logs'
try { if (-not (Test-Path $dirLog)) { New-Item -ItemType Directory -Path $dirLog -Force | Out-Null } } catch { }
$script:Log = Join-Path $dirLog ("vigilante-" + $env:USERNAME + ".log")
try {
  if ((Test-Path $script:Log) -and ((Get-Item $script:Log).Length -gt 512KB)) {
    Set-Content -Path $script:Log -Value '' -Encoding UTF8
  }
} catch { }

function Anotar([string]$texto) {
  $linea = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + "  " + $texto
  try { Add-Content -Path $script:Log -Value $linea -Encoding UTF8 } catch { }
}

$miSesion = [System.Diagnostics.Process]::GetCurrentProcess().SessionId

function Puerto-Escuchando {
  try {
    $l = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    return [bool]($l | Where-Object { $_.Port -eq $Puerto } | Select-Object -First 1)
  } catch { return $false }
}

function Agente-Responde {
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Puerto/ping" -UseBasicParsing -TimeoutSec 5
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

function Agentes-DeEstaSesion {
  try {
    return @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction Stop |
      Where-Object { $_.SessionId -eq $miSesion -and $_.CommandLine -like '*huellero-agente*' })
  } catch { return @() }
}

function Arrancar-Agente {
  if (-not (Test-Path $Agente)) { Anotar "ERROR: no existe $Agente"; return }
  try {
    Start-Process powershell -WindowStyle Hidden -WorkingDirectory $Aqui `
      -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$Agente`""
    Anotar "agente lanzado (sesion $miSesion, usuario $env:USERNAME)"
  } catch {
    Anotar ("ERROR al lanzar el agente: " + $_.Exception.Message)
  }
}

Anotar "vigilante iniciado (sesion $miSesion, usuario $env:USERNAME, equipo $env:COMPUTERNAME)"

$sinRespuesta = 0
$arranquesSeguidos = 0
while ($true) {
  try {
    if (-not (Puerto-Escuchando)) {
      $arranquesSeguidos++
      Anotar "nadie escucha en 127.0.0.1:$Puerto -> se arranca el agente (intento $arranquesSeguidos)"
      Arrancar-Agente
      $sinRespuesta = 0
      # Si se cae en bucle (DLL rota, script danado), no martillar el equipo:
      # espera creciente hasta 5 min.
      $espera = [Math]::Min(300, 15 * $arranquesSeguidos)
      Start-Sleep -Seconds $espera
      continue
    }
    $arranquesSeguidos = 0

    if (Agente-Responde) {
      if ($sinRespuesta -gt 0) { Anotar 'el agente vuelve a responder' }
      $sinRespuesta = 0
    } else {
      $sinRespuesta++
      if ($sinRespuesta -ge 6) {
        $mios = Agentes-DeEstaSesion
        if ($mios.Count -gt 0) {
          Anotar "el agente lleva ~2 min sin responder: se reinicia (PID $($mios[0].ProcessId))"
          foreach ($p in $mios) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch { } }
          Start-Sleep -Seconds 3
          Arrancar-Agente
        } else {
          Anotar 'el puerto lo tiene un agente de OTRA sesion de Windows que no responde; no se puede reiniciar desde aqui'
        }
        $sinRespuesta = 0
      }
    }
  } catch {
    Anotar ("ERROR en el ciclo: " + $_.Exception.Message)
  }
  Start-Sleep -Seconds 20
}
