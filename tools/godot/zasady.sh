#!/bin/bash
# Builds the game's rules as programs without a window, which the Godot version starts by itself.
#   tools/godot/zasady.sh [linux] [windows]     needs bun (https://bun.sh)
set -e
cd "$(dirname "$0")/../.."
mkdir -p godot/rules; touch godot/rules/.gdignore
for os in "${@:-linux}"; do
  case $os in
    linux) bun build src/rts/most/server.ts --compile --minify --target=bun-linux-x64 --outfile godot/rules/zasady ;;
    windows) bun build src/rts/most/server.ts --compile --minify --target=bun-windows-x64 --outfile godot/rules/zasady.exe ;;
    *) echo "nieznany system: $os"; exit 1 ;;
  esac
done
