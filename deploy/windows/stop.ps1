# Останавливает nginx и сервер соединений.
$dst = 'C:\apps\chess4-host'
$ngx = Get-ChildItem $dst -Directory -Filter 'nginx-*' | Sort-Object Name -Descending | Select-Object -First 1
if ($ngx) { Push-Location $ngx.FullName; .\nginx.exe -s quit; Pop-Location }
$pidFile = "$dst\logs\signal.pid"
if (Test-Path $pidFile) { Stop-Process -Id (Get-Content $pidFile) -ErrorAction SilentlyContinue; Remove-Item $pidFile }
Write-Host 'Остановлено.'
