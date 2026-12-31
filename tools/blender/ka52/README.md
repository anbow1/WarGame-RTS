# Ka-52

Makes `public/models/rts/heli_ka52.glb` from two downloaded models:

- `src/ka52.glb`: [Kamov Ka-52 Alligator](https://sketchfab.com/3d-models/kamov-ka-52-alligator-d443a085319a4cfd8abf304e1934e1ed) by mgg8, CC0 1.0.
- `src/heli_bulat.glb`: copy of `public/models/rts/heli_bulat.glb` (Rukh3D, CC BY 4.0); its gun barrel and the pilot's seat and cockpit (twice, side by side) are used.

`bash all.sh` runs `build.py` (shape, one atlas, baked maps), `paint.py` (numpy and Pillow) and `fin.py` (GLB),
then draws check pictures `g.png` (clay) and `p.png` (painted). Set `PY` to a Python with numpy and Pillow.
Frame: metres, +Y up, nose to +Z, on y = 0. Nodes `body`, `glass` (see-through, no textures), `rotor_lower`, `rotor_upper`; each rotor turns about its own node.
Everything `all.sh` writes stays out of git (`.gitignore`).
