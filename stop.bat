@echo off
title Stop ARIA Backend
echo Stopping ARIA backend server on port 3050...
powershell -NoProfile -Command "$c = Get-NetTCPConnection -LocalPort 3050 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; if ($p -and ($p.ProcessName -match 'python|node|uvicorn')) { Stop-Process -Id $p.Id -Force; Write-Host ('Stopped ARIA process PID ' + $p.Id) } else { Write-Host 'No ARIA process found on port 3050.' } } else { Write-Host 'ARIA is not running on port 3050.' }"
echo Done.
