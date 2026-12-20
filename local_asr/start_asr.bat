@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "UV="
where uv >nul 2>nul && set "UV=uv"
if not defined UV (
    echo 未找到 uv，请先安装 uv 并加入系统 PATH 后重试。
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo 首次运行，正在创建独立环境并安装依赖...
    "%UV%" venv .venv --python 3.13
    if errorlevel 1 (
        echo 创建虚拟环境失败。
        pause
        exit /b 1
    )
    "%UV%" pip install --python ".venv\Scripts\python.exe" sherpa-onnx numpy requests
    if errorlevel 1 (
        echo 安装依赖失败，请检查网络后重试。
        pause
        exit /b 1
    )
)

echo 正在启动本地 SenseVoice-Small 转写服务...
".venv\Scripts\python.exe" server.py
pause
