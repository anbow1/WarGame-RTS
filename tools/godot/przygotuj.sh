#!/bin/bash
# Copies the shared models, textures and sounds into the Godot project (they are not kept twice in git).
set -e
cd "$(dirname "$0")/../.."
G=godot; mkdir -p $G/models $G/forest $G/ground $G/sounds
cp public/models/rts/*.glb public/models/rts/*.json $G/models/
cp public/models/rts/base/*.glb $G/models/base/
cp public/models/rts/field/*.glb $G/models/field/
cp proba-silnikow/dane/las/* $G/forest/
for t in grass dry forest mud meadow track; do cp public/textures/ground/${t}_col.jpg public/textures/ground/${t}_nrm.jpg $G/ground/; done
cp public/textures/decals/*.webp $G/ground/
cp public/sounds/*.mp3 $G/sounds/
# two models are packed in a way Godot cannot read
for m in ew_mtlb ew_hmmwv; do python3 tools/godot/rozpakuj.py public/models/rts/$m.glb $G/models/$m.glb; done
# and three have packed pictures that it reads too dark
for m in mbt_west ifv_west cargo_truck; do node tools/godot/ktx2png.cjs public/models/rts/$m.glb $G/models/$m.glb; done
# Godot never tries again a file it once failed to import
{ grep -l '^valid=false' $G/models/*.import || true; } | while read -r f; do rm "$f"; done
