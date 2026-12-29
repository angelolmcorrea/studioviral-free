# Registra a tarefa \StudioViral\Religar: todo dia as 02:00, acorda o PC se preciso e roda religar-worker.ps1 (oculto).
# Uso: powershell -ExecutionPolicy Bypass -File apps\worker\scripts\registrar-religar.ps1
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'religar-worker.ps1'
$acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $script + '"')
$gatilho = New-ScheduledTaskTrigger -Daily -At '02:00'
$conf = New-ScheduledTaskSettingsSet -WakeToRun -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
Register-ScheduledTask -TaskPath '\StudioViral\' -TaskName 'Religar' -Action $acao -Trigger $gatilho -Settings $conf -Principal $principal -Description 'Religa o worker do StudioViral as 02:00 se estiver fora do ar' -Force | Out-Null
Write-Host 'Registrado: \StudioViral\Religar (diario 02:00)'
