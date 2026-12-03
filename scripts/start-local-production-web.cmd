@echo off
setlocal
cd /d "%~dp0.."
call npm run preview --workspace @endurance-route-planner/web -- --port 4173 --strictPort --host localhost
