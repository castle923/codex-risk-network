@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "PYTHONUTF8=1"
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" -B risk_review.py "%~1"
) else (
  python.exe -B risk_review.py "%~1"
)
set "status=%errorlevel%"
popd
pause
exit /b %status%
