# Registra o icone de bandeja do worker para iniciar no logon (oculto) e o inicia agora.
# Uso: powershell -ExecutionPolicy Bypass -File apps\worker\scripts\registrar-tray.ps1
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'worker-tray.ps1'
$acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $script + '"')
$gatilho = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$conf = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskPath '\StudioViral\' -TaskName 'Tray' -Action $acao -Trigger $gatilho -Settings $conf -Description 'Icone de bandeja do worker do StudioViral' -Force | Out-Null
Start-ScheduledTask -TaskPath '\StudioViral\' -TaskName 'Tray'
Write-Host 'Registrado e iniciado: \StudioViral\Tray'
