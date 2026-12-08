@echo off
rem Ask an Advisor: double-click this file (Windows) to start the app at http://localhost:3000.
rem
rem It checks Node.js, gets the latest code (or unzips ask-an-advisor...zip sitting next to it, or
rem downloads the project if this file sits on its own),
rem installs packages, creates .env.local, starts Ollama and offers to download the AI model, then
rem starts the app and opens it in your browser. Leave the window open while you use the app; press
rem Ctrl+C in it (or close it) to stop.

setlocal EnableExtensions EnableDelayedExpansion
title Ask an Advisor
set "REPO_URL=https://github.com/Evan-LiVigni/ask-an-advisor.git"
set "PORT=3000"
set "URL=http://localhost:%PORT%"
cd /d "%~dp0"

rem 1. Node.js 22.13 or newer
where node >nul 2>nul
if errorlevel 1 (
  start "" "https://nodejs.org/en/download"
  echo.
  echo Node.js isn't installed. Install the LTS version from nodejs.org ^(the page just opened^), then double-click this file again.
  goto :fail
)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 (
  start "" "https://nodejs.org/en/download"
  echo.
  echo Your Node.js is too old; the app needs 22.13 or newer. Install the LTS version from nodejs.org, then try again.
  goto :fail
)

rem 2. The project folder: this folder; a folder named ask-an-advisor... next to this file (also one
rem    level deeper, the way Windows "Extract All" nests it); a downloaded ask-an-advisor...zip next to
rem    this file, which gets unzipped; or a fresh download from GitHub
set "APP_DIR="
if exist "package.json" if exist "src\shell\AdvisorApp.tsx" set "APP_DIR=%CD%"
if not defined APP_DIR call :find_project
if not defined APP_DIR (
  set "ZIP="
  for %%z in ("ask-an-advisor*.zip") do if not defined ZIP set "ZIP=%%~fz"
  if defined ZIP (
    echo.
    echo Unzipping !ZIP!...
    tar -xf "!ZIP!" -C "%CD%"
    if errorlevel 1 powershell -NoProfile -Command "Expand-Archive -LiteralPath '!ZIP!' -DestinationPath '%CD%' -Force"
    call :find_project
  )
)
if not defined APP_DIR (
  where git >nul 2>nul
  if errorlevel 1 (
    start "" "https://git-scm.com/download/win"
    echo.
    echo Git isn't installed. Install it from git-scm.com ^(the page just opened^), then double-click this file again.
    goto :fail
  )
  echo.
  echo Downloading the project from GitHub into %CD%\ask-an-advisor ^(sign in if it asks^)...
  git clone "%REPO_URL%" ask-an-advisor
  if errorlevel 1 (
    echo.
    echo Couldn't download the project. Easiest fix: install GitHub Desktop, use File ^> Clone repository ^> Evan-LiVigni/ask-an-advisor, then double-click start-app.cmd inside that folder.
    goto :fail
  )
  set "APP_DIR=%CD%\ask-an-advisor"
)
cd /d "%APP_DIR%"

rem 3. The latest code (skipped when you have changes of your own)
where git >nul 2>nul
if not errorlevel 1 if exist ".git" (
  set "DIRTY="
  for /f "delims=" %%i in ('git status --porcelain --untracked-files=no') do set "DIRTY=1"
  if defined DIRTY (
    echo You have changes of your own, so the code wasn't updated.
  ) else (
    echo.
    echo Getting the latest code...
    git pull --ff-only --quiet
    if errorlevel 1 echo ^(Couldn't update, so starting the version you have.^)
  )
)

rem 4. Packages (first time, or after the package list changed)
node -e "const fs=require('fs');try{process.exit(fs.statSync('package-lock.json').mtimeMs>fs.statSync('node_modules/.package-lock.json').mtimeMs?1:0)}catch{process.exit(1)}"
if errorlevel 1 (
  echo.
  echo Installing packages ^(the first time takes a few minutes^)...
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    echo.
    echo Installing packages failed. Copy the messages above and send them to Claude.
    goto :fail
  )
)

rem 5. Settings
if not exist ".env.local" (
  copy ".env.example" ".env.local" >nul
  echo Created .env.local with the default settings.
)

rem 6. The AI model (Ollama), unless .env.local switches the app to the Claude API
set "PROVIDER=ollama"
set "MODEL=qwen3:8b"
for /f "tokens=1,* delims==" %%a in ('findstr /b /c:"LLM_PROVIDER=" ".env.local"') do set "PROVIDER=%%b"
for /f "tokens=1,* delims==" %%a in ('findstr /b /c:"OLLAMA_MODEL=" ".env.local"') do set "MODEL=%%b"
set "PROVIDER=!PROVIDER: =!"
set "MODEL=!MODEL: =!"
if /i not "!PROVIDER!"=="ollama" goto :start

where ollama >nul 2>nul
if errorlevel 1 (
  echo Ollama isn't installed, so the chat can't answer yet ^(the Transfer credit and Degree audit tools still work^). Get it from https://ollama.com
  goto :start
)
curl -s -o nul -m 2 http://localhost:11434/api/tags
if errorlevel 1 (
  echo.
  echo Starting Ollama...
  if exist "%LOCALAPPDATA%\Programs\Ollama\ollama app.exe" (
    start "" "%LOCALAPPDATA%\Programs\Ollama\ollama app.exe"
  ) else (
    start "Ollama" /min ollama serve
  )
  for /l %%i in (1,1,20) do (
    curl -s -o nul -m 2 http://localhost:11434/api/tags && goto :ollama_up
    timeout /t 1 /nobreak >nul
  )
)
:ollama_up
rem (A pipe runs in a fresh cmd without delayed expansion, so this line uses %MODEL%.)
ollama list | findstr /b /c:"%MODEL% " >nul
if errorlevel 1 (
  set "ANSWER="
  set /p "ANSWER=The AI model !MODEL! isn't downloaded yet (about 5 GB, one time). Download it now? [y/N] "
  if /i "!ANSWER!"=="y" (
    ollama pull !MODEL!
  ) else (
    echo Skipped. The chat won't answer until you run: ollama pull !MODEL!
  )
)

:start
rem 7. Already running? Just open it.
curl -s -o nul -m 2 %URL%
if not errorlevel 1 (
  echo.
  echo Something is already running at %URL%, so opening it.
  start "" "%URL%"
  pause
  exit /b 0
)

rem 8. Start the app and open the browser once it answers
echo.
echo Starting Ask an Advisor at %URL%
echo Leave this window open while you use the app. Press Ctrl+C here to stop it.
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 120;$i++){Start-Sleep 2; try{Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%URL%' | Out-Null; Start-Process '%URL%'; break}catch{ if($_.Exception.Response){ Start-Process '%URL%'; break } }}"
call npm run dev -- --port %PORT%
exit /b 0

:find_project
rem Sets APP_DIR to the first ask-an-advisor... folder (or one nested inside it) that holds the app.
for /d %%d in ("ask-an-advisor*") do (
  if not defined APP_DIR if exist "%%~fd\src\shell\AdvisorApp.tsx" set "APP_DIR=%%~fd"
  if not defined APP_DIR for /d %%e in ("%%~fd\ask-an-advisor*") do if not defined APP_DIR if exist "%%~fe\src\shell\AdvisorApp.tsx" set "APP_DIR=%%~fe"
)
exit /b 0

:fail
echo.
pause
exit /b 1
