# Icone na bandeja do sistema com o estado do worker do StudioViral.
# Verde = worker ativo (trava na porta). Vermelho = parado. Nao altera o worker.
# Uso: powershell -WindowStyle Hidden -ExecutionPolicy Bypass -File worker-tray.ps1
# Instalar no logon: registrar-tray.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

$porta = if ($env:TRAVA_PORTA) { [int]$env:TRAVA_PORTA } else { 47631 }
# Endereco do painel: o API_URL do worker.env.
$painel = 'http://127.0.0.1:3024'
$envPainel = if ($env:STUDIOVIRAL_WORKER_ENV) { $env:STUDIOVIRAL_WORKER_ENV } else { Join-Path $env:USERPROFILE '.studioviral\worker.env' }
if (Test-Path $envPainel) {
  $m = Select-String -Path $envPainel -Pattern '^\s*API_URL\s*=\s*(https?://\S+)' | Select-Object -First 1
  if ($m) { $painel = $m.Matches[0].Groups[1].Value }
}
$log = Join-Path $env:USERPROFILE '.studioviral\worker.log'
$tarefaCaminho = '\StudioViral\'
$tarefaNomes = @('Worker', 'StudioViral-Worker')

# Uma unica instancia do icone.
$mutex = New-Object System.Threading.Mutex($false, 'Local\StudioViralWorkerTray')
if (-not $mutex.WaitOne(0)) { exit 0 }

function New-Icone([System.Drawing.Color]$cor) {
  $bmp = New-Object System.Drawing.Bitmap 16, 16
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.FillEllipse((New-Object System.Drawing.SolidBrush $cor), 1, 1, 13, 13)
  $g.Dispose()
  $ico = [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
  return $ico
}
$icoAtivo = New-Icone ([System.Drawing.Color]::FromArgb(34, 160, 80))
$icoParado = New-Icone ([System.Drawing.Color]::FromArgb(200, 50, 50))

function Get-Tarefa {
  foreach ($n in $tarefaNomes) {
    $t = Get-ScheduledTask -TaskPath $tarefaCaminho -TaskName $n -ErrorAction SilentlyContinue
    if ($t) { return $t }
  }
  return $null
}
function Test-Ativo {
  [bool](Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue)
}

# Avisa a API que o worker foi desativado de proposito, para o painel mostrar "Desativado" na hora em vez de
# esperar a janela de 2 min do sinal. Falha em silencio: sem rede ou sem token o painel so demora mais.
function Send-Desativado {
  try {
    $envArq = if ($env:STUDIOVIRAL_WORKER_ENV) { $env:STUDIOVIRAL_WORKER_ENV } else { Join-Path $env:USERPROFILE '.studioviral\worker.env' }
    $cfg = @{}
    foreach ($l in (Get-Content $envArq -Encoding UTF8)) {
      if ($l -match '^\s*([A-Z_]+)\s*=\s*(.*?)\s*$') { $cfg[$Matches[1]] = $Matches[2] }
    }
    if (-not $cfg['API_URL'] -or -not $cfg['WORKER_TOKEN']) { return }
    Invoke-RestMethod -Method Post -Uri ($cfg['API_URL'].TrimEnd('/') + '/api/worker/desativado') `
      -Headers @{ Authorization = 'Bearer ' + $cfg['WORKER_TOKEN'] } -ContentType 'application/json' -Body '{}' -TimeoutSec 8 | Out-Null
  } catch { }
}

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = $icoParado
$tray.Text = 'StudioViral worker: verificando'
$tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$mStatus = $menu.Items.Add('Verificando...'); $mStatus.Enabled = $false
[void]$menu.Items.Add('-')
$mPainel = $menu.Items.Add('Abrir painel')
$mLog = $menu.Items.Add('Ver worker.log')
$mAlternar = $menu.Items.Add('Desativar worker')
$mReiniciar = $menu.Items.Add('Reiniciar worker')
[void]$menu.Items.Add('-')
$mSair = $menu.Items.Add('Sair do icone (o worker continua)')
$tray.ContextMenuStrip = $menu

$mPainel.add_Click({ Start-Process $painel })
$mLog.add_Click({ if (Test-Path $log) { Start-Process notepad.exe $log } })
$mReiniciar.add_Click({
  $conn = Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) {
    $r = [System.Windows.Forms.MessageBox]::Show('O worker esta ativo. Reiniciar agora pode interromper uma peca em geracao. Continuar?', 'StudioViral', 'YesNo', 'Warning')
    if ($r -ne 'Yes') { return }
    Stop-Process -Id $conn.OwningProcess -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
  }
  $t = Get-Tarefa
  if ($t) { Start-ScheduledTask -InputObject $t }
})
$mAlternar.add_Click({
  $t = Get-Tarefa
  if (-not $t) { [void][System.Windows.Forms.MessageBox]::Show('Tarefa do worker nao encontrada.', 'StudioViral'); return }
  if ($t.State -eq 'Disabled') {
    Enable-ScheduledTask -InputObject $t | Out-Null
    Start-ScheduledTask -InputObject $t
  } else {
    if (Test-Ativo) {
      $r = [System.Windows.Forms.MessageBox]::Show('Desativar o worker agora pode interromper uma peca em geracao, e ele nao volta no proximo logon ate ser ativado de novo. Continuar?', 'StudioViral', 'YesNo', 'Warning')
      if ($r -ne 'Yes') { return }
    }
    Disable-ScheduledTask -InputObject $t | Out-Null
    Stop-ScheduledTask -InputObject $t -ErrorAction SilentlyContinue
    $conn = Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) { Stop-Process -Id $conn.OwningProcess -Force -ErrorAction SilentlyContinue }
    # Depois de matar: um sinal em voo nao pode limpar a marca logo em seguida.
    Send-Desativado
  }
  & $atualizar
})
$mSair.add_Click({ $timer.Stop(); $tray.Visible = $false; [System.Windows.Forms.Application]::Exit() })

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$atualizar = {
  $ativo = Test-Ativo
  if ($ativo) { $tray.Icon = $icoAtivo; $txt = 'StudioViral worker: ativo' }
  else { $tray.Icon = $icoParado; $txt = 'StudioViral worker: PARADO' }
  $t = Get-Tarefa
  $desativado = $t -and $t.State -eq 'Disabled'
  if ($desativado) { $txt = 'StudioViral worker: DESATIVADO' }
  $tray.Text = $txt
  $mStatus.Text = $txt
  $mAlternar.Text = if ($desativado) { 'Ativar worker' } else { 'Desativar worker' }
}
$timer.add_Tick($atualizar)
& $atualizar
$timer.Start()

[System.Windows.Forms.Application]::Run()
$tray.Dispose(); $mutex.ReleaseMutex()
