# Ставит/обновляет «Шахматы на четверых» в C:\apps\chess4-host: сайт, сервер соединений, конфиг nginx.
# Запуск из папки проекта:  powershell -ExecutionPolicy Bypass -File deploy\windows\install.ps1
# nginx для Windows должен лежать в C:\apps\chess4-host\nginx-* (https://nginx.org/en/download.html, архив .zip).
$ErrorActionPreference = 'Stop'
$src  = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$dst  = 'C:\apps\chess4-host'
$ngx  = Get-ChildItem $dst -Directory -Filter 'nginx-*' | Sort-Object Name -Descending | Select-Object -First 1
if (-not $ngx) { throw "Нет nginx в $dst. Скачайте nginx-*.zip с nginx.org и распакуйте туда." }

New-Item -ItemType Directory -Force "$dst\www\vendor", "$dst\signal" | Out-Null
foreach ($f in 'index.html','style.css','engine.js','app.js') { Copy-Item "$src\$f" "$dst\www\$f" -Force }
Copy-Item "$src\vendor\*" "$dst\www\vendor\" -Force
foreach ($f in 'server.js','package.json','package-lock.json') { Copy-Item "$src\server\$f" "$dst\signal\$f" -Force }
Copy-Item "$PSScriptRoot\nginx.conf" "$($ngx.FullName)\conf\nginx.conf" -Force
Copy-Item "$PSScriptRoot\start.ps1","$PSScriptRoot\stop.ps1" $dst -Force

Push-Location "$dst\signal"
npm install --omit=dev --no-audit --no-fund | Out-Host
Pop-Location
Push-Location $ngx.FullName; .\nginx.exe -t; Pop-Location
Write-Host "Готово. Запуск: powershell -ExecutionPolicy Bypass -File $dst\start.ps1"
