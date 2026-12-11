#!/bin/bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd -P)"
NODE_BIN="$(command -v node || true)"
LABEL="com.leawron.remnote-ai-queue-grader"
DOMAIN="gui/$(id -u)"
PORT_NUMBER="${PORT:-18765}"
if [[ ! "$PORT_NUMBER" =~ ^[0-9]{1,5}$ ]] || (( 10#$PORT_NUMBER < 1 || 10#$PORT_NUMBER > 65535 )); then
  echo 'PORT 必须为 1 到 65535 的整数。' >&2; exit 1
fi
PORT_NUMBER=$((10#$PORT_NUMBER))
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/remnote-ai-queue-grader.log"
[[ "$NODE_BIN" = /* && -x "$NODE_BIN" ]] || { echo '请先安装 Node.js 并确认 command -v node 返回绝对路径。' >&2; exit 1; }
[[ -f "$PROJECT_DIR/dist/index.html" ]] || { echo '缺少 dist/，请先运行 npm install && npm run build。' >&2; exit 1; }
LISTENERS="$(/usr/sbin/lsof -nP -t -iTCP:"$PORT_NUMBER" -sTCP:LISTEN 2>/dev/null || true)"
OWN_PID="$(launchctl print "$DOMAIN/$LABEL" 2>/dev/null | awk '/pid =/{print $3; exit}' || true)"
for pid in $LISTENERS; do
  if [[ "$pid" != "$OWN_PID" ]]; then
    echo "$PORT_NUMBER 已被其他进程占用；未停止或修改该进程：" >&2
    /usr/sbin/lsof -nP -iTCP:"$PORT_NUMBER" -sTCP:LISTEN >&2
    exit 1
  fi
done
xml() { printf '%s' "$1" | sed -e 's/\&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' -e "s/'/\&apos;/g"; }
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
TEMP_PLIST="$(mktemp)"
trap 'rm -f "$TEMP_PLIST"' EXIT
cat > "$TEMP_PLIST" <<PLIST_XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>$(xml "$NODE_BIN")</string><string>$(xml "$PROJECT_DIR/scripts/serve-dist.cjs")</string></array>
<key>WorkingDirectory</key><string>$(xml "$PROJECT_DIR")</string>
<key>EnvironmentVariables</key><dict><key>PORT</key><string>$PORT_NUMBER</string></dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>10</integer>
<key>StandardOutPath</key><string>$(xml "$LOG")</string>
<key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict></plist>
PLIST_XML
plutil -lint "$TEMP_PLIST"
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
mv "$TEMP_PLIST" "$PLIST"
chmod 644 "$PLIST"
launchctl bootstrap "$DOMAIN" "$PLIST"
for attempt in {1..30}; do
  if /usr/bin/curl -fsS --max-time 1 "http://127.0.0.1:$PORT_NUMBER/manifest.json" >/dev/null 2>&1; then
    echo "已安装并启动：$PLIST"
    echo "RemNote 加载地址：http://localhost:$PORT_NUMBER"
    exit 0
  fi
  sleep 0.2
done
echo "已安装但服务未就绪，请检查日志：$LOG" >&2
exit 1
