#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ "${FORMA_DEV:-0}" = "1" ]; then
  app="${1:-dist/Forma Dev.app}"
  cargo build --release --features live --locked
else
  app="${1:-dist/Forma.app}"
  cargo build --release --locked
fi
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "${CARGO_TARGET_DIR:-target}/release/forma" "$app/Contents/MacOS/forma.next"
mv -f "$app/Contents/MacOS/forma.next" "$app/Contents/MacOS/forma"
if [ -f ui/Forma.icns ]; then cp ui/Forma.icns "$app/Contents/Resources/"; fi
cp LICENSE THIRD_PARTY_NOTICES.txt "$app/Contents/Resources/"
cp ui/LUCIDE-LICENSE "$app/Contents/Resources/"
cp ui/INTER-LICENSE "$app/Contents/Resources/"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Forma</string>
<key>CFBundleDisplayName</key><string>Forma</string>
<key>CFBundleIdentifier</key><string>studio.forma.design</string>
<key>CFBundleExecutable</key><string>forma</string>
<key>CFBundleIconFile</key><string>Forma</string>
<key>CFBundleVersion</key><string>3</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleGetInfoString</key><string>Forma 0.1.0-alpha.3</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
if [ "${FORMA_DEV:-0}" = "1" ]; then
  mv "$app/Contents/MacOS/forma" "$app/Contents/MacOS/forma-dev"
  /usr/libexec/PlistBuddy -c 'Set :CFBundleName Forma Dev' -c 'Set :CFBundleDisplayName Forma Dev' -c 'Set :CFBundleIdentifier studio.forma.dev' -c 'Set :CFBundleExecutable forma-dev' "$app/Contents/Info.plist"
fi
codesign --force --deep --sign - "$app"
