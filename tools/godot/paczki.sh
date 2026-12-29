#!/bin/bash
# Packs what zbuduj.sh has built into godot/build/paczki/: for Linux an archive and a .deb, for Windows an archive and an installer.
#   tools/godot/paczki.sh 0.7.12 [linux] [windows]     needs dpkg-deb, zip and makensis (package nsis)
set -e
cd "$(dirname "$0")/../.."
V=$1; shift; P=tools/godot/paczka; B=godot/build; OUT=$B/paczki; mkdir -p $OUT
T=$(mktemp -d); trap 'rm -r "$T"' EXIT
# packing takes most of the time, so all of it goes at once
PACK=()
for os in "${@:-linux}"; do
  if [ "$os" = linux ]; then
    mkdir -p "$T/ZelaznaKurtyna"; cp $B/linux/ZelaznaKurtyna.x86_64 $B/linux/zasady "$T/ZelaznaKurtyna/"
    tar cf - -C $B/linux --transform 's,^,ZelaznaKurtyna/,' ZelaznaKurtyna.x86_64 zasady | gzip -6 > $OUT/ZelaznaKurtyna-Linux.tar.gz & PACK+=($!)
    D="$T/deb"; mkdir -p "$D/DEBIAN" "$D/opt" "$D/usr/share/applications" "$D/usr/share/icons/hicolor/512x512/apps" "$D/usr/games"
    mv "$T/ZelaznaKurtyna" "$D/opt/zelazna-kurtyna"; chmod 755 "$D"/opt/zelazna-kurtyna/*
    cp $P/zelazna-kurtyna.desktop "$D/usr/share/applications/"; cp public/icons/icon-512.png "$D/usr/share/icons/hicolor/512x512/apps/zelazna-kurtyna.png"
    ln -s /opt/zelazna-kurtyna/ZelaznaKurtyna.x86_64 "$D/usr/games/zelazna-kurtyna"
    printf '%s\n' "Package: zelazna-kurtyna" "Version: $V" "Architecture: amd64" "Section: games" "Priority: optional" "Maintainer: anbow1 <anbow1@users.noreply.github.com>" \
      "Installed-Size: $(du -sk "$D/opt" | cut -f1)" "Depends: libc6, libfontconfig1, libvulkan1" "Recommends: mesa-vulkan-drivers, libpulse0" \
      "Description: Żelazna Kurtyna" " Współczesna strategia czasu rzeczywistego: potyczki z bazami, dwie kampanie i szkolenie." > "$D/DEBIAN/control"
    dpkg-deb --root-owner-group -Zgzip -z6 --build "$D" $OUT/ZelaznaKurtyna-Linux.deb > /dev/null & PACK+=($!)
  else
    mkdir -p "$T/win/ZelaznaKurtyna"; cp $B/windows/ZelaznaKurtyna.exe $B/windows/zasady.exe "$T/win/ZelaznaKurtyna/"
    rm -f $OUT/ZelaznaKurtyna-Windows.zip; (cd "$T/win" && zip -qr - ZelaznaKurtyna) > $OUT/ZelaznaKurtyna-Windows.zip & PACK+=($!)
    python3 $P/ikona.py public/icons/icon-192.png "$T/ikona.ico"
    makensis -V2 -INPUTCHARSET UTF8 -DVERSION="$V" -DFROM="$T/win/ZelaznaKurtyna" -DICON="$T/ikona.ico" -DOUT="$PWD/$OUT/ZelaznaKurtyna-instalator.exe" $P/instalator.nsi & PACK+=($!)
  fi
done
for p in "${PACK[@]}"; do wait "$p"; done
ls -la $OUT
