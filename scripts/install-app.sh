#!/bin/zsh
# Builds Ward's own app and puts it in ~/Applications: a window with a Dock icon, without a browser.
# It shows the page of the Ward server, and starts the server when it is off.
#
#   scripts/install-app.sh               build and install; run it again after an update or a port change
#   scripts/install-app.sh --uninstall   remove the app
#   WARD_APP_DIR=<folder> …              another folder than ~/Applications
set -euo pipefail

WARD_REPO="${0:A:h:h}"
source "$WARD_REPO/bin/ward-ports"
ID="dev.ward.app"
DIR="${WARD_APP_DIR:-$HOME/Applications}"
APP="$DIR/Ward.app"

# Never replace or remove another app that has the same name.
ours() { [[ "$(plutil -extract CFBundleIdentifier raw "$APP/Contents/Info.plist" 2>/dev/null)" == "$ID" ]]; }
if [[ -e "$APP" ]] && ! ours; then
  echo "$APP is another app, so Ward's app is not touched. Move it first." >&2
  exit 1
fi

if [[ "${1:-}" == "--uninstall" ]]; then
  [[ -e "$APP" ]] || { echo "Ward's app is not installed."; exit 0; }
  osascript -e "if application id \"$ID\" is running then tell application id \"$ID\" to quit" >/dev/null 2>&1 || true
  rm -rf "$APP"
  echo "Removed $APP"
  exit 0
fi

xcode-select -p >/dev/null 2>&1 || { echo "Ward's app needs Apple's command line tools. Run: xcode-select --install" >&2; exit 1; }

mkdir -p "$DIR"
work="$(mktemp -d "${TMPDIR:-/tmp}/ward-app.XXXXXX")"
trap 'rm -rf "$work"' EXIT
new="$work/Ward.app/Contents"
mkdir -p "$new/MacOS" "$new/Resources"
cat > "$new/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$ID</string>
<key>CFBundleName</key><string>Ward</string>
<key>CFBundleExecutable</key><string>Ward</string>
<key>CFBundleIconFile</key><string>ward</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSMinimumSystemVersion</key><string>12.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSExceptionDomains</key><dict><key>localhost</key><dict><key>NSIncludesSubdomains</key><true/><key>NSExceptionAllowsInsecureHTTPLoads</key><true/></dict></dict></dict>
<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>$ID</string><key>CFBundleURLSchemes</key><array><string>ward</string></array></dict></array>
</dict></plist>
PLIST
plutil -insert WardURL -string "${WARD_APP_URL:-http://ward.localhost:$WARD_MAIN_PORT/}" "$new/Info.plist"
plutil -insert WardCommand -string "$WARD_REPO/bin/ward" "$new/Info.plist"

echo "Building Ward's app"
swiftc -O -swift-version 5 -o "$new/MacOS/Ward" "$WARD_REPO/core/mac/window.swift"
"$new/MacOS/Ward" --icon "$WARD_REPO/phone/public/icon-512.png" "$work/icon.png"
mkdir "$work/ward.iconset"
for size in 16 32 128 256 512; do
  sips -z $size $size "$work/icon.png" --out "$work/ward.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) "$work/icon.png" --out "$work/ward.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$work/ward.iconset" -o "$new/Resources/ward.icns"
codesign --force -s - "$work/Ward.app" 2>/dev/null
rm -rf "$APP"
mv "$work/Ward.app" "$APP"
echo "Installed $APP. If Ward's app was open, quit it and open it again."
