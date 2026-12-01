#!/usr/bin/env bash
set -euo pipefail

export PATH="${HOME}/.cargo/bin:${HOME}/.local/bin:${PATH}"

# Build and package TOEIC Go for macOS (.app + .dmg).
# Usage:
#   ./scripts/package_macos.sh [--edition app|reading|full] [--target <rust-triple>] [--skip-build]
#
# Editions:
#   app     : Lightweight app-only bundle (imports resources-full.zip / resources-reading.zip in-app)
#   reading : Bundles release/.pack_reading/resources inside TOEIC Go.app/Contents/Resources/resources
#   full    : Bundles release/.pack_full/resources (or resources/) inside TOEIC Go.app/Contents/Resources/resources
#
# User data is NEVER bundled and always stays untouched in ~/Library/Application Support/TOEIC Go/data/user.db.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EDITION="app"
TARGET=""
SKIP_BUILD=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --edition)
      EDITION="$2"
      shift 2
      ;;
    --target)
      TARGET="$2"
      shift 2
      ;;
    --skip-build)
      SKIP_BUILD=1
      shift
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ "$EDITION" != "app" && "$EDITION" != "reading" && "$EDITION" != "full" ]]; then
  echo "Invalid --edition '$EDITION' (expected: app | reading | full)" >&2
  exit 1
fi

HOST_ARCH="$(uname -m)"
if [[ -z "$TARGET" ]]; then
  if [[ "$HOST_ARCH" == "arm64" ]]; then
    TARGET="aarch64-apple-darwin"
  else
    TARGET="x86_64-apple-darwin"
  fi
fi

case "$TARGET" in
  aarch64-apple-darwin) ARCH_LABEL="macos-arm64" ;;
  x86_64-apple-darwin) ARCH_LABEL="macos-x64" ;;
  universal-apple-darwin) ARCH_LABEL="macos-universal" ;;
  *) ARCH_LABEL="macos-${TARGET}" ;;
esac

VERSION="$(node -p "require('${ROOT_DIR}/package.json').version")"
echo "==> TOEIC Go macOS build: v${VERSION} | edition=${EDITION} | target=${TARGET}"

cd "$ROOT_DIR"

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  echo "==> Building frontend (tsc && vite build)..."
  npm run build

  echo "==> Building Tauri macOS .app bundle..."
  npx tauri build \
    --config src-tauri/tauri.macos.conf.json \
    --bundles app \
    --target "$TARGET"
fi

APP_SRC="${ROOT_DIR}/src-tauri/target/${TARGET}/release/bundle/macos/TOEIC Go.app"
if [[ ! -d "$APP_SRC" ]]; then
  echo "Error: built app bundle not found at ${APP_SRC}" >&2
  exit 1
fi

DIST_DIR="${ROOT_DIR}/release/dist"
STAGE_DIR="${ROOT_DIR}/release/.macos_stage_${EDITION}"
mkdir -p "$DIST_DIR"
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"

APP_OUT="${STAGE_DIR}/TOEIC Go.app"
cp -R "$APP_SRC" "$APP_OUT"

if [[ "$EDITION" == "reading" ]]; then
  RES_SRC="${ROOT_DIR}/release/.pack_reading/resources"
  if [[ ! -f "${RES_SRC}/bank.db" ]]; then
    echo "Error: reading resources pack not found at ${RES_SRC}/bank.db" >&2
    exit 1
  fi
  mkdir -p "${APP_OUT}/Contents/Resources"
  cp -R "$RES_SRC" "${APP_OUT}/Contents/Resources/resources"
elif [[ "$EDITION" == "full" ]]; then
  if [[ -f "${ROOT_DIR}/release/.pack_full/resources/bank.db" ]]; then
    RES_SRC="${ROOT_DIR}/release/.pack_full/resources"
  elif [[ -f "${ROOT_DIR}/resources/bank.db" ]]; then
    RES_SRC="${ROOT_DIR}/resources"
  else
    echo "Error: full resources pack not found (checked release/.pack_full/resources and resources/)" >&2
    exit 1
  fi
  mkdir -p "${APP_OUT}/Contents/Resources"
  cp -R "$RES_SRC" "${APP_OUT}/Contents/Resources/resources"
fi

# Safety check: ensure no private user.db was accidentally copied into the bundle
if find "$APP_OUT" -name "user.db*" | grep -q .; then
  echo "Security check failed: user.db found inside ${APP_OUT}!" >&2
  rm -rf "$STAGE_DIR"
  exit 1
fi

echo "==> Ad-hoc code signing TOEIC Go.app..."
xattr -cr "$APP_OUT" 2>/dev/null || true
codesign --force --deep --sign - "$APP_OUT"

if [[ "$EDITION" == "app" ]]; then
  DMG_NAME="toeic-go-v${VERSION}-${ARCH_LABEL}.dmg"
else
  DMG_NAME="toeic-go-v${VERSION}-${ARCH_LABEL}-${EDITION}.dmg"
fi
DMG_OUT="${DIST_DIR}/${DMG_NAME}"
rm -f "$DMG_OUT"

# Create drag-to-Applications symlink inside DMG staging folder
ln -s /Applications "${STAGE_DIR}/Applications"

echo "==> Creating DMG: ${DMG_OUT}"
DMG_OK=0
for attempt in 1 2 3; do
  if hdiutil create \
    -volname "TOEIC Go" \
    -srcfolder "$STAGE_DIR" \
    -ov \
    -format UDZO \
    "$DMG_OUT"; then
    DMG_OK=1
    break
  fi
  echo "hdiutil create failed (attempt ${attempt}/3), retrying in 5s..." >&2
  rm -f "$DMG_OUT"
  sleep 5
done
if [[ "$DMG_OK" -ne 1 ]]; then
  echo "Error: failed to create DMG after 3 attempts" >&2
  exit 1
fi

rm -rf "$STAGE_DIR"

DMG_SIZE="$(du -sh "$DMG_OUT" | awk '{print $1}')"
echo "==> Done! Artifact ready:"
echo "    ${DMG_OUT} (${DMG_SIZE})"
