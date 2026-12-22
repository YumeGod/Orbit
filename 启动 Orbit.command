#!/bin/zsh
set -e
cd -- "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || [[ "$(node -p 'parseInt(process.versions.node)')" -lt 24 ]]; then
  for runtime in "$HOME"/.nvm/versions/node/v2[4-9].*/bin(NOn); do
    export PATH="$runtime:$PATH"
    break
  done
fi
if ! command -v node >/dev/null || [[ "$(node -p 'parseInt(process.versions.node)')" -lt 24 ]]; then
  echo "请先安装 Node.js 24 或更高版本。"
  exit 1
fi
url="http://127.0.0.1:${PORT:-3210}"
function orbit_available() {
  curl -fsS --max-time 3 "$url/" 2>/dev/null | grep -q 'Orbit · 运营工作台'
}
if orbit_available; then
  open "$url/"
  exit 0
fi
if [[ ! -d node_modules ]]; then npm ci; fi
if [[ ! -f .next/BUILD_ID || -n "$(find app lib scripts data public package-lock.json next.config.mjs -newer .next/BUILD_ID -print -quit)" ]]; then
  npm run build
fi
(
  for retry in {1..45}; do
    if orbit_available; then open "$url/"; break; fi
    sleep 1
  done
) &
echo "工作台地址 $url"
echo "请保持终端窗口开启。按 Control-C 停止本机服务。"
exec npm start
