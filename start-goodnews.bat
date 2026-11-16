@echo off
setlocal
cd /d "%~dp0"

if not exist "apps\server\dist\main.js" (
  echo [goodnews] 首次启动，正在安装依赖并构建...
  call pnpm install || goto :error
  call pnpm build || goto :error
)

if not exist "apps\web\dist\index.html" (
  echo [goodnews] 正在构建前端...
  call pnpm build || goto :error
)

set NODE_ENV=production
echo [goodnews] 正在启动 http://127.0.0.1:3000
start "" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:3000"
node apps\server\dist\main.js
goto :eof

:error
echo [goodnews] 启动失败，请查看上面的错误信息。
pause