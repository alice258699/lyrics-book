#!/bin/bash
cd "$(dirname "$0")"

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "===================================================="
  echo "  尚未安裝 Node.js！"
  echo "  請先前往 https://nodejs.org/ 下載安裝 LTS 版本"
  echo "  安裝完成後再雙擊此檔案即可啟動。"
  echo "===================================================="
  open "https://nodejs.org/"
  read -p "按 Enter 鍵結束..."
  exit 1
fi

echo "正在啟動歌詞本製作工具..."
(sleep 2 && open "http://localhost:3456") &
node server.mjs
