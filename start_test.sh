#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

echo "==================================================="
echo "  SAND OMNIAI - OMNICHANNEL HUB SIMULATOR (NO N8N)"
echo "==================================================="
echo "Dang khoi dong tai: http://127.0.0.1:3456"
echo "Nhan Ctrl+C de dung."

if command -v open >/dev/null 2>&1; then
  (sleep 1 && open "http://127.0.0.1:3456") &
elif command -v xdg-open >/dev/null 2>&1; then
  (sleep 1 && xdg-open "http://127.0.0.1:3456") &
fi

node --no-warnings test_local.mjs
