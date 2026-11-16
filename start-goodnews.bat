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
echo [goodnews] starting http://127.0.0.1:3000
start "" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:3000"
node apps\server\dist\main.js
goto :eof

:error
echo [goodnews] failed to start. see errors above.
pause