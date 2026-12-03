@echo off
setlocal
cd /d "%~dp0.."
set "NODE_ENV=production"
set "PORT=3000"
set "WEB_ORIGIN=http://localhost:4173"
set "RWGPS_RETURN_URL=http://localhost:4173/"
call npm run start:prod --workspace @endurance-route-planner/api
