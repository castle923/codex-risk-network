@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" -B server.py --open
) else (
  python.exe -B server.py --open
)
if errorlevel 1 pause
