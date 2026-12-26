@echo off
title Tetris Board Game Online - Server
cd /d "%~dp0"

echo ==================================================
echo   Tetris Board Game Online (2P Versus Server)
echo ==================================================
echo.

where node >nul 2>nul
if errorlevel 1 goto NO_NODE

if exist "node_modules" goto CHECK_BUILD
echo [1/3] Installing dependencies...
call npm install
if errorlevel 1 goto FAIL

:CHECK_BUILD
if exist "server\dist\index.js" if exist "client\dist\index.html" goto START_SERVER
echo [2/3] Building project (shared / client / server)...
call npm run build
if errorlevel 1 goto FAIL

:START_SERVER
echo [3/3] Starting game server...
echo.
echo   Local URL : http://localhost:3001
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /i "IPv4"') do (
  for /f "tokens=* delims= " %%b in ("%%a") do echo   LAN URL   : http://%%b:3001
)
echo.
echo   Press Ctrl+C or close this window to stop the server.
echo ==================================================
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3001"
call npm start
goto END

:NO_NODE
echo [ERROR] Node.js not found. Please install Node.js 18+.
goto END

:FAIL
echo [ERROR] Command failed. Please check the output above.

:END
echo.
pause
