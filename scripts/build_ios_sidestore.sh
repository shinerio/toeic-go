#!/usr/bin/env bash
set -euo pipefail

export PATH="${HOME}/.cargo/bin:${HOME}/.local/bin:${PATH}"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERSION=""
OUT_IPA=""
SKIP_FRONTEND=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      VERSION="${2#v}"
      shift 2
      ;;
    --output)
      OUT_IPA="$2"
      shift 2
      ;;
    --skip-frontend)
      SKIP_FRONTEND=1
      shift
      ;;
    *)
      echo "Unknown option: $1" >&2
      echo "Usage: $0 [--version <semver>] [--output <path/to/out.ipa>] [--skip-frontend]" >&2
      exit 1
      ;;
  esac
done

if [[ -z "$VERSION" ]]; then
  VERSION="$(node -p "require('${ROOT_DIR}/package.json').version")"
fi

echo "==> TOEIC Go iOS SideStore build: v${VERSION}"

echo "==> [1/6] 检查 Xcode 与 iPhoneOS SDK 环境..."
DEV_DIR="$(xcode-select -p 2>/dev/null || true)"
if [[ -z "$DEV_DIR" || "$DEV_DIR" == "/Library/Developer/CommandLineTools" ]]; then
  if [[ -d "/Applications/Xcode.app/Contents/Developer" ]]; then
    export DEVELOPER_DIR="/Applications/Xcode.app/Contents/Developer"
  else
    echo "错误：尚未安装 Xcode。请先从 Mac App Store 安装 Xcode，再运行："
    echo "  sudo xcode-select -s /Applications/Xcode.app/Contents/Developer"
    echo "  sudo xcodebuild -license accept"
    exit 1
  fi
fi

if ! xcodebuild -version >/dev/null 2>&1; then
  echo "错误：xcodebuild 不可用，请先同意 Xcode 许可协议：sudo xcodebuild -license accept"
  exit 1
fi

IOS_SDK_PATH="$(xcrun --sdk iphoneos --show-sdk-path 2>/dev/null || true)"
if [[ -z "$IOS_SDK_PATH" || ! -d "$IOS_SDK_PATH" ]]; then
  echo "错误：未检测到 iPhoneOS SDK，请确认 Xcode 安装完整。"
  exit 1
fi
echo "    使用 SDK: $IOS_SDK_PATH"

echo "==> [2/6] 检查 Rust iOS 编译目标与 Xcode 工程..."
if ! rustup target list --installed | grep -q "^aarch64-apple-ios$"; then
  rustup target add aarch64-apple-ios
fi

if [[ ! -f "src-tauri/gen/apple/project.yml" ]]; then
  npx tauri ios init --ci --skip-targets-install
fi

# Ensure empty / gitignored directories referenced by project.yml exist on fresh CI checkouts
mkdir -p src-tauri/gen/apple/assets src-tauri/gen/apple/Externals/arm64/release

if command -v xcodegen >/dev/null 2>&1; then
  (cd src-tauri/gen/apple && xcodegen generate >/dev/null)
else
  echo "    提示：未检测到 xcodegen，使用仓库已生成的 toeic-go.xcodeproj"
fi

echo "==> [3/6] 编译前端生产资源..."
if [[ "$SKIP_FRONTEND" -eq 0 ]]; then
  npm run build
else
  echo "    跳过前端构建（--skip-frontend）"
fi

echo "==> [4/6] 交叉编译 Rust 真机 Release 静态库 (aarch64-apple-ios)..."
SDKROOT="$IOS_SDK_PATH" \
IPHONEOS_DEPLOYMENT_TARGET=15.0 \
TAURI_ENV_PLATFORM=ios \
TAURI_ENV_ARCH=aarch64 \
cargo build --release --target aarch64-apple-ios --features custom-protocol --manifest-path src-tauri/Cargo.toml

mkdir -p src-tauri/gen/apple/Externals/arm64/release
cp -f src-tauri/target/aarch64-apple-ios/release/libtoeic_go_lib.a \
  src-tauri/gen/apple/Externals/arm64/release/libapp.a

echo "==> [5/6] 无签名链接编译 iPhone Release App (xcodebuild)..."
DERIVED_DIR="$ROOT_DIR/src-tauri/gen/apple/build/derived"
TOEIC_SKIP_TAURI_SCRIPT=1 xcodebuild \
  -project src-tauri/gen/apple/toeic-go.xcodeproj \
  -scheme toeic-go_iOS \
  -configuration release \
  -sdk iphoneos \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$DERIVED_DIR" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  DEVELOPMENT_TEAM="" \
  build

APP_BUNDLE="$DERIVED_DIR/Build/Products/release-iphoneos/TOEIC Go.app"
if [[ ! -d "$APP_BUNDLE" ]]; then
  APP_BUNDLE="$(find "$DERIVED_DIR/Build/Products" -maxdepth 3 -type d -name "*.app" | head -n 1 || true)"
fi

if [[ -z "$APP_BUNDLE" || ! -d "$APP_BUNDLE" ]]; then
  echo "错误：未找到构建生成的 .app 产物，请检查上方 xcodebuild 日志。"
  exit 1
fi

echo "==> [6/6] 打包 SideStore / AltStore 专用未签名 IPA..."
CUSTOM_OUTPUT=1
if [[ -z "$OUT_IPA" ]]; then
  CUSTOM_OUTPUT=0
  OUT_IPA="$ROOT_DIR/release/dist/toeic-go-v${VERSION}-ios-arm64.ipa"
fi
OUT_DIR="$(dirname "$OUT_IPA")"
TMP_STAGE="$(mktemp -d)"
trap 'rm -rf "$TMP_STAGE"' EXIT

mkdir -p "$OUT_DIR" "$TMP_STAGE/Payload"
cp -R "$APP_BUNDLE" "$TMP_STAGE/Payload/"

STAGED_APP="$(find "$TMP_STAGE/Payload" -maxdepth 1 -type d -name "*.app" | head -n 1)"
if [[ -f "$STAGED_APP/Info.plist" ]]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${VERSION}" "$STAGED_APP/Info.plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${VERSION}" "$STAGED_APP/Info.plist" 2>/dev/null || true
fi

# Strip any stale _CodeSignature so SideStore / AltStore re-signs cleanly with your free Apple ID
rm -rf "$STAGED_APP/_CodeSignature"

# Safety check: ensure no private user.db was accidentally copied into the bundle
if find "$STAGED_APP" -name "user.db*" | grep -q .; then
  echo "安全校验失败：检测到隐私文件 user.db！" >&2
  exit 1
fi

rm -f "$OUT_IPA"
(cd "$TMP_STAGE" && zip -qry "$OUT_IPA" Payload)

if [[ "$CUSTOM_OUTPUT" -eq 0 ]]; then
  LEGACY_DIR="$ROOT_DIR/release/ios"
  mkdir -p "$LEGACY_DIR"
  cp -f "$OUT_IPA" "$LEGACY_DIR/TOEIC-Go-iPhone-SideStore.ipa"
fi

IPA_SIZE="$(du -sh "$OUT_IPA" | awk '{print $1}')"
echo ""
echo "✅ 构建成功！"
echo "📦 Release IPA：$OUT_IPA ($IPA_SIZE)"
if [[ "$CUSTOM_OUTPUT" -eq 0 ]]; then
  echo "📦 本地兼容副本：$ROOT_DIR/release/ios/TOEIC-Go-iPhone-SideStore.ipa"
fi
echo ""
echo "下一步："
echo "  1. 将该 .ipa 通过 AirDrop 发送到 iPhone"
echo "  2. 开启 SideStore 本地环回 VPN，打开 SideStore -> Apps -> '+' 导入安装"
echo "  3. 详细说明见 docs/iPhone安装与SideStore续签指南.md"
