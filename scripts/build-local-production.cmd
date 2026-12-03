@echo off
setlocal
cd /d "%~dp0.."
set "VITE_APP_MODE=hosted"
set "VITE_API_BASE_URL=http://localhost:3000/api/v1"
call npm run typecheck || exit /b 1
call npm run build || exit /b 1
