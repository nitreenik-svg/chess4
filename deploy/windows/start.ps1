# Запускает nginx и сервер соединений (без окон) и показывает ссылки для друзей.
$ErrorActionPreference = 'Stop'
$dst = 'C:\apps\chess4-host'
$ngx = Get-ChildItem $dst -Directory -Filter 'nginx-*' | Sort-Object Name -Descending | Select-Object -First 1
New-Item -ItemType Directory -Force "$dst\logs" | Out-Null

# сервер соединений + TURN
$pidFile = "$dst\logs\signal.pid"
$running = $false
if (Test-Path $pidFile) { $running = [bool](Get-Process -Id (Get-Content $pidFile) -ErrorAction SilentlyContinue) }
if (-not $running) {
  $p = Start-Process node -ArgumentList 'server.js' -WorkingDirectory "$dst\signal" -WindowStyle Hidden -PassThru `
       -RedirectStandardOutput "$dst\logs\signal.log" -RedirectStandardError "$dst\logs\signal-err.log"
  Set-Content $pidFile $p.Id
}

# nginx
if (-not (Get-Process nginx -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$($ngx.FullName)*" })) {
  Start-Process "$($ngx.FullName)\nginx.exe" -WorkingDirectory $ngx.FullName -WindowStyle Hidden
}
Start-Sleep -Seconds 2

Write-Host ''
Write-Host 'Шахматы на четверых запущены. Откройте сайт по адресу, который видят друзья:' -ForegroundColor Green
$ips = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254*' }
foreach ($ip in $ips) { Write-Host ("  http://{0}/   ({1})" -f $ip.IPAddress, $ip.InterfaceAlias) }
Write-Host ''
Write-Host 'Создайте комнату по этому адресу — ссылка-приглашение будет с ним же.'
Write-Host "Остановить: powershell -ExecutionPolicy Bypass -File $dst\stop.ps1"
