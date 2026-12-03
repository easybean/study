#!/bin/sh
set -eu

project_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
port=8765
printf '本机打开 http://localhost:%s/\n' "$port"

wifi_ip=$(ipconfig getifaddr en0 2>/dev/null || true)
if [ -n "$wifi_ip" ]; then
    printf '同一 Wi-Fi 下的手机打开 http://%s:%s/\n' "$wifi_ip" "$port"
fi
printf '打印期间请保持此窗口打开。按 Ctrl+C 停止。\n'
exec python3 -m http.server "$port" --bind 0.0.0.0 --directory "$project_dir/dist"
