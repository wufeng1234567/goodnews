@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo  goodnews 开发模式（热更新）
echo   前端（HMR）   http://127.0.0.1:5173
echo   后端（watch） http://127.0.0.1:3100
echo   开发数据库    data-dev\goodnews.db（与生产隔离）
echo ============================================================
echo.

if not exist "node_modules" (
  echo [goodnews] 首次运行，正在安装依赖...
  call pnpm install || goto :error
)

call pnpm --filter @goodnews/contracts build || goto :error

set PORT=3100
set DATA_DIR=data-dev
set VITE_API_TARGET=http://127.0.0.1:3100

start "goodnews-api (watch 3100)" cmd /k "pnpm --filter @goodnews/server dev"
timeout /t 3 >nul

start "goodnews-web (HMR 5173)" cmd /k "pnpm --filter @goodnews/web dev"
timeout /t 3 >nul

start "" http://127.0.0.1:5173

echo.
echo [goodnews] 两个窗口分别是 API 与前端。
echo            改前端文件：浏览器自动更新（HMR，不用刷新）
echo            改后端文件：tsx watch 自动重启
echo            关闭窗口即停止；生产服务在 3000，互不影响。
goto :eof

:error
echo [goodnews] 启动失败，请查看上面的错误信息。
pause