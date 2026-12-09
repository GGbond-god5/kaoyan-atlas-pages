#!/bin/bash
# 在 ECS 上安装或无缝升级批改 worker。
# 首次安装：bash install.sh <worker令牌> [站点地址]
# 原地升级：bash install.sh（自动复用现有 /opt/atlas-worker/worker.env）
set -e
ENV_FILE=/opt/atlas-worker/worker.env
TOKEN="${1:-}"
SITE="${2:-}"
SRC=/opt/atlas-src
if [ -d "$SRC/.git" ]; then git -C "$SRC" pull --ff-only; else rm -rf "$SRC"; git clone --depth 1 https://github.com/GGbond-god5/kaoyan-atlas-pages.git "$SRC"; fi
mkdir -p /opt/atlas-worker
cp "$SRC/worker/atlas-worker.mjs" /opt/atlas-worker/
if [ -n "$TOKEN" ]; then
  SITE="${SITE:-https://kaoyan-atlas-pages.pages.dev}"
  printf 'ATLAS_SITE=%s\nATLAS_WORKER_TOKEN=%s\n' "$SITE" "$TOKEN" > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
elif [ ! -f "$ENV_FILE" ]; then
  echo "首次安装请传入令牌：bash install.sh <worker令牌> [站点地址]" >&2
  exit 1
fi
NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ] && [ -x /usr/local/bin/node ]; then NODE_BIN=/usr/local/bin/node; fi
if [ -z "$NODE_BIN" ]; then echo "未找到 Node.js，请先安装 Node 18+"; exit 1; fi
ln -sf "$NODE_BIN" /usr/bin/node
cp "$SRC/worker/atlas-worker.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable atlas-worker
systemctl restart atlas-worker
systemctl status atlas-worker --no-pager | head -12
