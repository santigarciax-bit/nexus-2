#!/usr/bin/env bash
# N.E.X.U.S. 2.0 installer for Linux (Debian, Ubuntu, Raspberry Pi OS, Fedora, others via AppImage).
# Usage: ./install-linux.sh [path-to-package]   (defaults to a package in this folder)
set -e
P=$'\e[38;5;141m'; C=$'\e[38;5;117m'; N=$'\e[0m'
cat <<ART
${P}
          .-"""-.
        .'   ${C}o${P}   '.        ${N}N.E.X.U.S. 2.0${P}
   ${C}o${P}   /  .-"""""-.  \       ${N}Intelligence System${P}
      |  (   ${N}(@)${P}   )  |
       \  '-.....-'  /   ${C}o${P}
        '.    ${C}o${P}    .'
          '-.....-'
${N}
ART
ARCH=$(uname -m)
case "$ARCH" in x86_64|amd64) A=amd64;; aarch64|arm64) A=arm64;; *) echo "Unsupported CPU: $ARCH (need x86_64 or arm64; 32-bit Raspberry Pi OS is not supported)"; exit 1;; esac
echo "Detected: Linux $ARCH"
PKG="$1"
if [ -z "$PKG" ]; then
  for f in ./*"$A".deb ./*"$A".AppImage ./*.deb ./*.AppImage; do [ -f "$f" ] && PKG="$f" && break; done
fi
[ -f "$PKG" ] || { echo "No package found. Download the .deb or .AppImage for $A from the releases page and put it next to this script."; exit 1; }
echo "Installing $PKG ..."
case "$PKG" in
  *.deb) sudo apt-get update -qq || true
         sudo apt-get install -y "./$PKG" 2>/dev/null || sudo apt-get install -y "$PKG"
         sudo apt-get install -y gnome-keyring speech-dispatcher 2>/dev/null || true ;;
  *.AppImage) mkdir -p "$HOME/.local/bin" "$HOME/.local/share/applications"
              install -m 755 "$PKG" "$HOME/.local/bin/nexus.AppImage"
              # An AppImage adds no menu entry by itself, so write one.
              printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=N.E.X.U.S. 2.0' 'Comment=Personal AI command center' \
                "Exec=\"$HOME/.local/bin/nexus.AppImage\"" 'Icon=applications-science' 'Terminal=false' 'Categories=Utility;' \
                > "$HOME/.local/share/applications/nexus.desktop"
              echo "Installed to ~/.local/bin/nexus.AppImage and added to your applications menu." ;;
  *) echo "Unknown package type"; exit 1;;
esac
echo "${C}Done.${N} Launch N.E.X.U.S. from your applications menu."
