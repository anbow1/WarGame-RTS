"""Builds public/models/rts/mortar_stryker.glb: the M1129 Stryker Mortar Carrier (kitbash of two downloads).

    blender -b --python tools/blender/prep_m1129.py -- --out public/models/rts/mortar_stryker --preview-dir <dir>

Hull   : M1126 Stryker (low-poly) by ScurvyWoof, CC BY 4.0, the same source and scale as apc_stryker.glb (6.95 m long).
         The remote weapon station, its M2 and the antenna whips are removed and the rear roof is cut open.
Mortar : M120 Mortar Tampella by ForkyForklift, CC BY 4.0. Only the tube, its sight and the base plate are kept
         (decimated hard); the base plate becomes the turntable in the rear compartment and the tube is raised
         to ~60 degrees, pointing over the rear like a real M1129.
Output : metres, +Y up, nose toward -Z, on y = 0, centred on X/Z (same convention as apc_stryker.glb, so
         models.json uses rotY 180 / scale 1). One mesh 'hull'. Writes <out>.glb and <out>.json.
         Author / licence / source go into asset.extras (glb_set_extras.py).
"""
import argparse
import json
import math
import os
import struct
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slim_vehicle as sv  # noqa: E402
import slim_wheeled as sw  # noqa: E402

DL = os.path.join(HERE, 'external', 'downloads')

# Stryker objects (import names). Model frame: Z up, length along Y, nose at -Y, 3.40 units = 6.95 m.
RWS_OBJECTS = {'Object_14', 'Object_15', 'Object_16', 'Object_17', 'Object_18', 'Object_19',   # M2 .50 cal
               'Object_21', 'Object_22', 'Object_23', 'Object_24', 'Object_25', 'Object_26'}   # RWS mount
KEEP_WHOLE = {'Object_12', 'Object_28', 'Object_29'}  # wheels, slat armour, bumper plate: never cut
BUDGETS = {'Object_5': 5400, 'Object_6': 4000}
HOLE = dict(x=0.37, y0=0.27, y1=1.22, z=0.85)          # roof opening over the rear compartment (model units)

# Mortar parts (source frame: Z up, tube leans toward +Y)
M_TUBE = 'Sphere.000_M120_0'
M_PLATE = 'Sphere.005_M120_0'
M_SIGHT = ['Sphere.001_Periscope_0', 'Sphere.004_Periscope_0', 'Sphere.001_Transparency_0']
M_KEEP = [M_TUBE, M_PLATE] + M_SIGHT
M_BUDGETS = {M_TUBE: 1100, M_PLATE: 420, 'Sphere.001_Periscope_0': 300}
ELEV = 60.0           # tube elevation, degrees
M_SCALE = 1.3
MOUNT = (0.0, 0.62, 0.6)   # turntable centre in the Stryker model frame (z = floor of the compartment)

AUTHORS = {
    'title': 'M1129 Stryker Mortar Carrier (kitbash)',
    'author': 'ScurvyWoof (https://sketchfab.com/ScurvyWoof) - M1126 Stryker (low-poly); '
              'ForkyForklift (https://sketchfab.com/ForkyForklift) - M120 Mortar Tampella',
    'license': 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    'source': 'https://sketchfab.com/3d-models/66eef8e96a3f477eba57e656ce8ac7a0 ; '
              'https://sketchfab.com/3d-models/m120-mortar-tampella-c8c6d53f454c41d1bafc9b5e65c0f8e9',
}


def set_extras(path, extras):
    """Writes asset.extras into the GLB (same as glb_set_extras.py)."""
    b = open(path, 'rb').read()
    jl, _ = struct.unpack('<II', b[12:20])
    j = json.loads(b[20:20 + jl])
    rest = b[20 + jl:]
    j.setdefault('asset', {})['extras'] = extras
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    open(path, 'wb').write(b[:8] + struct.pack('<I', 12 + 8 + len(js) + len(rest)) + struct.pack('<II', len(js), 0x4E4F534A) + js + rest)


def args_of():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True, help='path without extension')
    ap.add_argument('--hull', default=os.path.join(DL, 'm1126_stryker_low-poly.glb'))
    ap.add_argument('--mortar', default=os.path.join(DL, 'm120_mortar_tampella.glb'))
    ap.add_argument('--preview-dir', default=None)
    ap.add_argument('--tex', type=int, default=512)
    return ap.parse_args(sys.argv[sys.argv.index('--') + 1:])


def cut_faces(ob, keep_face):
    """Deletes every face of `ob` for which keep_face(centre, verts) is False."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    kill = [f for f in bm.faces if not keep_face(f.calc_center_median(), [v.co for v in f.verts])]
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    return len(kill)


def in_hole(c):
    return abs(c.x) < HOLE['x'] and HOLE['y0'] < c.y < HOLE['y1'] and c.z > HOLE['z']


def import_mortar(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.context.scene.objects if o not in before]
    meshes = [o for o in new if o.type == 'MESH']
    for o in meshes:
        m = o.matrix_world.copy()
        o.parent = None
        o.data.transform(m)
        o.matrix_world = Matrix.Identity(4)
    for o in new:
        if o.type != 'MESH' or o.name not in M_KEEP:
            bpy.data.objects.remove(o)
    return {o.name: o for o in bpy.context.scene.objects if o.type == 'MESH' and o.name in M_KEEP}


def tube_axis(ob):
    """(bottom centre, unit axis toward the muzzle) of the tube mesh, from its lowest and highest vertices."""
    zs = [v.co.z for v in ob.data.vertices]
    lo, hi = min(zs), max(zs)
    bot = [v.co for v in ob.data.vertices if v.co.z < lo + 0.06]
    top = [v.co for v in ob.data.vertices if v.co.z > hi - 0.06]
    b = sum(bot, Vector()) / len(bot)
    t = sum(top, Vector()) / len(top)
    return b, (t - b).normalized()


def build_mortar(parts):
    for n, ob in parts.items():
        sv.decimate(ob, M_BUDGETS.get(n))
    tube = parts[M_TUBE]
    pivot, axis = tube_axis(tube)
    cur = math.degrees(math.asin(axis.z))
    print(f'mortar tube: pivot {tuple(round(v, 3) for v in pivot)}, elevation {cur:.1f} deg -> {ELEV}')
    # lower the tube and sight about the X axis through the tube foot (lean stays toward +Y)
    rot = Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(cur - ELEV), 4, 'X') @ Matrix.Translation(-pivot)
    for n, ob in parts.items():
        if n != M_PLATE:
            ob.data.transform(rot)
    # plate centre -> mount point; the tube foot sits in the plate's socket
    plate = parts[M_PLATE]
    xs = [v.co for v in plate.data.vertices]
    centre = Vector((sum(v.x for v in xs) / len(xs), sum(v.y for v in xs) / len(xs), min(v.z for v in xs)))
    foot = Vector((pivot.x, pivot.y, centre.z))
    place = Matrix.Translation(Vector(MOUNT) / 1.0) @ Matrix.Scale(M_SCALE / sw_scale[0], 4) @ Matrix.Translation(-foot)
    for ob in parts.values():
        ob.data.transform(place)


sw_scale = [1.0]


def run():
    a = args_of()
    obs = sw.load_static(a.hull)
    # same fit as apc_stryker.glb: length of the full slat-armoured hull = 6.95 m
    lo, hi = sv.bounds(obs)
    sw_scale[0] = 6.95 / (hi.y - lo.y)
    print(f'hull: {len(obs)} objects, {sum(sv.tris(o) for o in obs)} tris, game scale x{sw_scale[0]:.4f}')

    ref_me = bpy.data.meshes.new('_ref')
    ref_me.from_pydata([tuple(lo), tuple(hi)], [], [])
    ref = bpy.data.objects.new('_ref', ref_me)

    # 1. remove the RWS and its M2
    for o in list(obs):
        if o.name in RWS_OBJECTS:
            obs.remove(o)
            sv.remove(o)
    # 2. antenna whips (above the roof furniture) off Object_7
    for o in obs:
        if o.name == 'Object_7':
            n = cut_faces(o, lambda c, vs: max(v.z for v in vs) < 1.04)
            print('antennas: removed', n, 'faces')
    # 3. open the rear roof
    cut = 0
    for o in obs:
        if o.name in KEEP_WHOLE:
            continue
        cut += cut_faces(o, lambda c, vs: not in_hole(c))
    print('roof opening: removed', cut, 'faces')

    for o in obs:
        sv.decimate(o, BUDGETS.get(o.name))

    # 4. mortar
    parts = import_mortar(a.mortar)
    build_mortar(parts)
    mortar = list(parts.values())

    # 5. into the game frame (nose -Z, +Y up, 6.95 m, on y = 0), the reference box keeps the apc_stryker fit
    allobs = obs + mortar
    sv.to_game((0, -1, 0), (0, 0, 1), 6.95, allobs + [ref], ref=[ref])
    sv.remove(ref)
    bpy.data.meshes.remove(ref_me)
    hull_ob = sv.join(allobs, 'hull')
    sv.downscale_textures(a.tex)
    lo, hi = sv.bounds([hull_ob])
    size = hi - lo
    print('size', tuple(round(v, 3) for v in size), 'tris', sv.tris(hull_ob))
    albedo = sv.mean_albedo([hull_ob])

    if a.preview_dir:
        pdir = os.path.abspath(a.preview_dir)
        os.makedirs(pdir, exist_ok=True)
        sv.render_views([hull_ob], os.path.join(pdir, 'mortar_stryker_preview'), views=('side', 'q', 'top'))

    out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    sv.export(out + '.glb', [hull_ob])
    info = {
        'source': 'm1126_stryker_low-poly.glb + m120_mortar_tampella.glb',
        'size': [round(v, 3) for v in size],
        'boxes': {'hull': {'min': [round(v, 3) for v in lo], 'max': [round(v, 3) for v in hi]}},
        'triangles': sv.tris(hull_ob),
        'albedo': round(albedo, 4),
    }
    with open(out + '.json', 'w', encoding='utf-8') as f:
        json.dump(info, f, indent=1)
    set_extras(out + '.glb', AUTHORS)
    print(json.dumps(info, indent=1))


if __name__ == '__main__':
    run()
