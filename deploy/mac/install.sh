#!/usr/bin/env bash
# Installs the eBay scraper as a macOS LaunchAgent:
#   - starts automatically when you log in
#   - restarts automatically if it crashes or is killed
#   - keeps the Mac from going to idle-sleep while it runs
#
# Usage (from anywhere):   bash deploy/mac/install.sh              (private: only this Mac can open it)
#                          bash deploy/mac/install.sh --network    (also reachable from other devices)
#                          bash deploy/mac/install.sh --network --no-password   (no login, skip the prompt)
# Password: set one with the APP_PASSWORD env var or answer the prompt (shown with --network);
#           --no-password installs with the login disabled, even if APP_PASSWORD is set.
# Optional env vars:       APP_PASSWORD=...  PORT=3000
set -euo pipefail

LABEL="com.ebayscraper.server"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs"
PORT="${PORT:-3000}"

# Private by default. Only --network exposes the app to the rest of your network.
EXPOSE=0
NO_PASSWORD=0
for arg in "$@"; do
  case "$arg" in
    --network) EXPOSE=1 ;;
    --no-password) NO_PASSWORD=1 ;;
    *) echo "Unknown option: $arg (supported: --network, --no-password)" >&2; exit 1 ;;
  esac
done
if (( EXPOSE )); then HOST="0.0.0.0"; else HOST="127.0.0.1"; fi

if [[ "$(uname)" != "Darwin" ]]; then
  echo "This installer is for macOS only." >&2; exit 1
fi

# launchd has a minimal PATH, so we must hand it absolute paths.
NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "Node.js not found. Install it first (e.g. 'brew install node') and re-run." >&2; exit 1
fi
NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
if (( NODE_MAJOR < 18 )); then
  echo "Node 18+ required (found $("$NODE_BIN" -v))." >&2; exit 1
fi

if [[ ! -d "/Applications/Google Chrome.app" ]]; then
  echo "WARNING: Google Chrome not found in /Applications. eBay blocks the scraper without a real Chrome." >&2
  echo "         Install Chrome from https://www.google.com/chrome/ (or set CHROME_PATH)." >&2
fi

# Password for the web page (recommended when exposed - the page can start scrapes and delete data).
APP_PASSWORD="${APP_PASSWORD-}"
if (( NO_PASSWORD )); then
  APP_PASSWORD=""   # explicit opt-out: ignore any APP_PASSWORD in the environment
elif (( EXPOSE )) && [[ -z "$APP_PASSWORD" && -t 0 ]]; then
  read -rsp "Choose a password for the web page (leave empty for none): " APP_PASSWORD; echo
fi

echo "Installing dependencies..."
(cd "$APP_DIR" && PUPPETEER_SKIP_DOWNLOAD=1 npm install --omit=dev --no-audit --no-fund)

xml_escape() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

mkdir -p "$HOME/Library/LaunchAgents" "$LOG_DIR"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>

  <!-- caffeinate -i -s: don't idle-sleep (and don't sleep on AC power) while the server runs -->
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string>
    <string>-i</string>
    <string>-s</string>
    <string>$(xml_escape "$NODE_BIN")</string>
    <string>$(xml_escape "$APP_DIR")/server.js</string>
  </array>

  <key>WorkingDirectory</key>
  <string>$(xml_escape "$APP_DIR")</string>

  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$(xml_escape "$(dirname "$NODE_BIN")"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
    <key>PORT</key>
    <string>$(xml_escape "$PORT")</string>
    <key>HOST</key>
    <string>$(xml_escape "$HOST")</string>
    <key>APP_PASSWORD</key>
    <string>$(xml_escape "$APP_PASSWORD")</string>
  </dict>

  <!-- start at login, and restart whenever the process exits for any reason -->
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <!-- wait at least 10s between restarts so a crash loop can't hammer the machine -->
  <key>ThrottleInterval</key>
  <integer>10</integer>

  <key>StandardOutPath</key>
  <string>$(xml_escape "$LOG_DIR")/ebayscraper.log</string>
  <key>StandardErrorPath</key>
  <string>$(xml_escape "$LOG_DIR")/ebayscraper.log</string>
</dict>
</plist>
EOF
chmod 600 "$PLIST"   # it may contain your password

# (Re)load the agent in the current user's GUI session (needed: the scraper opens a Chrome window).
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl enable "gui/$(id -u)/$LABEL"
launchctl kickstart -k "gui/$(id -u)/$LABEL"

sleep 2
echo
echo "Installed. The app is running and will start at every login."
echo "  This Mac : http://localhost:$PORT"
if (( EXPOSE )); then
  LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
  [[ -n "$LAN_IP" ]] && echo "  Network  : http://$LAN_IP:$PORT"
  [[ -z "$APP_PASSWORD" ]] && echo "  WARNING  : exposed on the network with no password set."
else
  echo "  Network  : OFF (private to this Mac). Re-run with --network to share it."
fi
if [[ -n "$APP_PASSWORD" ]]; then echo "  Password : ON (login required)"; else echo "  Password : OFF"; fi
echo "  Logs     : tail -f $LOG_DIR/ebayscraper.log"
echo "  Remove   : bash $APP_DIR/deploy/mac/uninstall.sh"
