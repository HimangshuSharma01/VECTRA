#!/usr/bin/env bash
set -euo pipefail

# VECTRA Cross-Platform Installer (macOS & Linux)
# Downloads (or uses a local) VECTRA zip, extracts it into a permanent folder
# so Chrome updates work in place, copies the folder path to your clipboard,
# and opens chrome://extensions.
#
# Note: Google Chrome blocks silent auto-install of unpacked/off-store
# extensions (and removed --load-extension from branded Chrome 137+).
# First install requires one toggle + "Load unpacked" click; future updates
# only require re-running this script and clicking Reload on the VECTRA card.

REPO="HimangshuSharma01/VECTRA"
INSTALL_DIR="${VECTRA_INSTALL_DIR:-$HOME/.vectra/extension}"
ZIP_PATH=""
NO_OPEN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir)
      INSTALL_DIR="$2"
      shift 2
      ;;
    --zip)
      ZIP_PATH="$2"
      shift 2
      ;;
    --no-open)
      NO_OPEN=1
      shift
      ;;
    -h|--help)
      cat <<'EOF'
Usage: scripts/install.sh [--zip <path>] [--dir <install-dir>] [--no-open]

Installs or updates VECTRA into a permanent unpacked extension folder
(default: ~/.vectra/extension), copies the path to the clipboard, and opens
chrome://extensions.
EOF
      exit 0
      ;;
    *)
      if [[ -z "$ZIP_PATH" && -f "$1" ]]; then
        ZIP_PATH="$1"
        shift
      else
        echo "Unknown argument: $1" >&2
        exit 1
      fi
      ;;
  esac
done

for cmd in unzip mktemp; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Missing required tool: $cmd" >&2
    exit 1
  fi
done

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

IS_UPDATE=0
if [[ -f "$INSTALL_DIR/manifest.json" ]]; then
  IS_UPDATE=1
fi

SOURCE_KIND=""
if [[ -n "$ZIP_PATH" ]]; then
  if [[ ! -f "$ZIP_PATH" ]]; then
    echo "Zip file not found: $ZIP_PATH" >&2
    exit 1
  fi
  SOURCE_KIND="zip"
else
  SCRIPT_PATH="${BASH_SOURCE[0]:-}"
  LOCAL_ZIP=""
  REPO_ROOT=""
  if [[ -n "$SCRIPT_PATH" && -f "$SCRIPT_PATH" ]]; then
    SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)"
    REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
    LOCAL_ZIP="$(ls -t "$REPO_ROOT"/vectra-v*.zip 2>/dev/null | head -n 1 || true)"
  fi
  if [[ -n "$LOCAL_ZIP" ]]; then
    ZIP_PATH="$LOCAL_ZIP"
    SOURCE_KIND="zip"
  elif [[ -n "$REPO_ROOT" && -f "$REPO_ROOT/dist/manifest.json" ]]; then
    SOURCE_KIND="dist"
    DIST_DIR="$REPO_ROOT/dist"
  else
    if ! command -v curl >/dev/null 2>&1; then
      echo "Missing curl — pass --zip <path> to install offline." >&2
      exit 1
    fi
    echo "Checking latest GitHub release for $REPO..."
    RELEASE_JSON="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest")"
    DOWNLOAD_URL="$(printf '%s' "$RELEASE_JSON" | python3 -c '
import json, sys
data = json.load(sys.stdin)
for a in data.get("assets", []):
    name = a.get("name", "")
    if name.endswith(".zip") and name.lower().startswith("vectra"):
        print(a["browser_download_url"])
        break
')"
    if [[ -z "$DOWNLOAD_URL" ]]; then
      echo "No VECTRA .zip asset found in latest GitHub release." >&2
      echo "Download a release zip manually or run: npm run build && npm run pack" >&2
      exit 1
    fi
    ZIP_PATH="$TMP_DIR/vectra.zip"
    echo "Downloading $DOWNLOAD_URL..."
    curl -fL "$DOWNLOAD_URL" -o "$ZIP_PATH"
    SOURCE_KIND="zip"
  fi
fi

STAGE_DIR="$TMP_DIR/stage"
mkdir -p "$STAGE_DIR"

if [[ "$SOURCE_KIND" == "zip" ]]; then
  echo "Unpacking $ZIP_PATH..."
  unzip -q -o "$ZIP_PATH" -d "$STAGE_DIR"
else
  echo "Copying built dist/ from $DIST_DIR..."
  cp -R "$DIST_DIR"/. "$STAGE_DIR"/
fi

# Remove any accidental sourcemaps
find "$STAGE_DIR" -type f -name '*.map' -delete

# Locate manifest.json at root (or inside a single wrapper directory)
PAYLOAD_DIR="$STAGE_DIR"
if [[ ! -f "$PAYLOAD_DIR/manifest.json" ]]; then
  FOUND_MANIFEST="$(find "$STAGE_DIR" -maxdepth 2 -name 'manifest.json' | head -n 1 || true)"
  if [[ -z "$FOUND_MANIFEST" ]]; then
    echo "Archive does not contain a valid Chrome extension manifest.json." >&2
    exit 1
  fi
  PAYLOAD_DIR="$(dirname "$FOUND_MANIFEST")"
fi

VERSION="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("version","unknown"))' "$PAYLOAD_DIR/manifest.json")"

if [[ -z "$INSTALL_DIR" || "$INSTALL_DIR" == "/" || "$INSTALL_DIR" == "$HOME" ]]; then
  echo "Refusing unsafe install directory: '$INSTALL_DIR'" >&2
  exit 1
fi
mkdir -p "$(dirname "$INSTALL_DIR")"
rm -rf "$INSTALL_DIR"
mkdir -p "$INSTALL_DIR"
cp -R "$PAYLOAD_DIR"/. "$INSTALL_DIR"/

COPIED=0
if command -v pbcopy >/dev/null 2>&1; then
  printf '%s' "$INSTALL_DIR" | pbcopy && COPIED=1
elif command -v wl-copy >/dev/null 2>&1; then
  printf '%s' "$INSTALL_DIR" | wl-copy && COPIED=1
elif command -v xclip >/dev/null 2>&1; then
  printf '%s' "$INSTALL_DIR" | xclip -selection clipboard && COPIED=1
elif command -v xsel >/dev/null 2>&1; then
  printf '%s' "$INSTALL_DIR" | xsel --clipboard --input && COPIED=1
fi

echo ""
echo "VECTRA v$VERSION is ready at:"
echo "  $INSTALL_DIR"
if [[ "$COPIED" -eq 1 ]]; then
  echo "  (Folder path copied to your clipboard.)"
fi
echo ""

if [[ "$NO_OPEN" -eq 0 ]]; then
  OS_NAME="$(uname -s)"
  if [[ "$OS_NAME" == "Darwin" ]]; then
    if [[ -d "/Applications/Google Chrome.app" ]]; then
      open -a "Google Chrome" "chrome://extensions" || true
    elif [[ -d "/Applications/Brave Browser.app" ]]; then
      open -a "Brave Browser" "chrome://extensions" || true
    elif [[ -d "/Applications/Microsoft Edge.app" ]]; then
      open -a "Microsoft Edge" "edge://extensions" || true
    fi
  elif [[ "$OS_NAME" == "Linux" ]]; then
    if command -v google-chrome >/dev/null 2>&1; then
      google-chrome "chrome://extensions" >/dev/null 2>&1 &
    elif command -v chromium >/dev/null 2>&1; then
      chromium "chrome://extensions" >/dev/null 2>&1 &
    elif command -v brave-browser >/dev/null 2>&1; then
      brave-browser "brave://extensions" >/dev/null 2>&1 &
    fi
  fi
fi

if [[ "$IS_UPDATE" -eq 1 ]]; then
  echo "Finish updating in Chrome (1 click):"
  echo "  1. Open chrome://extensions (if it did not open automatically)."
  echo "  2. Click the Reload icon on the VECTRA card."
else
  echo "Finish installing in Chrome (one-time setup):"
  echo "  1. Open chrome://extensions (if it did not open automatically)."
  echo "  2. Turn on Developer mode (top right)."
  echo "  3. Click Load unpacked, press Cmd+Shift+G (Mac) or paste the path above, and select:"
  echo "     $INSTALL_DIR"
fi
