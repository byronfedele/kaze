@echo off
setlocal
cd /d "%~dp0"

set "PORT=8000"
set "URL=http://localhost:%PORT%"
set "PY="

where python >nul 2>nul
if %errorlevel%==0 (
  set "PY=python"
) else (
  where py >nul 2>nul
  if %errorlevel%==0 (
    set "PY=py -3"
  )
)

if "%PY%"=="" (
  echo Error: Python 3 is required to serve Kaze locally.
  echo Install Python 3 from https://www.python.org/downloads/ and try again.
  pause
  exit /b 1
)

echo Starting Kaze at %URL%
echo Serving from: %cd%
echo Press Ctrl+C to stop.

start "" "%URL%"
%PY% -m http.server %PORT% --bind 127.0.0.1
