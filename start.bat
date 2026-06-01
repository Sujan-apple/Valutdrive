@echo off
echo.
echo  ================================================
echo   VaultDrive - Vehicle Document Manager
echo  ================================================
echo.

:: Refresh PATH to include Node.js
set "NODEPATH=C:\Program Files\nodejs"
if exist "%NODEPATH%\node.exe" set "PATH=%NODEPATH%;%PATH%"

:: Check Node.js
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo  ERROR: Node.js not found.
    echo  Please install Node.js from https://nodejs.org
    pause
    exit /b 1
)

echo  Node.js: OK
node --version

:: Install dependencies if needed
if not exist "node_modules" (
    echo.
    echo  Installing dependencies...
    npm install
)

echo.
echo  Starting VaultDrive server...
echo  Open your browser and go to: http://localhost:3000
echo.
echo  Press Ctrl+C to stop the server.
echo.

node server.js

pause
