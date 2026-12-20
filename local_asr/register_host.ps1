$ErrorActionPreference = "Stop"
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $dir

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  都到碗里来 · 本机服务注册" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "1. Open chrome://extensions/ (or edge://extensions/)"
Write-Host "2. Find '都到碗里来'"
Write-Host "3. Copy its 32-character ID"
Write-Host ""

$extId = (Read-Host "Paste Extension ID and press Enter").Trim()
if ($extId -notmatch '^[a-p]{32}$') {
    Write-Host ""
    Write-Host "[ERROR] Invalid Extension ID format (should be 32 lowercase letters a-p): $extId" -ForegroundColor Red
    exit 1
}

$batPath = Join-Path $dir "native_host.bat"
$jsonPath = Join-Path $dir "com.doudaowanli.local.json"

$vault = Join-Path (Split-Path -Parent $dir) "都到碗里来资料库"
foreach ($folder in @("视频字幕","图文笔记","评论区","附件图片")) {
    New-Item -ItemType Directory -Path (Join-Path $vault $folder) -Force | Out-Null
}
$origins = @("chrome-extension://$extId/")
if(Test-Path -LiteralPath $jsonPath){
    $old = Get-Content -LiteralPath $jsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $origins += @($old.allowed_origins | Where-Object { $_ -match '^chrome-extension://[a-p]{32}/$' })
}
$cfg = [ordered]@{
    name            = "com.doudaowanli.local"
    description     = "Local SenseVoice-Small auto-launcher"
    path            = $batPath
    type            = "stdio"
    allowed_origins = @($origins | Sort-Object -Unique)
}
$cfg | ConvertTo-Json -Depth 3 | Set-Content -Path $jsonPath -Encoding UTF8

New-Item -Path "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.doudaowanli.local" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.doudaowanli.local" -Name "(Default)" -Value $jsonPath

New-Item -Path "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.doudaowanli.local" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.doudaowanli.local" -Name "(Default)" -Value $jsonPath

Write-Host ""
Write-Host "[OK] Registered successfully!" -ForegroundColor Green
Write-Host "Config saved to: $jsonPath"
Write-Host "From now on, just click transcribe in the extension (no need to run any .bat again)."
