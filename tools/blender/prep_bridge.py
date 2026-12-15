"""Prepare public/models/rts/bridge.{glb,json} from the downloaded "Bridge Decay Stages" model.

    blender -b --python tools/blender/prep_bridge.py -- --preview-dir tools/blender/out

The source holds three versions of one bridge stacked on top of each other (intact, damaged,
destroyed with rubble). They are split by height into three top-level nodes:
  - `intact`, `damaged`: as downloaded;
  - `destroyed`: the downloaded destroyed version with its middle span cut out of the deck and
    dropped into the river as two halves hinged at the piers, over the source's rubble heap.
Game frame: metres, +Y up, the bridge runs along Z (50 m), 10 m wide along X, centred on X/Z,
deck surface at y = 0 (the game puts it at the bridge's deck height). Diffuse texture only,
capped at 1024 px JPEG.
"""
import argparse
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slim_vehicle as sv  # noqa: E402
from prep_depots import purge_unused_images, simplify_materials  # noqa: E402

SRC = 'tools/blender/external/downloads/bridge_decay_stages_pbr.glb'
DEFAULT_OUT_DIR = 'public/models/rts'
LENGTH_M = 50.0
# Source (Blender, Z up): length along X (-1..1), width along Y, the three versions stacked in Z.
BANDS = (('intact', 0.44, 9.0), ('damaged', -0.215, 0.44), ('destroyed', -9.0, -0.215))
SPAN_HALF = 0.42      # half length of the middle span cut out of the destroyed bridge (source units)
RUBBLE_TOP = -0.85    # below this the destroyed version's rubble heap is kept where it is
DROP_DEG = 28.0       # how far each half of the fallen span tips into the river


def args_of():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out-dir', default=DEFAULT_OUT_DIR)
    ap.add_argument('--preview-dir', default=None)
    ap.add_argument('--tex', type=int, default=1024)
    return ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])


def split_bands(ob):
    parts = sv.split_loose(ob)
    groups = {name: [] for name, _, _ in BANDS}
    for p in parts:
        lo, hi = sv.bounds([p])
        cz = (lo.z + hi.z) / 2
        name = next(n for n, a, b in BANDS if a <= cz < b)
        groups[name].append(p)
    return {name: sv.join(obs, name) for name, obs in groups.items()}


def deck_level(ob):
    """Height of the deck surface: the commonest height of upward faces over the bridge ends."""
    bins = {}
    for f in ob.data.polygons:
        c = f.center
        if abs(c.x) > 0.75 and f.normal.z > 0.9:
            k = round(c.z / 0.005)
            bins[k] = bins.get(k, 0.0) + f.area
    return max(bins, key=bins.get) * 0.005


def drop_middle_span(ob, deck_z):
    """Cut the middle span out and tip its two halves down about the piers' edges."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    span = [f for f in bm.faces if abs(f.calc_center_median().x) < SPAN_HALF and f.calc_center_median().z > RUBBLE_TOP]
    span_set = set(span)
    # Faces of the span lose their shared vertices with the rest, so the halves can move.
    edges = {e for f in span for e in f.edges if any(g not in span_set for g in e.link_faces)}
    bmesh.ops.split_edges(bm, edges=list(edges))
    moved = set()
    for side in (-1.0, 1.0):
        hinge = Vector((side * SPAN_HALF, 0.0, deck_z))
        # tip the inner end down: the left half turns about +Y, the right half about -Y
        rot = Matrix.Translation(hinge) @ Matrix.Rotation(-math.radians(DROP_DEG) * side, 4, 'Y') @ Matrix.Translation(-hinge)
        for f in span:
            if (f.calc_center_median().x < 0) == (side < 0):
                for v in f.verts:
                    if v not in moved:
                        v.co = rot @ v.co
                        moved.add(v)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def to_game(ob, deck_z):
    lo, hi = sv.bounds([ob])
    s = LENGTH_M / (hi.x - lo.x)
    centre = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, deck_z))
    # Blender (X length, Y width, Z up) -> game (X width, Y up, Z length)
    axes = Matrix(((0, 1, 0, 0), (0, 0, 1, 0), (1, 0, 0, 0), (0, 0, 0, 1)))
    ob.data.transform(axes @ Matrix.Scale(s, 4) @ Matrix.Translation(-centre))
    return s


def run():
    a = args_of()
    obs = sv.load(os.path.abspath(SRC))
    src = sv.join(obs, 'src')
    simplify_materials([src], roughness=0.88, specular=0.25)
    bands = split_bands(src)
    decks = {name: deck_level(ob) for name, ob in bands.items()}
    drop_middle_span(bands['destroyed'], decks['destroyed'])
    scale = {name: to_game(ob, decks[name]) for name, ob in bands.items()}

    sv.downscale_textures(a.tex)
    obs = [bands['intact'], bands['damaged'], bands['destroyed']]
    purge_unused_images(obs)

    out_stem = os.path.abspath(os.path.join(a.out_dir, 'bridge'))
    os.makedirs(os.path.dirname(out_stem), exist_ok=True)
    sv.export(out_stem + '.glb', obs)
    info = {'source': os.path.basename(SRC), 'length': LENGTH_M}
    for name, ob in bands.items():
        lo, hi = sv.bounds([ob])
        info[name] = {
            'min': [round(v, 2) for v in lo],
            'max': [round(v, 2) for v in hi],
            'triangles': sv.tris(ob),
            'scale': round(scale[name], 3),
        }
    info['albedo'] = round(sv.mean_albedo([bands['intact']]), 4)
    with open(out_stem + '.json', 'w', encoding='utf-8') as f:
        json.dump(info, f, indent=1)
    print('bridge:', json.dumps(info, indent=1))

    if a.preview_dir:
        pdir = os.path.abspath(a.preview_dir)
        os.makedirs(pdir, exist_ok=True)
        for ob in obs:
            for o in obs:
                o.hide_render = o is not ob
            sv.render_views([ob], os.path.join(pdir, f'bridge_{ob.name}'), views=('side', 'q'))
        for o in obs:
            o.hide_render = False


if __name__ == '__main__':
    run()
