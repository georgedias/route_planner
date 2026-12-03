@echo off
curl.exe --fail --show-error --silent http://localhost:3000/api/v1/health
if errorlevel 1 exit /b 1
echo.
curl.exe --fail --show-error --silent -o NUL http://localhost:4173/
if errorlevel 1 exit /b 1
curl.exe -i -X OPTIONS http://localhost:3000/api/v1/health -H "Origin: http://localhost:4173" -H "Access-Control-Request-Method: GET"
