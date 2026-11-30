#!/usr/bin/env bash
# Voice Studio 一键启动：安装或更新依赖、下载缺失的模型、启动服务并打开浏览器。
# 每次运行都可以重复执行，已完成的步骤会直接跳过。其余参数原样传给 voice-studio，例如：
#   ./start.sh --port 9000
set -euo pipefail
cd "$(dirname "$0")"

step() { printf '\033[36m==> %s\033[0m\n' "$1"; }
confirm() {
  read -r -p "$1 [Y/n] " answer
  [[ -z "$answer" || "$answer" =~ ^[Yy] ]]
}

# ---- 服务地址：命令行参数优先，其次 config.toml
host=$(sed -nE 's/^\s*host\s*=\s*"([^"]+)".*/\1/p' config.toml | head -n1)
port=$(sed -nE 's/^\s*port\s*=\s*([0-9]+).*/\1/p' config.toml | head -n1)
host=${host:-127.0.0.1}
port=${port:-8000}
args=("$@")
for ((i = 0; i < ${#args[@]} - 1; i++)); do
  case "${args[i]}" in
    --host) host=${args[i + 1]} ;;
    --port) port=${args[i + 1]} ;;
  esac
done
[[ "$host" == "0.0.0.0" ]] && host=127.0.0.1
url="http://$host:$port"

open_url() {
  if command -v xdg-open >/dev/null; then xdg-open "$1" >/dev/null 2>&1 || true
  elif command -v open >/dev/null; then open "$1"
  fi
}
server_up() { curl -fsS -o /dev/null --max-time 2 "$url/v1/engines" 2>/dev/null; }

if server_up; then
  step "服务已在 $url 运行，直接打开浏览器"
  open_url "$url"
  exit 0
fi

# ---- uv
if ! command -v uv >/dev/null; then
  echo "没有找到 uv（Python 环境管理工具）。"
  if ! confirm "现在安装 uv？"; then
    echo "手动安装：curl -LsSf https://astral.sh/uv/install.sh | sh"
    exit 1
  fi
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

# ---- Python 环境。依赖没有变化时只需几秒
step "同步主环境（首次运行需要下载 PyTorch 等依赖，约数 GB）"
uv sync --extra indextts
step "同步 VoxCPM2 环境"
uv sync --project workers/voxcpm
step "同步音色设计环境"
uv sync --project workers/qwen3-tts

# ---- 模型权重。默认引擎是 VoxCPM2；IndexTTS 只在已下载时可用
model=models/voxcpm2
repo=openbmb/VoxCPM2
if [[ ! -f "$model/model.safetensors" ]]; then
  echo "缺少 VoxCPM2 模型权重（约 5 GB），没有它无法启动默认引擎。"
  if ! confirm "现在下载到 $model？"; then
    echo "已跳过。手动下载：uvx --from huggingface_hub hf download $repo --local-dir $model"
    exit 1
  fi
  uvx --from huggingface_hub hf download "$repo" --local-dir "$model"
fi

# ---- 启动。服务就绪后在后台打开浏览器；按 Ctrl+C 停止服务
(
  for _ in $(seq 600); do
    if server_up; then open_url "$url"; exit 0; fi
    sleep 1
  done
) &
opener=$!
trap 'kill $opener 2>/dev/null || true' EXIT

step "启动服务：$url （预热模型约需 30 秒，就绪后自动打开浏览器）"
uv run --no-sync voice-studio "$@"
