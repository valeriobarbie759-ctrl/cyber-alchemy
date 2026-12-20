@echo off
cd /d "%~dp0"
"%~dp0.venv\Scripts\python.exe" "%~dp0batch_folder.py" %1
echo.
pause
