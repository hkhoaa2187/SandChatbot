@echo off
chcp 65001 >nul
echo ===================================================
echo   SAND OMNIAI - OMNICHANNEL HUB SIMULATOR (NO N8N)
echo ===================================================
echo Dang khoi dong tai: http://127.0.0.1:3456
echo Chi may ban truy cap duoc, KHONG gui tin ra kenh that.
echo Nhan Ctrl+C de dung.
start "" "http://127.0.0.1:3456"
node --no-warnings "%~dp0test_local.mjs"
pause
