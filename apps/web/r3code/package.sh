#!/bin/bash
# Run from a checkout with the web workspace dependencies installed.
set -euo pipefail
cd "$(dirname "$0")"
[[ $(uname -s) == Darwin && $(uname -m) == arm64 ]] || { echo "Requires Apple Silicon macOS"; exit 1; }
if [[ $# == 0 ]]; then
  T3CODE_WEB_SOURCEMAP=0 T3CODE_DESKTOP_UPDATE_REPOSITORY=SORALNV/R3Code pnpm --dir .. run build
  frontend=../dist
else
  frontend=$1
fi
test -s "$frontend/index.html"
test -s "$frontend/third-party-licenses.json"
# Use only upstream's published client identifiers. Never source environment files.
public=../../../.env.example
key=$(sed -n 's/^T3CODE_CLERK_PUBLISHABLE_KEY=//p' "$public")
template=$(sed -n 's/^T3CODE_CLERK_JWT_TEMPLATE=//p' "$public")
relay=$(sed -n 's/^T3CODE_RELAY_URL=//p' "$public")
[[ "$key" == pk_live_* && "$template" == t3-relay && "$relay" == https://relay.t3.codes ]]
swift icon.swift
iconutil --convert icns icons/R3Code.iconset --output icons/R3Code.icns
swift build --package-path auth --disable-automatic-resolution -c release --product Connect
export MACOSX_DEPLOYMENT_TARGET=14.0
cargo build --release --locked
mkdir -p target/bundle
stage=$(mktemp -d "$PWD/target/package.XXXXXX")
trap 'rm -rf "$stage"' EXIT
image="$stage/image"
app="$image/R3Code.app"
resources="$app/Contents/Resources"
web="$resources/Frontend"
sdk=auth/.build/release
mkdir -p "$app/Contents/MacOS" "$app/Contents/Frameworks" "$web"
cp target/release/r3code "$app/Contents/MacOS/R3Code"
cp "$sdk/libConnect.dylib" "$app/Contents/Frameworks/"
cp -R "$sdk/Clerk_ClerkKit.bundle" "$resources/"
cp icons/R3Code.icns "$resources/"
# The same on-device dictation helper the official desktop app ships.
node ../../desktop/scripts/build-apple-speech.mjs --arch arm64 \
  --output "$resources/apple-speech/t3-apple-speech"
cp ../../../LICENSE "$resources/LICENSE.txt"
cp auth/.build/checkouts/clerk-ios/LICENSE "$resources/Clerk-LICENSE.txt"
rsync -a --exclude='*.map' --exclude='.vite' --exclude='favicon*' --exclude='*icon*.png' --exclude='manifest.webmanifest' "$frontend/" "$web/"
cp icons/icon.png "$web/apple-touch-icon.png"
sed -i '' -e 's|/favicon.ico|/apple-touch-icon.png|g' -e '/rel="manifest"/d' -e 's/T3 Code/R3Code/g' "$web/index.html"
plist="$app/Contents/Info.plist"
plutil -create xml1 "$plist"
add() { plutil -insert "$1" -string "$2" "$plist"; }
add CFBundleIdentifier io.github.soralnv.r3code
add CFBundleName R3Code
add CFBundleDisplayName R3Code
add CFBundleExecutable R3Code
add CFBundlePackageType APPL
add CFBundleIconFile R3Code.icns
add CFBundleVersion 51
version=$(plutil -extract version raw tauri.conf.json)
add CFBundleShortVersionString "$version"
add LSMinimumSystemVersion "$MACOSX_DEPLOYMENT_TARGET"
add NSHumanReadableCopyright "R3Code · Unofficial client based on T3 Code"
add NSLocalNetworkUsageDescription "Connect to a remote T3 Code host you pair on your private network."
add R3ClerkKey "$key"
add R3Template "$template"
add NSMicrophoneUsageDescription "R3Code uses the microphone for voice input."
add NSSpeechRecognitionUsageDescription "R3Code turns your dictation into text on this Mac."
plutil -insert NSAppTransportSecurity -dictionary "$plist"
plutil -insert NSAppTransportSecurity.NSAllowsLocalNetworking -bool true "$plist"
plutil -lint "$plist"
# Strip local symbols only from staged copies. Keep Swift exports for dynamic linking.
strip -x "$app/Contents/Frameworks/libConnect.dylib" "$resources/apple-speech/t3-apple-speech"
identity=${R3CODE_SIGN_IDENTITY:--}
codesign --force --sign "$identity" "$app/Contents/Frameworks/libConnect.dylib"
codesign --force --sign "$identity" "$resources/apple-speech/t3-apple-speech"
codesign --force --sign "$identity" "$app"
codesign --verify --deep --strict "$app"
ln -s /Applications "$image/Applications"
hdiutil create -quiet -srcfolder "$image" -volname R3Code -format UDZO -imagekey zlib-level=9 "$stage/R3Code.dmg"
hdiutil verify -quiet "$stage/R3Code.dmg"
if [[ -d target/bundle/R3Code.app ]]; then mv target/bundle/R3Code.app "$stage/previous.app"; fi
mv "$app" target/bundle/
mv "$stage/R3Code.dmg" target/bundle/
archive=target/bundle/R3Code.app.tar.gz
python3 - "$archive" target/bundle/R3Code.app <<'PY'
import sys, tarfile
archive, app = sys.argv[1], sys.argv[2]
with tarfile.open(archive, "w:gz") as tar:
    tar.add(app, arcname="R3Code.app")
PY
key="${R3CODE_UPDATER_KEY:-$HOME/.config/r3code/updater/minisign.pem}"
if [[ -f "$key" ]]; then
  python3 updater_signing.py sign --key "$key" --version "$version" \
    --file "$archive" --sig "$archive.sig"
  url="https://github.com/SORALNV/R3Code/releases/download/r3code-v${version}/R3Code.app.tar.gz"
  manifest_args=(manifest --version "$version" --url "$url" --sig "$archive.sig" --out target/bundle/latest.json)
  if [[ -n "${R3CODE_RELEASE_NOTES_FILE:-}" ]]; then
    manifest_args+=(--notes-file "$R3CODE_RELEASE_NOTES_FILE")
  fi
  python3 updater_signing.py "${manifest_args[@]}"
else
  echo "warning: updater key not found at $key; skipped R3Code.app.tar.gz.sig and latest.json" >&2
fi
du -sh target/bundle/R3Code.* target/bundle/latest.json 2>/dev/null || true
