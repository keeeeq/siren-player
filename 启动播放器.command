#!/bin/zsh
# 双击启动，重复打开时复用本机已运行的服务。
set -u
cd "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export PORT="${PORT:-17337}"
url="http://127.0.0.1:$PORT"

siren_is_ready() {
  /usr/bin/curl --noproxy '*' --silent --fail --max-time 1 "$url/api/health" |
    /usr/bin/grep -q '"app":"siren-player"'
}
siren_open_page() {
  echo "Siren Player   $url"
  if [[ "${SIREN_NO_OPEN:-0}" != 1 ]]; then
    /usr/bin/open "$url" || echo "请在浏览器打开上面的地址。"
  fi
}
if siren_is_ready; then
  siren_open_page
  exit 0
fi
if ! command -v node >/dev/null || ! node -e 'process.exit(parseInt(process.versions.node, 10) >= 20 ? 0 : 1)'; then
  echo "需要 Node.js 20 或更新版本。请从 https://nodejs.org/ 安装后再试。"
  exit 1
fi
node server.mjs &
siren_pid=$!
siren_stop() {
  kill "$siren_pid" 2>/dev/null || true
}
trap 'siren_stop; exit 0' INT TERM HUP
for i in {1..80}; do
  if siren_is_ready; then
    siren_open_page
    echo "播放期间请保留此窗口。按 Control + C 停止服务。"
    wait "$siren_pid"
    exit $?
  fi
  if ! kill -0 "$siren_pid" 2>/dev/null; then break; fi
  sleep 0.1
done
siren_stop
echo "无法启动播放器，请检查端口 $PORT 是否已被其他程序占用。"
exit 1
