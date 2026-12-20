#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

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

(cd src-tauri/gen/apple && xcodegen generate >/dev/null)

echo "==> [3/6] 编译前端生产资源..."
npm run build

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

echo "==> [6/6] 打包 SideStore 专用未签名 IPA..."
OUT_DIR="$ROOT_DIR/release/ios"
OUT_IPA="$OUT_DIR/TOEIC-Go-iPhone-SideStore.ipa"
TMP_STAGE="$(mktemp -d)"
trap 'rm -rf "$TMP_STAGE"' EXIT

mkdir -p "$OUT_DIR" "$TMP_STAGE/Payload"
cp -R "$APP_BUNDLE" "$TMP_STAGE/Payload/"

# Strip any stale _CodeSignature so SideStore re-signs cleanly with your free Apple ID
rm -rf "$TMP_STAGE/Payload/"*.app/_CodeSignature

rm -f "$OUT_IPA"
(cd "$TMP_STAGE" && zip -qry "$OUT_IPA" Payload)

IPA_SIZE="$(du -sh "$OUT_IPA" | awk '{print $1}')"
echo ""
echo "✅ 构建成功！"
echo "📦 SideStore 安装包：$OUT_IPA ($IPA_SIZE)"
echo ""
echo "下一步："
echo "  1. 将该 .ipa 通过 AirDrop 发送到 iPhone"
echo "  2. 开启 SideStore 本地环回 VPN，打开 SideStore -> Apps -> '+' 导入安装"
echo "  3. 详细说明见 docs/iPhone安装与SideStore续签指南.md"
