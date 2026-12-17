@echo off
setlocal
rem Launch ChromeTabs. On first run it installs Node.js (if missing, after asking) and the app's dependencies.
cd /d "%~dp0"

rem Node.js may be installed but not on PATH yet (e.g. installed while this window was open).
where node >nul 2>nul || if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul || call :install_node || goto :fail

rem Node 18 or newer is needed to install the app's dependencies.
set "NODE_MAJOR=0"
for /f "tokens=1 delims=v." %%a in ('node -v') do set "NODE_MAJOR=%%a"
if %NODE_MAJOR% LSS 18 (
  echo Your Node.js is too old ^(v%NODE_MAJOR%^). ChromeTabs needs Node.js 18 or newer.
  call :install_node || goto :fail
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo First run: installing dependencies, this takes a minute or two...
  call npm install || goto :fail
)
rem npm can report "up to date" while Electron's binary is still missing (e.g. an earlier install
rem was interrupted during Electron's download), so fetch the binary directly if needed.
if not exist "node_modules\electron\dist\electron.exe" (
  echo Downloading Electron...
  node "node_modules\electron\install.js" || goto :fail
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo Electron could not be downloaded. Check your internet connection and run ChromeTabs.bat again.
  goto :fail
)
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0

:install_node
echo.
echo ChromeTabs needs Node.js ^(free, from nodejs.org^).
where winget >nul 2>nul || goto :manual_node
choice /C YN /M "Install Node.js LTS now"
if errorlevel 2 goto :manual_node
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul && exit /b 0
echo.
echo Node.js was installed, but this window can't see it yet. Close it and run ChromeTabs.bat again.
exit /b 1

:manual_node
echo.
echo Opening the Node.js download page. Install the LTS version, then run ChromeTabs.bat again.
start "" "https://nodejs.org/en/download"
exit /b 1

:fail
echo.
pause
exit /b 1
