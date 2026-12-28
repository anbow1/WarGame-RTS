#!/bin/bash
# Copies the shared data, models, textures and sounds into the Godot project.
set -e
cd "$(dirname "$0")/.."; P=../public; G=godot
mkdir -p $G/dane $G/modele $G/ziemia $G/dzwiek $G/las
find dane -maxdepth 1 -type f -exec cp {} $G/dane/ \;
cp dane/las/* $G/las/
for m in mbt_k2 mbt_east ifv_bmp3 ifv_borsuk art_krab art_msta inf_pl inf_ru; do cp $P/models/rts/$m.glb $G/modele/; done
for m in mbt_k2 mbt_east ifv_bmp3 ifv_borsuk art_krab art_msta; do cp $P/models/rts/$m.json $G/modele/; done
for t in grass dry forest mud meadow track; do cp $P/textures/ground/${t}_col.jpg $P/textures/ground/${t}_nrm.jpg $G/ziemia/; done
cp $P/textures/decals/*.webp $G/ziemia/
for s in cannon1 cannon2 cannon3 blast1 blast2 blast3 gun1 gun2 mg1 mg2 mg3 rifle1 rifle2 rifle3 howitzer1 rocket1 shell1 wreck1 birds fire tank; do cp $P/sounds/$s.mp3 $G/dzwiek/; done
