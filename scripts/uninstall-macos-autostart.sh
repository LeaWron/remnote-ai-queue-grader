#!/bin/bash
set -euo pipefail
LABEL="com.leawron.remnote-ai-queue-grader"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
echo '已卸载自启并停止本插件服务；项目文件和日志保留。'
