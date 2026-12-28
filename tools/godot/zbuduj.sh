#!/bin/bash
# Builds the Godot version for Linux and Windows: godot/build/<system>/ holds the game and its rules program.
#   GODOT=/path/to/godot tools/godot/zbuduj.sh [linux] [windows]     needs Godot 4.8 with export templates, and bun
set -e
cd "$(dirname "$0")/../.."
GODOT=${GODOT:-godot}
tools/godot/przygotuj.sh
"$GODOT" --headless --path godot --import > /dev/null
for os in "${@:-linux}"; do
  tools/godot/zasady.sh "$os"
  mkdir -p "godot/build/$os"
  if [ "$os" = windows ]; then preset=Windows game=ZelaznaKurtyna.exe rules=zasady.exe; else preset=Linux game=ZelaznaKurtyna.x86_64 rules=zasady; fi
  "$GODOT" --headless --path godot --export-release "$preset" "build/$os/$game"
  cp "godot/rules/$rules" "godot/build/$os/"
done
