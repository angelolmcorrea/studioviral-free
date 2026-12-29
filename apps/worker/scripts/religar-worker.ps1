# Religa o worker do StudioViral se ele estiver fora do ar (desativado pela bandeja ou caido).
# Online = algo escutando na porta da trava. Fora: habilita a tarefa \StudioViral\Worker e a inicia.
# Roda todo dia as 02:00 pela tarefa \StudioViral\Religar (registrar-religar.ps1).
# schtasks e nao Get-ScheduledTask: em alguns PCs o cmdlet nao enxerga a tarefa do worker.
$ErrorActionPreference = 'Continue'
$porta = if ($env:TRAVA_PORTA) { [int]$env:TRAVA_PORTA } else { 47631 }
$tarefa = '\StudioViral\Worker'
$log = Join-Path $env:USERPROFILE '.studioviral\religar.log'

function Write-Registro([string]$msg) {
  $linha = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss') + '  ' + $msg
  Add-Content -Path $log -Value $linha -Encoding UTF8
}

function Test-Online {
  $c = Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue
  return [bool]$c
}

if (Test-Online) {
  Write-Registro 'worker online; nada a fazer'
  exit 0
}

Write-Registro 'worker fora do ar; habilitando e iniciando a tarefa'
schtasks /change /tn $tarefa /enable | Out-Null
schtasks /run /tn $tarefa | Out-Null

for ($i = 0; $i -lt 12; $i++) {
  Start-Sleep -Seconds 10
  if (Test-Online) {
    Write-Registro 'worker religado'
    exit 0
  }
}
Write-Registro 'ERRO: o worker nao voltou em 2 min'
exit 1
