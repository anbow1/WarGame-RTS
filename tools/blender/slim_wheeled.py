"""Slims three downloaded wheeled-vehicle models into the RTS game's hull (and optional turret) GLBs, KEEPING their paint.

    blender -b --python tools/blender/slim_wheeled.py -- tornado --src <smerch glb>  --out public/models/rts/mlrs_tornado --preview-dir tools/blender/out
    blender -b --python tools/blender/slim_wheeled.py -- kamaz   --src <kamaz glb>   --out public/models/rts/truck_kamaz  --preview-dir tools/blender/out
    blender -b --python tools/blender/slim_wheeled.py -- stryker --src <stryker glb> --out public/models/rts/apc_stryker  --preview-dir tools/blender/out

Recipes:
  tornado  BM-30 Smerch standing in for 9K515 Tornado-S, 12.1 m overall. Evaluates at frame 0 (stowed travel position),
           strips the deploy animation, puts the 12-tube launch pack + rear mount into `turret` (pivot at rear mount)
           and the MAZ-543M 8x8 truck into `hull`. Budget 25000.
  kamaz    KamAZ-5350 with canvas cargo body, 8.0 m overall. Hull only, no decimation needed (~11.7k tris).
  stryker  M1126 Stryker with slat armour, 6.95 m overall. Hull only, material base colours preserved (no textures),
           decimated to <= 20000 tris while keeping slat armour bars and 8 wheels intact.
All: metres, +Y up, nose (cab) toward -Z, on y = 0, centred on X/Z; writes <out>.glb (no Draco, JPEG textures downscaled
to --tex) and <out>.json sidecar.
Debug: --turn 90 turns turret about its pivot before rendering (turret-centre check, no export);
       --debug renders flat hull/turret colours only (no export).
"""
import argparse
import json
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slim_vehicle as sv  # noqa: E402


def args_of():
    ap = argparse.ArgumentParser()
    ap.add_argument('recipe', choices=['tornado', 'kamaz', 'stryker'])
    ap.add_argument('--src', required=True)
    ap.add_argument('--out', required=True, help='path without extension')
    ap.add_argument('--preview-dir', default=None)
    ap.add_argument('--tex', type=int, default=1536)
    ap.add_argument('--turn', type=float, default=0.0, help='debug: turret yaw in degrees, render only')
    ap.add_argument('--debug', action='store_true', help='debug: flat part colours, no export')
    ap.add_argument('--tag', default='')
    return ap.parse_args(sys.argv[sys.argv.index('--') + 1:])


def load_static(path):
    """Import GLB evaluated at frame 0 (stowed rest pose), strip all animations/actions, and bake world transforms."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    bpy.context.scene.frame_set(0)
    bpy.context.view_layer.update()
    obs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    for o in obs:
        m = o.matrix_world.copy()
        if o.animation_data:
            o.animation_data_clear()
        o.parent = None
        o.data.transform(m)
        o.matrix_world = Matrix.Identity(4)
    for o in list(bpy.context.scene.objects):
        if o.animation_data:
            o.animation_data_clear()
        if o.type != 'MESH':
            bpy.data.objects.remove(o)
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)
    return obs


def ref_from_verts(pts):
    """Unlinked helper mesh carrying selected pivot-reference vertices [(x, y, z), ...] through to_game."""
    me = bpy.data.meshes.new('_piv_ref')
    me.from_pydata([tuple(p) for p in pts], [], [])
    return bpy.data.objects.new('_piv_ref', me)


def turn_about(obs, p, yaw):
    mat = Matrix.Translation(p) @ Matrix.Rotation(math.radians(yaw), 4, 'Y') @ Matrix.Translation(-p)
    for o in obs:
        o.data.transform(mat)


# ----------------------------------------------------------------------------- recipes

TORNADO_TURRET_NAMES = {'Object_31', 'Object_32', 'Object_35', 'Object_36', 'Object_39'}


def tornado(obs):
    """Model frame: Z up, length along Y, cab at +Y (~7.58 units -> 12.1 m).
    group3_23 children (Object_31 12-tube pack, Object_32 cradle, Object_35/39 lift cylinder, Object_36 rear mount)
    form `turret`; chassis, cab, 8 wheels and retracted jacks form `hull`."""
    by_name = {o.name: o for o in obs}
    turret = [o for o in obs if o.name in TORNADO_TURRET_NAMES]
    hull = [o for o in obs if o.name not in TORNADO_TURRET_NAMES]
    mount = by_name['Object_36']
    mount_pts = [(v.co.x, v.co.y, v.co.z) for v in mount.data.vertices]
    return dict(hull=hull, turret=turret, forward=(0, 1, 0), up=(0, 0, 1), length=12.1,
                max_tris=25000, budgets={}, piv_refs=[ref_from_verts(mount_pts)])


def kamaz(obs):
    """Model frame: Z up, length along Y, cab at -Y (~9.88 units -> 8.0 m). Hull only, ~11.7k tris."""
    return dict(hull=list(obs), turret=[], forward=(0, -1, 0), up=(0, 0, 1), length=8.0,
                max_tris=None, budgets={}, piv_refs=[])


STRYKER_BUDGETS = {
    'Object_5': 5400,    # main hull shell (10026 -> 5400)
    'Object_6': 4000,    # hull fittings & suspension (7367 -> 4000)
    'Object_14': 300,    # M2 MG ammo tray/mount (544 -> 300)
    'Object_15': 250,    # M2 MG detail (436 -> 250)
    'Object_16': 950,    # M2 .50 cal MG receiver/barrel (3897 -> 950)
    'Object_17': 150,    # M2 MG small pin/sight (375 -> 150)
    'Object_21': 420,    # RWS base (674 -> 420)
    'Object_22': 850,    # RWS cradle (1657 -> 850)
    'Object_23': 450,    # RWS optics housing (864 -> 450)
    # Object_28 (4054, slat armour cage) and Object_12 (800, 8 wheels) kept intact
}


def stryker(obs):
    """Model frame: Z up, length along Y, nose at -Y (~3.40 units -> 6.95 m). Hull only, untextured base colours."""
    return dict(hull=list(obs), turret=[], forward=(0, -1, 0), up=(0, 0, 1), length=6.95,
                max_tris=20000, budgets=STRYKER_BUDGETS, piv_refs=[])


RECIPES = {'tornado': tornado, 'kamaz': kamaz, 'stryker': stryker}


# ----------------------------------------------------------------------------- pipeline

def run():
    a = args_of()
    obs = load_static(a.src)
    print(f'{len(obs)} objects, {sum(sv.tris(o) for o in obs)} triangles')
    r = RECIPES[a.recipe](obs)
    hull, turret = r['hull'], r['turret']
    allobs = hull + turret

    for o in allobs:
        sv.decimate(o, r['budgets'].get(o.name))

    refs = r['piv_refs']
    sv.to_game(r['forward'], r['up'], r['length'], allobs + refs, ref=allobs)

    hull_ob = sv.join(hull, 'hull')
    turret_ob = sv.join(turret, 'turret') if turret else None
    if not hull_ob:
        raise SystemExit('hull part list is empty')
    obs_out = [hull_ob] + ([turret_ob] if turret_ob is not None else [])

    if r['max_tris'] is not None:
        tot_tris = sum(sv.tris(o) for o in obs_out)
        if tot_tris > r['max_tris']:
            excess = (r['max_tris'] - 100) / tot_tris
            for o in obs_out:
                sv.decimate(o, max(500, int(sv.tris(o) * excess)))

    piv = None
    if turret_ob is not None:
        tlo, thi = sv.bounds([turret_ob])
        if refs:
            rlo, rhi = sv.bounds(refs)
            cx, cz = (rlo.x + rhi.x) / 2, (rlo.z + rhi.z) / 2
        else:
            cx, cz = (tlo.x + thi.x) / 2, (tlo.z + thi.z) / 2
        piv = Vector((float(cx), float(tlo.y), float(cz)))
    for ro in refs:
        rm = ro.data
        sv.remove(ro)
        bpy.data.meshes.remove(rm)

    lo, hi = sv.bounds(obs_out)
    size = hi - lo
    if piv is not None:
        print('size', tuple(round(v, 3) for v in size), 'turretPivot', tuple(round(v, 4) for v in piv))
    else:
        print('size', tuple(round(v, 3) for v in size), '(hull only)')

    sv.downscale_textures(a.tex)
    albedo = sv.mean_albedo(obs_out)
    boxes = {}
    for o in obs_out:
        blo, bhi = sv.bounds([o])
        boxes[o.name] = {'min': [round(v, 3) for v in blo], 'max': [round(v, 3) for v in bhi]}

    if a.preview_dir:
        pdir = os.path.abspath(a.preview_dir)
        os.makedirs(pdir, exist_ok=True)
        name = os.path.basename(a.out)
        if a.turn and turret_ob is not None:
            turn_about([turret_ob], piv, a.turn)
            sv.render_views(obs_out, os.path.join(pdir, '_' + name + a.tag + '_turn'), views=('top', 'q'))
            turn_about([turret_ob], piv, -a.turn)
        elif a.debug:
            sv.render_views(obs_out, os.path.join(pdir, '_' + name + a.tag + '_solid'), solid=True, views=('side', 'top'))
        else:
            sv.render_views(obs_out, os.path.join(pdir, name + '_preview'))
    if a.turn or a.debug:
        return

    if turret_ob is not None:
        turret_ob.data.transform(Matrix.Translation(-piv))
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    sv.export(a.out + '.glb', obs_out)

    info = {
        'source': os.path.basename(a.src),
        'size': [round(v, 3) for v in size],
    }
    if piv is not None:
        info['turretPivot'] = [round(v, 4) for v in piv]
    info['boxes'] = boxes
    info['triangles'] = sum(sv.tris(o) for o in obs_out)
    info['albedo'] = round(albedo, 4)

    with open(a.out + '.json', 'w', encoding='utf-8') as f:
        json.dump(info, f, indent=1)
    print(json.dumps(info, indent=1))


if __name__ == '__main__':
    run()
