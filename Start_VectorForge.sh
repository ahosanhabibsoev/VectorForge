#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js was not found on this computer."
  echo "Please install Node.js 20+ (LTS) from: https://nodejs.org/"
  echo "On macOS: brew install node"
  echo "On Ubuntu/Debian: sudo apt install nodejs npm"
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] npm was not found on this computer."
  echo "Please reinstall Node.js 20+ (LTS) from: https://nodejs.org/"
  exit 1
fi

NEEDS_INSTALL=0
if [ ! -d "node_modules" ] || [ ! -f "node_modules/.bin/tsx" ] || [ ! -d "node_modules/express" ] || [ ! -d "node_modules/sharp" ]; then
  NEEDS_INSTALL=1
fi

if [ "$NEEDS_INSTALL" -eq 1 ]; then
  echo "First-time setup: installing dependencies..."
  npm install
  echo
fi

if [ ! -f "dist/index.html" ]; then
  echo "First-time setup: building UI..."
  npm run build
  echo
fi

echo "Starting VectorForge desktop suite..."
npm start
