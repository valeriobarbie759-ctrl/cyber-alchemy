<#
.SYNOPSIS
  赛博炼丹 · 「都到碗里来」Windows 一键安装与配套检查脚本
.DESCRIPTION
  自动下载最新 v3.7.1 完整发布包，检查并按需安装 uv / ffmpeg，
  初始化 Python 3.13 虚拟环境与依赖（sherpa-onnx / numpy / requests），
  并引导完成浏览器扩展加载与本机服务注册。
#>
param(
  [string]$InstallDir = (Join-Path $env:USERPROFILE "CyberAlchemy"),
  [string]$Version = "v3.7.1",
  [switch]$SkipModelCheck
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  赛博炼丹 · 都到碗里来 ($Version) 一键安装与配套检查" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "预计空间占用：" -ForegroundColor Yellow
Write-Host "  - 仅浏览器扩展：约 1 MB（内存占用极低）"
Write-Host "  - 完整本机转写配套：约 0.8 ~ 1.5 GB 磁盘（含 Python 3.13、依赖、SenseVoice 模型、ffmpeg）"
Write-Host "  - 建议内存：8 GB 及以上（转写时峰值约 0.5 ~ 1.5 GB）"
Write-Host "  - 安装目录：$InstallDir"
Write-Host ""

# 1. 下载并解压完整发布包
$extDir = Join-Path $InstallDir "浏览器扩展"
$svcDir = Join-Path $InstallDir "本机服务"
if (-not (Test-Path (Join-Path $extDir "manifest.json"))) {
  Write-Host "[1/5] 正在从 GitHub Release 下载完整发布包 ($Version)..." -ForegroundColor Green
  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  $zipUrl = "https://github.com/valeriobarbie759-ctrl/cyber-alchemy/releases/download/$Version/cyber-alchemy-$Version-full.zip"
  $tmpZip = Join-Path $env:TEMP "cyber-alchemy-$Version-full.zip"
  Invoke-WebRequest -Uri $zipUrl -OutFile $tmpZip -UseBasicParsing
  Expand-Archive -Path $tmpZip -DestinationPath $InstallDir -Force
  Remove-Item -Path $tmpZip -Force -ErrorAction SilentlyContinue
  Write-Host "      已解压到：$InstallDir"
} else {
  Write-Host "[1/5] 检测到已存在发布包，跳过下载。" -ForegroundColor Gray
}

# 2. 检查 / 安装 uv
Write-Host "[2/5] 检查 uv（Python 环境管理器）..." -ForegroundColor Green
$uvCmd = Get-Command uv -ErrorAction SilentlyContinue
if (-not $uvCmd) {
  Write-Host "      未找到 uv，正在尝试安装..." -ForegroundColor Yellow
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    winget install --id astral-sh.uv -e --accept-source-agreements --accept-package-agreements
  } else {
    irm https://astral.sh/uv/install.ps1 | iex
  }
  $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
  $uvCmd = Get-Command uv -ErrorAction SilentlyContinue
  if (-not $uvCmd) {
    Write-Host "[提示] uv 安装完成后请重开 PowerShell 再运行本脚本。" -ForegroundColor Red
    exit 1
  }
}
Write-Host "      uv 就绪：$($uvCmd.Source)"

# 3. 检查 / 安装 ffmpeg
Write-Host "[3/5] 检查 ffmpeg（音频提取工具）..." -ForegroundColor Green
$ffCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
if (-not $ffCmd) {
  Write-Host "      未找到 ffmpeg，正在尝试通过 winget 安装..." -ForegroundColor Yellow
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
    $ffCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
  }
  if (-not $ffCmd) {
    Write-Host "[提示] 未能自动安装 ffmpeg，请手动安装并加入 PATH（winget install Gyan.FFmpeg）。" -ForegroundColor Yellow
  }
}
if ($ffCmd) { Write-Host "      ffmpeg 就绪：$($ffCmd.Source)" }

# 4. 创建 Python 3.13 虚拟环境并安装依赖
Write-Host "[4/5] 检查 Python 3.13 虚拟环境与转写依赖..." -ForegroundColor Green
$venvPy = Join-Path $svcDir ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPy)) {
  Write-Host "      首次初始化，正在创建 .venv 并安装 sherpa-onnx / numpy / requests..."
  Push-Location $svcDir
  try {
    & uv venv .venv --python 3.13
    if ($LASTEXITCODE -ne 0) { throw "创建 Python 3.13 环境失败" }
    & uv pip install --python $venvPy -r "requirements.txt"
    if ($LASTEXITCODE -ne 0) { throw "安装 Python 依赖失败" }
  } finally {
    Pop-Location
  }
} else {
  Write-Host "      虚拟环境已存在：$venvPy" -ForegroundColor Gray
}

# 5. 检查 SenseVoice-Small 模型（可选）
if (-not $SkipModelCheck) {
  $modelFile = Join-Path $svcDir "models\sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17\model.int8.onnx"
  if (-not (Test-Path $modelFile)) {
    $dl = Read-Host "[5/5] 未检测到本地 SenseVoice 模型（约 230 MB），是否现在就下载？(Y/n)"
    if ($dl -eq "" -or $dl -match '^[Yy]') {
      Push-Location $svcDir
      try {
        & $venvPy -c "import server; server.ensure_model()"
      } finally {
        Pop-Location
      }
    } else {
      Write-Host "      已跳过；首次运行 start_asr.bat 时会自动下载。" -ForegroundColor Gray
    }
  } else {
    Write-Host "[5/5] SenseVoice 模型已就绪。" -ForegroundColor Gray
  }
}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  本机配套已准备完成！最后只需 1 步浏览器操作：" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "1. 打开 chrome://extensions/ 或 edge://extensions/"
Write-Host "2. 开启右上角「开发者模式」"
Write-Host "3. 点击「加载已解压的扩展程序」，选择目录："
Write-Host "   $extDir" -ForegroundColor Yellow
Write-Host "4. 复制扩展卡片上的 32 位 ID"
Write-Host "5. 运行注册脚本绑定扩展与本机服务："
Write-Host "   powershell -ExecutionPolicy Bypass -File `"$svcDir\register_host.ps1`"" -ForegroundColor Yellow
Write-Host ""

$openDir = Read-Host "是否现在打开扩展目录方便加载？(Y/n)"
if ($openDir -eq "" -or $openDir -match '^[Yy]') {
  Start-Process explorer.exe $extDir
}

$regNow = Read-Host "如果已经复制好 32 位扩展 ID，是否现在就执行注册？(y/N)"
if ($regNow -match '^[Yy]') {
  & (Join-Path $svcDir "register_host.ps1")
}
