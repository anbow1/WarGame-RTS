#!/bin/bash
# Copies the shared models, textures and sounds into the Godot project (they are not kept twice in git).
set -e
cd "$(dirname "$0")/../.."
G=godot; mkdir -p $G/models/base $G/models/field $G/models $G/forest $G/ground $G/sounds
cp public/models/rts/*.glb public/models/rts/*.json $G/models/
rm -f $G/models/inf_* # the program has its own soldiers, godot/people (tools/anim/ludzie.py)
cp public/models/rts/base/*.glb $G/models/base/
cp public/models/rts/field/*.glb $G/models/field/
mkdir -p $G/models/buildings $G/models/farm $G/models/cars $G/models/ruins
cp public/models/rts/farm/*.glb $G/models/farm/
cp public/models/rts/cars/*.glb $G/models/cars/
cp public/models/rts/ruins/*.glb $G/models/ruins/
B=public/models/rts/buildings; cp $B/pl_set.glb $B/church_pl.glb $B/wood.glb $G/models/buildings/
# of these sets the maps use only a few houses (HOUSE_CATALOG in src/rts/most/map.ts)
python3 tools/godot/domy.py $B/rural.glb $G/models/buildings/rural.glb rural_04
python3 tools/godot/domy.py $B/brown.glb $G/models/buildings/brown.glb brown_09 brown_17 brown_24 brown_25 brown_26 brown_27 brown_28
python3 tools/godot/domy.py $B/down.glb $G/models/buildings/down.glb down_07
cp proba-silnikow/dane/las/* $G/forest/
mkdir -p $G/models/road; cp public/models/rts/road/*.glb $G/models/road/
for t in grass dry forest mud meadow track; do cp public/textures/ground/${t}_col.jpg public/textures/ground/${t}_nrm.jpg $G/ground/; done
cp public/textures/decals/*.webp $G/ground/
cp public/sounds/*.mp3 $G/sounds/
cp public/icons/icon-512.png $G/icon.png
# two models are packed in a way Godot cannot read
for m in ew_mtlb ew_hmmwv; do python3 tools/godot/rozpakuj.py public/models/rts/$m.glb $G/models/$m.glb; done
# and three have packed pictures that it reads too dark
for m in mbt_west ifv_west cargo_truck; do node tools/godot/ktx2png.cjs public/models/rts/$m.glb $G/models/$m.glb; done
# wheels, belts and ramps
python3 tools/godot/ruch.py $G/models/*.glb
# where dirt gathers and paint wears off (godot/wear, made by tools/godot/brud.py)
[ -n "$BEZ_BRUDU" ] || python3 tools/godot/nakladka.py $G/models/*.glb
# Godot never tries again a file it once failed to import
{ grep -l '^valid=false' -r $G/models --include='*.import' || true; } | while read -r f; do rm "$f"; done
