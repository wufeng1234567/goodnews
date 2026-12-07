@echo off
setlocal
cd /d "%~dp0"

if not exist "apps\server\dist\main.js" (
  echo [goodnews] first run: installing dependencies and building...
  call pnpm install || goto :error
  call pnpm build || goto :error
)

if not exist "apps\web\dist\index.html" (
  echo [goodnews] building web assets...
  call pnpm build || goto :error
)

set NODE_ENV=production
if not defined PORT set PORT=18600

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/api/v1/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 (
  echo [goodnews] already running on http://127.0.0.1:%PORT%, opening browser...
  start "" http://127.0.0.1:%PORT%
  goto :eof
)

echo [goodnews] starting http://127.0.0.1:%PORT%
start "" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:%PORT%"
node apps\server\dist\main.js
goto :eof

:error
echo [goodnews] failed to start. see errors above.
pause