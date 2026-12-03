@echo off
chcp 65001 >nul
echo ===================================================
echo   SAND OUTFIT - ZALO x AI SIMULATOR (LOCAL ONLY)
echo ===================================================
echo Dang khoi dong tai: http://127.0.0.1:3456
echo Chi may ban truy cap duoc, KHONG dung vao Zalo that.
echo Nhan Ctrl+C de dung.
start "" "http://127.0.0.1:3456"
node --no-warnings "%~dp0test_local.mjs"
pause
