# Registra o worker do StudioViral no Agendador do Windows.
# Inicia no logon do usuario atual (o claude -p precisa da sessao dele aberta).
# Uso, no PowerShell, depois de "pnpm --filter @studioviral/worker build":
#   powershell -ExecutionPolicy Bypass -File apps\worker\scripts\registrar-tarefa.ps1
$ErrorActionPreference = 'Stop'
$worker = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $worker 'dist\main.js'))) { throw 'Falta o build: pnpm --filter @studioviral/worker build' }
# A configuracao (com o token) fica fora do repo; sem ela o worker nem sobe.
$envArq = if ($env:STUDIOVIRAL_WORKER_ENV) { $env:STUDIOVIRAL_WORKER_ENV } else { Join-Path $env:USERPROFILE '.studioviral\worker.env' }
if (-not (Test-Path $envArq)) { throw ('Falta a configuracao do worker em ' + $envArq + ' (modelo: apps\worker\.env.example)') }
# Launcher sem console: wscript //B + worker-launcher.vbs. O powershell -WindowStyle Hidden abria uma janela
# minimizada do Windows Terminal (terminal padrao) a cada start; o launcher antigo (conhost --headless cmd /c)
# encerrava na hora com codigo 0 sem executar o node quando disparado pelo Agendador. O .vbs resolve node, log e
# pasta do worker sozinho e espera o node terminar (a tarefa continua "Em execucao" como antes).
$vbs = Join-Path $PSScriptRoot 'worker-launcher.vbs'
$acao = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('//B "' + $vbs + '"') -WorkingDirectory $worker
# Dois gatilhos: logon e um watchdog a cada 5 min. O .vbs espera o node, entao a tarefa fica "Em execucao" enquanto o worker vive
# e o MultipleInstances IgnoreNew ignora a repeticao; quando o node cai a tarefa termina e a repeticao a religa em ate 5 min.
# (So o RestartOnFailure nao basta: tenta 3 vezes e desiste, e a tarefa ficava "Pronto" para sempre.) "Desativar worker" pela bandeja desabilita a tarefa e o watchdog para junto.
$gatilhoLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$gatilhoWatchdog = New-ScheduledTaskTrigger -Once -At (Get-Date -Hour 0 -Minute 0 -Second 0) -RepetitionInterval (New-TimeSpan -Minutes 5)
$gatilho = @($gatilhoLogon, $gatilhoWatchdog)
$conf = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Register-ScheduledTask -TaskPath '\StudioViral\' -TaskName 'Worker' -Action $acao -Trigger $gatilho -Settings $conf -Description 'Worker do StudioViral: busca pedidos na API e gera as pecas' -Force | Out-Null
Write-Host 'Registrada: \StudioViral\Worker'
Write-Host 'Iniciar agora: Start-ScheduledTask -TaskPath \StudioViral\ -TaskName Worker'
