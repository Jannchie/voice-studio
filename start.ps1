# Voice Studio 一键启动：安装或更新依赖、下载缺失的模型、启动服务并打开浏览器。
# 每次运行都可以重复执行，已完成的步骤会直接跳过。其余参数原样传给 voice-studio，例如：
#   .\start.ps1 --port 9000
$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$env:PYTHONUTF8 = "1"

function Write-Step([string]$msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Confirm-Yes([string]$question) {
  $answer = Read-Host "$question [Y/n]"
  return ($answer -eq "" -or $answer -match "^[Yy]")
}
function Invoke-Checked([string]$what, [scriptblock]$block) {
  & $block
  if ($LASTEXITCODE -ne 0) { throw "$what 失败（退出码 $LASTEXITCODE）" }
}

# ---- 服务地址：命令行参数优先，其次 config.toml
$hostName = "127.0.0.1"; $port = 8000
$config = Get-Content -LiteralPath "config.toml" -Raw -Encoding UTF8
if ($config -match '(?m)^\s*host\s*=\s*"([^"]+)"') { $hostName = $Matches[1] }
if ($config -match '(?m)^\s*port\s*=\s*(\d+)') { $port = [int]$Matches[1] }
for ($i = 0; $i -lt $args.Count - 1; $i++) {
  if ($args[$i] -eq "--host") { $hostName = $args[$i + 1] }
  if ($args[$i] -eq "--port") { $port = [int]$args[$i + 1] }
}
if ($hostName -eq "0.0.0.0") { $hostName = "127.0.0.1" }
$url = "http://${hostName}:$port"

function Test-Server {
  try { Invoke-WebRequest "$url/v1/engines" -UseBasicParsing -TimeoutSec 2 | Out-Null; return $true }
  catch { return $false }
}

if (Test-Server) {
  Write-Step "服务已在 $url 运行，直接打开浏览器"
  Start-Process $url
  exit 0
}

# ---- uv
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  Write-Host "没有找到 uv（Python 环境管理工具）。" -ForegroundColor Yellow
  if (-not (Confirm-Yes "现在安装 uv？")) {
    Write-Host '手动安装：powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"'
    exit 1
  }
  Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression
  $env:Path = "$env:USERPROFILE\.local\bin;$env:Path"
}

# ---- Python 环境。依赖没有变化时只需几秒
Write-Step "同步主环境（首次运行需要下载 PyTorch 等依赖，约数 GB）"
Invoke-Checked "安装依赖" { uv sync --extra indextts }
Write-Step "同步 VoxCPM2 环境"
Invoke-Checked "安装 VoxCPM2 环境" { uv sync --project workers/voxcpm }
Write-Step "同步音色设计环境"
Invoke-Checked "安装音色设计环境" { uv sync --project workers/qwen3-tts }

# ---- 模型权重。默认引擎是 VoxCPM2；IndexTTS 只在已下载时可用
$model = "models/voxcpm2"; $repo = "openbmb/VoxCPM2"
if (-not (Test-Path -LiteralPath "$model/model.safetensors")) {
  Write-Host "缺少 VoxCPM2 模型权重（约 5 GB），没有它无法启动默认引擎。" -ForegroundColor Yellow
  if (-not (Confirm-Yes "现在下载到 $model？")) {
    Write-Host "已跳过。手动下载：uvx --from huggingface_hub hf download $repo --local-dir $model"
    exit 1
  }
  Invoke-Checked "下载模型" { uvx --from huggingface_hub hf download $repo --local-dir $model }
}

# ---- 启动。服务就绪后在后台打开浏览器；关闭窗口或按 Ctrl+C 停止服务
$opener = [powershell]::Create().AddScript({
  param($url)
  for ($i = 0; $i -lt 600; $i++) {
    try { Invoke-WebRequest "$url/v1/engines" -UseBasicParsing -TimeoutSec 2 | Out-Null; Start-Process $url; return }
    catch { Start-Sleep -Seconds 1 }
  }
}).AddArgument($url)
$null = $opener.BeginInvoke()

Write-Step "启动服务：$url （预热模型约需 30 秒，就绪后自动打开浏览器）"
uv run --no-sync voice-studio @args
exit $LASTEXITCODE
