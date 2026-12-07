@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo  goodnews dev mode (hot reload)
echo    web  (HMR)   http://127.0.0.1:18620
echo    api  (watch) http://127.0.0.1:18610
echo    database     data-dev\goodnews.db
echo ============================================================
echo.

if not exist "node_modules" (
  echo [goodnews] installing dependencies...
  call pnpm install || goto :error
)

call pnpm --filter @goodnews/contracts build || goto :error

set PORT=18610
set VITE_PORT=18620
set DATA_DIR=data-dev
set VITE_API_TARGET=http://127.0.0.1:18610

start "goodnews-api (watch 18610)" cmd /k "pnpm --filter @goodnews/server dev"
timeout /t 3 >nul

start "goodnews-web (HMR 18620)" cmd /k "pnpm --filter @goodnews/web dev"
timeout /t 3 >nul

start "" http://127.0.0.1:18620

echo.
echo [goodnews] api window and web window are running.
echo            edit web files   : browser updates automatically (HMR)
echo            edit server files: tsx watch restarts the api
echo            close the windows to stop; production stays on port 18600
echo.
goto :eof

:error
echo [goodnews] failed to start. see errors above.
pause