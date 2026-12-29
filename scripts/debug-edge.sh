#!/usr/bin/env bash
# Launch a dedicated debug Edge/Chromium window for Tripo Studio (macOS / Linux / WSL with a GUI).
# Log in to studio.tripo3d.com inside it once, then run: node scripts/live-sync.mjs --watch
set -euo pipefail
PORT="${TRIPO_CDP_PORT:-9333}"
DATA_DIR="${TRIPO_DATA_DIR:-$HOME/.tripo-workflow}"
PROFILE_DIR="${TRIPO_EDGE_PROFILE:-$DATA_DIR/edge-profile}"
URL="https://studio.tripo3d.com/"
mkdir -p "$PROFILE_DIR"

BIN="${EDGE_BIN:-}"
if [ -z "$BIN" ]; then
  for c in microsoft-edge microsoft-edge-stable google-chrome chromium chromium-browser; do
    if command -v "$c" >/dev/null 2>&1; then BIN="$c"; break; fi
  done
fi
if [ -z "$BIN" ]; then
  echo "No Edge/Chromium found. Set EDGE_BIN or start a browser manually with --remote-debugging-port=$PORT --user-data-dir=<dedicated profile>." >&2
  exit 1
fi

"$BIN" --remote-debugging-port="$PORT" --user-data-dir="$PROFILE_DIR" "$URL" >/dev/null 2>&1 &
echo "Debug browser started on port $PORT (profile: $PROFILE_DIR)."
echo "Log in to studio.tripo3d.com in that window, then run: node scripts/live-sync.mjs --watch"
