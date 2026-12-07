#!/bin/bash
# Ask an Advisor: double-click this file (Mac) to start the app at http://localhost:3000.
# On Linux, run: bash start-app.command
#
# It checks Node.js, gets the latest code (or unzips ask-an-advisor...zip sitting next to it, or
# downloads the project if this file sits on its own),
# installs packages, creates .env.local, starts Ollama and offers to download the AI model, then
# starts the app and opens it in your browser. Leave the window open while you use the app; press
# Ctrl+C in it (or close it) to stop.

REPO_URL="https://github.com/Evan-LiVigni/ask-an-advisor.git"
PORT=3000
URL="http://localhost:$PORT"

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '%s\n' "$*"; }
fail() {
  printf '\n\033[31m%s\033[0m\n\n' "$*"
  read -r -p "Press Enter to close this window." _
  exit 1
}
open_url() {
  if command -v open >/dev/null 2>&1; then open "$1"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1
  fi
}
answers() { curl -s -o /dev/null --max-time 2 "$1"; }

cd "$(dirname "$0")" || fail "Couldn't open the folder this file is in."

# 1. Node.js 22.13 or newer
if ! command -v node >/dev/null 2>&1; then
  open_url "https://nodejs.org/en/download"
  fail "Node.js isn't installed. Install the LTS version from nodejs.org (the page just opened), then double-click this file again."
fi
if [ "$(node -e 'const [a,b]=process.versions.node.split(".").map(Number);console.log(a>22||(a===22&&b>=13)?1:0)')" != 1 ]; then
  open_url "https://nodejs.org/en/download"
  fail "Node.js $(node --version) is too old; the app needs 22.13 or newer. Install the LTS version from nodejs.org, then try again."
fi

# 2. The project folder: this folder; a folder named ask-an-advisor... next to this file (or one level
#    deeper); a downloaded ask-an-advisor...zip next to this file, which gets unzipped; or a fresh
#    download from GitHub
find_project() {
  for d in ask-an-advisor*/ ask-an-advisor*/ask-an-advisor*/; do
    if [ -f "${d}src/shell/AdvisorApp.tsx" ]; then APP_DIR="$PWD/${d%/}"; return 0; fi
  done
  return 1
}
APP_DIR=""
if [ -f package.json ] && [ -f src/shell/AdvisorApp.tsx ]; then
  APP_DIR="$PWD"
elif find_project; then
  :
elif ZIP="$(ls -t ask-an-advisor*.zip 2>/dev/null | head -1)" && [ -n "$ZIP" ]; then
  bold "Unzipping $ZIP..."
  unzip -q -o "$ZIP" || fail "Couldn't unzip $ZIP. Double-click it to unzip it yourself, then run this file again."
  find_project || fail "Unzipped $ZIP but couldn't find the app inside it."
else
  command -v git >/dev/null 2>&1 || fail "Git isn't installed. On a Mac, open Terminal, type: git --version  and accept the install, then double-click this file again."
  bold "Downloading the project from GitHub into $PWD/ask-an-advisor (sign in if it asks)..."
  git clone "$REPO_URL" ask-an-advisor || fail "Couldn't download the project. Easiest fix: download the ZIP from the repo's GitHub page (Code > Download ZIP), put it next to this file, and run this file again."
  APP_DIR="$PWD/ask-an-advisor"
fi
cd "$APP_DIR" || fail "Couldn't open $APP_DIR."

# 3. The latest code (skipped when you have changes of your own)
if command -v git >/dev/null 2>&1 && [ -d .git ]; then
  if [ -z "$(git status --porcelain --untracked-files=no)" ]; then
    bold "Getting the latest code..."
    git pull --ff-only --quiet || note "(Couldn't update, so starting the version you have.)"
  else
    note "You have changes of your own, so the code wasn't updated."
  fi
fi

# 4. Packages (first time, or after the package list changed)
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  bold "Installing packages (the first time takes a few minutes)..."
  npm install --no-fund --no-audit || fail "Installing packages failed. Copy the messages above and send them to Claude."
fi

# 5. Settings
if [ ! -f .env.local ]; then
  cp .env.example .env.local && note "Created .env.local with the default settings."
fi

# 6. The AI model (Ollama), unless .env.local switches the app to the Claude API
setting() { grep -E "^$1=" .env.local 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"[:space:]'; }
PROVIDER="$(setting LLM_PROVIDER)"
if [ "${PROVIDER:-ollama}" = "ollama" ]; then
  MODEL="$(setting OLLAMA_MODEL)"
  MODEL="${MODEL:-qwen3:8b}"
  if ! command -v ollama >/dev/null 2>&1; then
    note "Ollama isn't installed, so the chat can't answer yet (the Transfer credit and Degree audit tools still work). Get it from https://ollama.com"
  else
    if ! answers "http://localhost:11434/api/tags"; then
      bold "Starting Ollama..."
      open -a Ollama >/dev/null 2>&1 || (nohup ollama serve >/dev/null 2>&1 &)
      for _ in $(seq 1 20); do answers "http://localhost:11434/api/tags" && break; sleep 1; done
    fi
    if ! ollama list 2>/dev/null | awk 'NR>1 {print $1}' | grep -qx "$MODEL"; then
      read -r -p "The AI model $MODEL isn't downloaded yet (about 5 GB, one time). Download it now? [y/N] " ANSWER
      case "$ANSWER" in
        [yY]*) ollama pull "$MODEL" || note "The download didn't finish; the chat won't answer until it does." ;;
        *) note "Skipped. The chat won't answer until you run: ollama pull $MODEL" ;;
      esac
    fi
  fi
fi

# 7. Already running? Just open it.
if answers "$URL"; then
  bold "Something is already running at $URL, so opening it."
  open_url "$URL"
  read -r -p "Press Enter to close this window." _
  exit 0
fi

# 8. Start the app and open the browser once it answers
bold "Starting Ask an Advisor at $URL"
note "Leave this window open while you use the app. Press Ctrl+C here to stop it."
(
  for _ in $(seq 1 120); do
    sleep 2
    if answers "$URL"; then open_url "$URL"; break; fi
  done
) &
npm run dev -- --port "$PORT"
