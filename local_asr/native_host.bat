@echo off
if exist "%~dp0.venv\Scripts\pythonw.exe" (
    "%~dp0.venv\Scripts\pythonw.exe" "%~dp0native_host.py"
) else (
    "%~dp0.venv\Scripts\python.exe" "%~dp0native_host.py"
)
