@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "PYTHONUTF8=1"
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" -B lab.py run
) else (
  python.exe -B lab.py run
)
set "status=%errorlevel%"
popd
pause
exit /b %status%
