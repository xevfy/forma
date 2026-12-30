#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
./scripts/linux.sh
arch=$(uname -m)
case "$arch" in x86_64|aarch64) ;; *) echo "Unsupported architecture: $arch" >&2; exit 1 ;; esac
cache="${FORMA_PACKAGING_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/forma-packaging}"
mkdir -p "$cache"
rsvg-convert -w 256 -h 256 ui/forma.svg >dist/forma.png
fetch() {
  if [ ! -s "$2" ]; then curl -fL --retry 3 "$1" -o "$2.next"; mv "$2.next" "$2"; fi
  chmod +x "$2"
}
fetch "https://github.com/linuxdeploy/linuxdeploy/releases/download/continuous/linuxdeploy-$arch.AppImage" "$cache/linuxdeploy-$arch.AppImage"
fetch "https://raw.githubusercontent.com/linuxdeploy/linuxdeploy-plugin-gtk/87d45fbe85bfcb31d885c4c66baba34b26443997/linuxdeploy-plugin-gtk.sh" "$cache/linuxdeploy-plugin-gtk.sh"
fetch "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-$arch.AppImage" "$cache/appimagetool-$arch.AppImage"
appdir=$(mktemp -d "$PWD/dist/.forma-appdir.XXXXXX")
trap 'rm -rf -- "$appdir"' EXIT
chmod 755 "$appdir"
mkdir -p "$appdir/usr/bin" "$appdir/usr/share/doc/forma"
cp dist/forma "$appdir/usr/bin/forma"
cp LICENSE THIRD_PARTY_NOTICES.txt ui/LUCIDE-LICENSE ui/INTER-LICENSE "$appdir/usr/share/doc/forma/"
export APPIMAGE_EXTRACT_AND_RUN=1 DEPLOY_GTK_VERSION=3
"$cache/linuxdeploy-$arch.AppImage" --appdir "$appdir" --executable dist/forma --desktop-file scripts/forma.desktop --icon-file dist/forma.png --plugin gtk
triplet=$(gcc -dumpmachine)
webkit="/usr/lib/$triplet/webkit2gtk-4.1"
test -d "$webkit"
mkdir -p "$appdir/usr/lib/$triplet"
cp -a "$webkit" "$appdir/usr/lib/$triplet/"
"$cache/linuxdeploy-$arch.AppImage" --appdir "$appdir" --deploy-deps-only "$appdir/usr/lib/$triplet/webkit2gtk-4.1"
# Bundle the GStreamer plugins WebKit loads when it starts.
gstreamer="/usr/lib/$triplet/gstreamer-1.0"
mkdir -p "$appdir/usr/lib/gstreamer-1.0" "$appdir/usr/libexec"
cp "$gstreamer/libgstapp.so" "$gstreamer/libgstcoreelements.so" "$appdir/usr/lib/gstreamer-1.0/"
cp "/usr/lib/$triplet/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner" "$appdir/usr/libexec/"
"$cache/linuxdeploy-$arch.AppImage" --appdir "$appdir" --deploy-deps-only "$appdir/usr/lib/gstreamer-1.0"
# WebKit's helper paths are compiled into its library. Rebase those paths to
# the bundled usr directory without changing the ELF section sizes.
python3 - "$appdir" "$triplet" <<'PY'
from pathlib import Path
import re,sys
root=Path(sys.argv[1]);triplet=sys.argv[2]
prefix=f'/usr/lib/{triplet}/webkit2gtk-4.1'.encode()
for path in (root/'usr/lib').glob('libwebkit2gtk-4.1.so*'):
 if path.is_symlink(): continue
 data=path.read_bytes()
 def replace(match):
  old=match.group();new=b'.'+old[4:]
  return new+b'\0'*(len(old)-len(new))
 data=re.sub(re.escape(prefix)+rb'[^\0]*\0',replace,data)
 path.write_bytes(data)
PY
# Keep GTK's discovery paths and allow the desktop's X11 or Wayland choice.
hook="$appdir/apprun-hooks/linuxdeploy-plugin-gtk.sh"
if [ -f "$hook" ]; then sed -i '/export GDK_BACKEND=x11/d' "$hook"; fi
cat >"$appdir/AppRun" <<'RUN'
#!/bin/bash
set -e
APPDIR="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
export APPDIR
export LD_LIBRARY_PATH="$APPDIR/usr/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export GST_PLUGIN_SYSTEM_PATH_1_0="$APPDIR/usr/lib/gstreamer-1.0"
export GST_PLUGIN_SCANNER_1_0="$APPDIR/usr/libexec/gst-plugin-scanner"
for hook in "$APPDIR"/apprun-hooks/*.sh; do [ ! -f "$hook" ] || source "$hook"; done
cd "$APPDIR/usr"
exec "$APPDIR/usr/bin/forma" "$@"
RUN
chmod +x "$appdir/AppRun"
ln -sfn forma.png "$appdir/.DirIcon"
ARCH="$arch" "$cache/appimagetool-$arch.AppImage" --comp zstd "$appdir" "$PWD/dist/Forma-$arch.AppImage"
