@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   Snowline Studio
echo   正在启动本地同步服务器...
echo.
start "Snowline Sync" node server.mjs
timeout /t 2 >nul
start "" http://localhost:3030
