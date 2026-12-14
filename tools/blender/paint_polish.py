"""Slim down, repaint in Polish Army 3-tone camouflage, bake, split, and export heavy Polish vehicles.

Usage:
    blender -b --python tools/blender/paint_polish.py -- --preset k2
    blender -b --python tools/blender/paint_polish.py -- --preset rosomak
    blender -b --python tools/blender/paint_polish.py -- --preset borsuk
    blender -b --python tools/blender/paint_polish.py -- --preset narew   (hull only, not part of 'all')
    blender -b --python tools/blender/paint_polish.py -- --preset krab    (not part of 'all')
    blender -b --python tools/blender/paint_polish.py -- --preset homar   (hull + pod, no gun; not part of 'all')
    blender -b --python tools/blender/paint_polish.py -- --preset all

Or custom arguments:
    blender -b --python tools/blender/paint_polish.py -- <input.glb> --out public/models/rts/mbt_k2 \\
        --length 10.8 --forward y --up z --triangles 40000 --preview tools/blender/out/mbt_k2_preview.png

Reuses helpers from C:/Users/bigbo/Documents/AI/FPS/paris/tools/vehicles/{prepare_vehicle,prepare_tank}.py
where available and reproduces prepare_tank.py's exact output contract:
  - Metres, +Y up, nose toward -Z, standing on y = 0
  - Three top-level mesh nodes: `hull` (origin at 0,0,0), `turret` (vertices around turretPivot),
    `gun` (vertices around turretPivot + gunPivot)
  - Single baked 2048x2048 JPEG base-colour texture (roughness 0.75, metalness 0.0), non-Draco GLB
    so Three.js GLTFLoader without DRACOLoader loads it directly
  - <out>.json sidecar with source, size, turretPivot, gunPivot, muzzle, boxes, triangles, albedo
  - 1280x720 two-panel (side + 3/4 view) Cycles preview render in tools/blender/out/<name>_preview.png
"""

import argparse
import json
import math
import os
import random
import sys
import tempfile

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
import numpy as np

PARIS_VEHICLES_DIR = r'C:\Users\bigbo\Documents\AI\FPS\paris\tools\vehicles'
if os.path.isdir(PARIS_VEHICLES_DIR) and PARIS_VEHICLES_DIR not in sys.path:
    sys.path.insert(0, PARIS_VEHICLES_DIR)

TOOLS_PAINT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'paint'))
if os.path.isdir(TOOLS_PAINT_DIR) and TOOLS_PAINT_DIR not in sys.path:
    sys.path.insert(0, TOOLS_PAINT_DIR)
import glbtool as _glbtool

try:
    import prepare_vehicle as pv
    import prepare_tank as pt
except ImportError:
    pv = None
    pt = None


AXES = {
    'x': Vector((1, 0, 0)), '-x': Vector((-1, 0, 0)),
    'y': Vector((0, 1, 0)), '-y': Vector((0, -1, 0)),
    'z': Vector((0, 0, 1)), '-z': Vector((0, 0, -1)),
}

PRESETS = {
    'k2': {
        'model': 'tools/blender/external/downloads/k-2_black_panther_tank.glb',
        'fallback_model': 'tools/blender/external/downloads/free_k-2_tank.glb',
        'out': 'public/models/rts/mbt_k2',
        'preview': 'tools/blender/out/mbt_k2_preview.png',
        'length': 10.8,   # 7.5 m hull, 10.8 m overall with 120 mm gun forward
        'forward': 'y',
        'up': 'z',
        'triangles': 40000,
        'seed': 101,
    },
    'borsuk': {
        'model': 'tools/blender/external/downloads/borsuk_armored_warfare.glb',
        'out': 'public/models/rts/ifv_borsuk',
        'preview': 'tools/blender/out/ifv_borsuk_preview.png',
        'length': 7.6,
        'forward': '-y',
        'up': 'z',
        'triangles': 40000,
        'seed': 202,
    },
    'rosomak': {
        'model': 'tools/blender/external/downloads/kto_rosomak.glb',
        'out': 'public/models/rts/apc_rosomak',
        'preview': 'tools/blender/out/apc_rosomak_preview.png',
        'length': 7.7,
        'forward': '-y',
        'up': 'z',
        'triangles': 30000,
        'seed': 303,
    },
    'narew': {
        # Sky Sabre SAM (MAN 8x8 truck with a CAMM launcher pack) as a stand-in for the Polish Narew launcher.
        # The deployed model is put into road-march position by prepare_narew_source(), with VLS canisters fitted
        # into the launcher frame; no turret, hull only.
        'model': 'tools/blender/external/downloads/sky_sabre_sam.glb',
        'canister_model': 'tools/blender/external/downloads/vertical_launch_system_missile_canisters.glb',
        'out': 'public/models/rts/aa_narew',
        'preview': 'tools/blender/out/aa_narew_preview.png',
        'length': 10.0,
        'forward': '-y',
        'up': 'z',
        'triangles': 38500,
        'seed': 404,
    },
    'krab': {
        # AS90 Braveheart (Armored Warfare model, 1 unit = 1 m) as a stand-in for the Polish AHS Krab: same
        # turret and 155 mm L52 gun. Not part of 'all'.
        'model': 'tools/blender/external/downloads/as90_armored_warfare.glb',
        'out': 'public/models/rts/art_krab',
        'preview': 'tools/blender/out/art_krab_preview.png',
        'length': 10.07,  # real size: gun muzzle to turret rear, scale 1.0 (hull 7.3 m)
        'forward': '-y',
        'up': 'z',
        'triangles': 40000,
        'seed': 505,
    },
    'homar': {
        # M142 HIMARS (Homar-A mounts the HIMARS launcher on a Jelcz truck). Pod is put into travel position
        # by prepare_homar_source(); `turret` is the pod, there is no gun. Not part of 'all'.
        'model': 'tools/blender/external/downloads/m142_himars__free_model.glb',
        'out': 'public/models/rts/mlrs_homar',
        'preview': 'tools/blender/out/mlrs_homar_preview.png',
        'length': 7.0,
        'forward': 'y',
        'up': 'z',
        'triangles': 30000,
        'seed': 606,
    },
    'poprad': {
        # Panhard VBL 4x4 with a Mistral twin missile launcher on a roof mount as a stand-in for the Polish Poprad
        # SHORAD vehicle. `turret` is the roof launcher mount with missiles; there is no gun. Not part of 'all'.
        'model': 'tools/blender/external/downloads/panhard_vbl_mistral.glb',
        'out': 'public/models/rts/aa_poprad',
        'preview': 'tools/blender/out/aa_poprad_preview.png',
        'length': 5.5,
        'forward': 'x',
        'up': 'z',
        'triangles': 12000,
        'seed': 707,
    },
    'jelcz': {
        # Tatra 815 6x6 dump truck converted to a military cargo truck (dump body, ram and spare wheels removed;
        # cargo bed and bows from GAZ 3308, canvas tarp from M35 Supply (WARNO)) as a stand-in for the Jelcz.
        'model': 'tools/blender/external/downloads/tatra_815_dump_truck.glb',
        'tarp_model': 'tools/blender/external/downloads/m35_supply_warno.glb',
        'bows_model': 'tools/blender/external/downloads/gaz_3308.glb',
        'out': 'public/models/rts/truck_jelcz',
        'preview': 'tools/blender/out/truck_jelcz_preview.png',
        'length': 7.4,
        'forward': '-y',
        'up': 'z',
        'triangles': 25000,
        'seed': 808,
    },
    'rak': {
        # Polish M120K Rak self-propelled 120 mm mortar: KTO Rosomak 8x8 hull (Green variant, without its 30 mm
        # turret/gun) carrying the 120 mm mortar turret and barrel cut from the 2S31 Vena model. Not part of 'all'.
        'model': 'tools/blender/external/downloads/kto_rosomak.glb',
        'turret_model': 'tools/blender/external/downloads/2s31_vena_spm__russian_army_warno_mod.glb',
        'out': 'public/models/rts/mortar_rak',
        'preview': 'tools/blender/out/mortar_rak_preview.png',
        'length': 7.7,
        'forward': '-y',
        'up': 'z',
        'triangles': 32000,
        'seed': 909,
    },
}

# Surface role tags
ROLE_PAINT = 'PAINT'
ROLE_TRACK = 'TRACK'
ROLE_OPTICS = 'OPTICS'
ROLE_MUZZLE = 'MUZZLE'
ROLE_GRILLE = 'GRILLE'
ROLE_WHEEL_PAINT = 'WHEEL_PAINT'
ROLE_ROSOMAK_WHEEL = 'ROSOMAK_WHEEL'
ROLE_CANVAS = 'CANVAS'
ROLE_OLIVE = 'OLIVE'


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(hex_str, alpha=1.0):
    h = hex_str.lstrip('#')
    r, g, b = (int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), alpha)


# Polish Armed Forces palette (converted from sRGB to scene-linear RGB for Cycles nodes)
COL_OLIVE = hex_to_linear_rgba('#4B5320')
COL_BROWN = hex_to_linear_rgba('#4A3B2A')
COL_BLACK = hex_to_linear_rgba('#1E1E1A')
COL_DUST = hex_to_linear_rgba('#8A7B5A')
COL_WEAR = hex_to_linear_rgba('#6B7242')
COL_TRACK = hex_to_linear_rgba('#2B2B2B')
COL_OPTICS = hex_to_linear_rgba('#0E1722')
COL_OPTICS_HI = hex_to_linear_rgba('#1D3044')
COL_MUZZLE = hex_to_linear_rgba('#161614')
COL_GRILLE = hex_to_linear_rgba('#1F221A')


def use_gpu(cpu_only=False):
    if pv is not None:
        return pv.use_gpu(cpu_only)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    if cpu_only:
        return 'CPU'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for backend in ('OPTIX', 'CUDA', 'HIP', 'METAL', 'ONEAPI'):
        try:
            prefs.compute_device_type = backend
        except TypeError:
            continue
        prefs.get_devices()
        if any(d.type == backend for d in prefs.devices):
            for d in prefs.devices:
                d.use = d.type == backend
            scene.cycles.device = 'GPU'
            return backend
    return 'CPU'


def meshes():
    return [o for o in bpy.context.scene.objects if o.type == 'MESH']


def bounds(obs):
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    found = False
    for ob in obs:
        for v in ob.data.vertices:
            co = v.co
            if co.x < lo.x: lo.x = co.x
            if co.y < lo.y: lo.y = co.y
            if co.z < lo.z: lo.z = co.z
            if co.x > hi.x: hi.x = co.x
            if co.y > hi.y: hi.y = co.y
            if co.z > hi.z: hi.z = co.z
            found = True
    if not found:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    return lo, hi


def box(ob):
    lo, hi = bounds([ob])
    return lo, hi, (lo + hi) * 0.5, hi - lo


def tri_count(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def total_tris(obs):
    return sum(tri_count(o) for o in obs)


def join_objects(obs, name):
    obs = [o for o in obs if o is not None and len(o.data.polygons) > 0]
    if not obs:
        return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    if len(obs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    return ob


def split_loose_safe(ob):
    if pv is not None:
        src = ob.get('src', ob.name)
        parts = pv.split_loose(ob)
        for p in parts:
            p['src'] = src
        return parts
    src = ob.get('src', ob.name)
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.mesh.separate(type='LOOSE')
    parts = list(bpy.context.selected_objects)
    for p in parts:
        p['src'] = src
    return parts


def weld_and_planar(ob, weld_dist=0.02, angle_deg=15.0):
    """Weld close vertices across adjacent track links and dissolve coplanar subdivisions before QEM decimation."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld_dist)
    if angle_deg > 0:
        bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(angle_deg), verts=bm.verts, edges=bm.edges)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()


def decimate_symmetric(ob, target_tris):
    cur = tri_count(ob)
    if cur <= target_tris or cur == 0:
        return
    lo0, hi0 = bounds([ob])
    ratio = max(0.005, min(1.0, target_tris / cur))
    mod = ob.modifiers.new('decimate', 'DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.ratio = ratio
    mod.use_symmetry = True
    mod.symmetry_axis = 'X'
    mod.use_collapse_triangulate = True
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=mod.name)
    # If strict X-symmetry stalled because a source CAD mesh is slightly off-centre (e.g. K2 tracks shifted 4 cm),
    # finish reaching the exact budget with an unconstrained collapse pass.
    cur2 = tri_count(ob)
    if cur2 > target_tris * 1.08:
        mod2 = ob.modifiers.new('decimate_finish', 'DECIMATE')
        mod2.decimate_type = 'COLLAPSE'
        mod2.ratio = max(0.005, min(1.0, target_tris / cur2))
        mod2.use_symmetry = False
        mod2.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod2.name)
    for v in ob.data.vertices:
        v.co.x = min(hi0.x, max(lo0.x, v.co.x))
        v.co.y = min(hi0.y, max(lo0.y, v.co.y))
        v.co.z = min(hi0.z, max(lo0.z, v.co.z))
    ob.data.validate(clean_customdata=False)


def flatten_and_clean(preset_key=None):
    """Evaluate modifiers (including armatures), bake world transforms into vertices,
    strip bone custom shapes and duplicate pack variants."""
    bone_shapes = set()
    for ob in bpy.data.objects:
        if ob.type == 'ARMATURE' and ob.pose:
            for pb in ob.pose.bones:
                if pb.custom_shape:
                    bone_shapes.add(pb.custom_shape.name)

    # Record armature bone heads in world space before removing armatures (used by Rosomak)
    bone_heads = {}
    for ob in bpy.data.objects:
        if ob.type == 'ARMATURE':
            for b in ob.data.bones:
                bone_heads[(ob.name, b.name)] = ob.matrix_world @ b.head_local

    for ob in list(bpy.data.objects):
        if ob.type == 'MESH':
            if ob.name in bone_shapes:
                bpy.data.objects.remove(ob)
                continue
            mats = [m.name for m in ob.data.materials if m]
            if preset_key in ('rosomak', 'rak'):
                # kto_rosomak.glb has two identical vehicles side-by-side (Camo and Green).
                # Keep the single uniform Green variant so old camo blotches don't fight the new scheme.
                if not mats or any('Camo' in m for m in mats):
                    bpy.data.objects.remove(ob)
                    continue

    dg = bpy.context.evaluated_depsgraph_get()
    flat_obs = []
    for ob in list(meshes()):
        ev = ob.evaluated_get(dg)
        me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
        me.transform(ob.matrix_world)
        flat = bpy.data.objects.new(ob.name + '_flat', me)
        # Preserve vertex groups on the flattened object
        for vg in ob.vertex_groups:
            flat.vertex_groups.new(name=vg.name)
        bpy.context.scene.collection.objects.link(flat)
        flat['src'] = ob.name
        chain, up = [], ob
        while up is not None:
            chain.append(up.name)
            up = up.parent
        flat['path'] = '/'.join(reversed(chain))
        flat_obs.append(flat)

    for ob in list(bpy.context.scene.objects):
        if ob not in flat_obs:
            bpy.data.objects.remove(ob)
    for ob in flat_obs:
        ob.name = ob['src']
    return bone_heads


def orient_and_scale_with_transform(forward, up, length):
    """Turn model's forward -> game -Z, up -> +Y, scale to length, put ground on y=0, centre X/Z.
    Returns the combined 4x4 matrix so rig bone points can be transformed identically."""
    f, u = AXES[forward], AXES[up]
    r = f.cross(u)
    rot = Matrix((r, u, -f)).to_4x4()
    obs = meshes()
    for ob in obs:
        ob.data.transform(rot)
    lo, hi = bounds(obs)
    raw_len = max(1e-6, hi.z - lo.z)
    s = length / raw_len
    centre = Vector(((lo.x + hi.x) * 0.5, lo.y, (lo.z + hi.z) * 0.5))
    xform = Matrix.Scale(s, 4) @ Matrix.Translation(-centre)
    for ob in obs:
        ob.data.transform(xform)
    print(f'Oriented & scaled x{s:.4f} (raw length {raw_len:.3f} -> {length:.3f} m)')
    return xform @ rot


def remove_interior_hidden(obs, hull_shell_obs):
    """Remove objects strictly enclosed inside the hull armour bounding box that are never visible from outside."""
    if not hull_shell_obs:
        return obs
    hlo, hhi = bounds(hull_shell_obs)
    # Build BVH of exterior armour shells
    bm = bmesh.new()
    for ho in hull_shell_obs:
        bm.from_mesh(ho.data)
    tree = BVHTree.FromBMesh(bm)
    bm.free()

    dirs = [Vector((dx, dy, dz)).normalized()
            for dx in (-1, 0, 1) for dy in (-1, 0, 1) for dz in (-1, 0, 1)
            if (dx, dy, dz) != (0, 0, 0)]

    kept = []
    removed = 0
    removed_tris = 0
    for ob in obs:
        if ob in hull_shell_obs:
            kept.append(ob)
            continue
        plo, phi, pc, _ = box(ob)
        strictly_inside = (
            plo.x > hlo.x + 0.18 and phi.x < hhi.x - 0.18 and
            plo.y > hlo.y + 0.12 and phi.y < hhi.y - 0.12 and
            plo.z > hlo.z + 0.20 and phi.z < hhi.z - 0.20
        )
        if not strictly_inside:
            kept.append(ob)
            continue
        # Sample vertices to see if any ray escapes to open sky without hitting the hull shell
        verts = ob.data.vertices
        step = max(1, len(verts) // 24)
        visible = False
        for vi in range(0, len(verts), step):
            p = verts[vi].co
            for d in dirs:
                hit_loc, _, _, _ = tree.ray_cast(p + d * 0.02, d, 12.0)
                if hit_loc is None:
                    visible = True
                    break
            if visible:
                break
        if visible:
            kept.append(ob)
        else:
            removed += 1
            removed_tris += tri_count(ob)
            bpy.data.objects.remove(ob)
    if removed:
        print(f'Removed {removed} enclosed interior objects ({removed_tris} triangles)')
    else:
        print('Interior check: 0 fully enclosed hidden objects found')
    return kept


def split_mesh_by_vgroup(ob, target_group_names, new_name):
    """Split faces out of `ob` whose vertices are predominantly weighted to `target_group_names`."""
    vg_idx = {vg.index for vg in ob.vertex_groups if vg.name in target_group_names}
    if not vg_idx:
        return None
    me = ob.data
    vert_in_target = [False] * len(me.vertices)
    for v in me.vertices:
        best_g, best_w = -1, 0.0
        for g in v.groups:
            if g.weight > best_w:
                best_g, best_w = g.group, g.weight
        if best_g in vg_idx:
            vert_in_target[v.index] = True

    bm_all = bmesh.new()
    bm_all.from_mesh(me)
    bm_all.faces.ensure_lookup_table()
    faces_to_split = [f for f in bm_all.faces if sum(vert_in_target[v.index] for v in f.verts) * 2 >= len(f.verts)]
    if not faces_to_split:
        bm_all.free()
        return None

    # Duplicate mesh for extracted part and delete inverse on each
    me_part = me.copy()
    ob_part = bpy.data.objects.new(new_name, me_part)
    bpy.context.scene.collection.objects.link(ob_part)
    ob_part['src'] = new_name

    keep_indices = {f.index for f in faces_to_split}
    bm_all.faces.ensure_lookup_table()
    bmesh.ops.delete(bm_all, geom=[f for f in bm_all.faces if f.index in keep_indices], context='FACES')
    bm_all.to_mesh(me)
    bm_all.free()

    bm_part = bmesh.new()
    bm_part.from_mesh(me_part)
    bm_part.faces.ensure_lookup_table()
    bmesh.ops.delete(bm_part, geom=[f for f in bm_part.faces if f.index not in keep_indices], context='FACES')
    bm_part.to_mesh(me_part)
    bm_part.free()
    return ob_part


def classify_and_decimate_k2(budget):
    """Classify K2's 113 objects into hull/turret/gun, surface roles, and decimate with silhouette protection."""
    obs = meshes()
    hull_shells = [o for o in obs if o.get('src') in ('Object_66', 'Object_192')]
    obs = remove_interior_hidden(obs, hull_shells)

    track_obs, wheel_obs, hull_body_obs, turret_obs, gun_obs = [], [], [], [], []
    for o in obs:
        src = o.get('src', o.name)
        lo, hi, c, d = box(o)
        mats = [m.name for m in o.data.materials if m]
        mat0 = mats[0] if mats else ''

        # Surface role
        if src in ('Object_4', 'Object_5', 'Object_6', 'Object_8', 'Object_9', 'Object_10',
                   'Object_12', 'Object_13', 'Object_14', 'Object_16', 'Object_17', 'Object_18', 'Object_67'):
            o['role'] = ROLE_TRACK
        elif src == 'Object_90':
            o['role'] = ROLE_MUZZLE
        elif mat0 in ('material_3', 'material_4'):
            # Smoke grenade caps on turret cheeks vs optical glass/lenses
            if abs(c.x) > 1.30 and 1.95 <= c.y <= 2.35 and -0.75 <= c.z <= -0.20:
                o['role'] = ROLE_TRACK  # dark rubber smoke-launcher caps
            else:
                o['role'] = ROLE_OPTICS
        elif mat0 == 'material_5':
            o['role'] = ROLE_GRILLE
        elif (0.10 <= lo.y <= 0.65 and hi.y <= 1.46 and abs(c.x) > 1.05 and abs(d.y - d.z) < 0.25):
            o['role'] = ROLE_WHEEL_PAINT
        else:
            o['role'] = ROLE_PAINT

        # Animation part: gun vs turret vs hull
        if src in ('Object_89', 'Object_90'):
            gun_obs.append(o)
        elif o['role'] == ROLE_TRACK and src != 'Object_67':
            track_obs.append(o)
        elif o['role'] == ROLE_WHEEL_PAINT:
            wheel_obs.append(o)
        elif (lo.y >= 1.41
              and mat0 != 'material_5'
              and abs(c.x) < 1.84
              and not (hi.z < -1.60 and hi.y < 1.76)
              and src not in ('Object_69', 'Object_71')):
            turret_obs.append(o)
        else:
            hull_body_obs.append(o)

    if pv is not None:
        turned = pv.outward_normals(hull_body_obs + wheel_obs + turret_obs + gun_obs)
        if turned:
            print(f'Turned {turned} inward-facing pieces on K2')

    # Protect gun (100%), road wheels (~82%), turret & hull edges (~65%), compress 301k-tri tracks to fit budget
    gun_t = total_tris(gun_obs)
    wheel_budget = min(total_tris(wheel_obs), int(budget * 0.27))
    turret_budget = min(total_tris(turret_obs), int(budget * 0.28))
    hull_body_budget = min(total_tris(hull_body_obs), int(budget * 0.17))

    for group, grp_budget in ((wheel_obs, wheel_budget), (turret_obs, turret_budget), (hull_body_obs, hull_body_budget)):
        gt = total_tris(group)
        if gt > grp_budget:
            for o in group:
                decimate_symmetric(o, max(8, int(grp_budget * tri_count(o) / gt)))

    remaining = max(3000, budget - 500 - (gun_t + total_tris(wheel_obs) + total_tris(turret_obs) + total_tris(hull_body_obs)))
    # Join all 4 track assemblies into one X-symmetric mesh, weld adjacent links into continuous belts, then decimate
    tracks_joined = join_objects(track_obs, 'K2_Tracks')
    if tracks_joined is not None:
        tracks_joined['role'] = ROLE_TRACK
        tracks_joined['is_belt'] = True
        weld_and_planar(tracks_joined, weld_dist=0.022, angle_deg=15.0)
        decimate_symmetric(tracks_joined, remaining)
        track_obs = [tracks_joined]

    # Pivots
    ring = next((o for o in turret_obs if o.get('src') == 'Object_92'), None)
    if ring is not None:
        rlo, rhi, rc, _ = box(ring)
        turret_pivot = Vector((0.0, rlo.y, rc.z))
    else:
        tlo, thi = bounds(turret_obs)
        turret_pivot = Vector((0.0, tlo.y, (tlo.z + thi.z) * 0.5))

    barrel = next(o for o in gun_obs if o.get('src') == 'Object_89')
    blo, bhi, bc, _ = box(barrel)
    gun_pivot_hull = Vector((bc.x, bc.y, bhi.z))

    hull_obs = hull_body_obs + wheel_obs + track_obs
    return hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull


def classify_and_decimate_borsuk(budget):
    """Classify Borsuk's objects into hull/turret/gun, surface roles, and decimate with silhouette protection."""
    # Object_28 contains both turret sights and hull lights/periscopes: split it into loose parts
    for o in list(meshes()):
        if o.get('src') == 'Object_28':
            split_loose_safe(o)

    obs = meshes()
    hull_shells = [o for o in obs if o.get('src') in ('Object_10', 'Object_18')]
    obs = remove_interior_hidden(obs, hull_shells)

    track_obs, wheel_obs, hull_body_obs, turret_obs, gun_obs = [], [], [], [], []
    for o in obs:
        src = o.get('src', o.name)
        lo, hi, c, _ = box(o)

        if src in ('Object_5', 'Object_6', 'Object_14', 'Object_15'):
            o['role'] = ROLE_TRACK
            track_obs.append(o)
        elif src in ('Object_16', 'Object_17', 'Object_23', 'Object_24', 'Object_25', 'Object_26', 'Object_27'):
            o['role'] = ROLE_WHEEL_PAINT
            wheel_obs.append(o)
        elif src == 'Object_7':
            o['role'] = ROLE_PAINT
            gun_obs.append(o)
        elif src in ('Object_3', 'Object_11', 'Object_20', 'Object_28'):
            o['role'] = ROLE_OPTICS
            if lo.y > 2.22:
                turret_obs.append(o)
            else:
                hull_body_obs.append(o)
        elif src == 'Object_19':
            o['role'] = ROLE_TRACK  # dark flexible whip antenna
            turret_obs.append(o)
        elif src in ('Object_2', 'Object_12'):
            o['role'] = ROLE_GRILLE
            if lo.y > 2.30:
                turret_obs.append(o)
            else:
                hull_body_obs.append(o)
        elif src in ('Object_8', 'Object_9', 'Object_18', 'Object_21', 'Object_22'):
            o['role'] = ROLE_PAINT
            turret_obs.append(o)
        else:
            o['role'] = ROLE_PAINT
            hull_body_obs.append(o)

    if pv is not None:
        turned = pv.outward_normals(hull_body_obs + turret_obs + gun_obs)
        if turned:
            print(f'Turned {turned} inward-facing pieces on Borsuk')

    # Protect gun barrel (100%), turret edges (~35%), circular road wheels (~22%), hull (~18%), tracks (~7%)
    gun_t = total_tris(gun_obs)
    turret_budget = int(budget * 0.29)
    wheel_budget = int(budget * 0.28)
    hull_body_budget = int(budget * 0.24)

    for group, grp_budget in ((turret_obs, turret_budget), (wheel_obs, wheel_budget), (hull_body_obs, hull_body_budget)):
        gt = total_tris(group)
        if gt > grp_budget:
            for o in group:
                decimate_symmetric(o, max(12, int(grp_budget * tri_count(o) / gt)))

    remaining = max(2500, budget - 500 - (gun_t + total_tris(turret_obs) + total_tris(wheel_obs) + total_tris(hull_body_obs)))
    tracks_joined = join_objects(track_obs, 'Borsuk_Tracks')
    if tracks_joined is not None:
        tracks_joined['role'] = ROLE_TRACK
        tracks_joined['is_belt'] = True
        weld_and_planar(tracks_joined, weld_dist=0.008, angle_deg=12.0)
        decimate_symmetric(tracks_joined, remaining)
        track_obs = [tracks_joined]

    shell = next((o for o in turret_obs if o.get('src') == 'Object_18'), turret_obs[0])
    slo, shi, _, _ = box(shell)
    # ZSSW-30 turret sits on hull centreline X=0 (Spike launcher pod extends to +X)
    turret_pivot = Vector((0.0, slo.y, (slo.z + shi.z) * 0.5 - 0.15))

    barrel = gun_obs[0]
    blo, bhi, bc, _ = box(barrel)
    gun_pivot_hull = Vector((bc.x, bc.y, bhi.z))

    hull_obs = hull_body_obs + wheel_obs + track_obs
    return hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull


def classify_and_decimate_rosomak(budget, bone_heads, xform):
    """Split Rosomak Green's rigged meshes into hull/turret/gun, classify wheel tyres vs hubs, and decimate."""
    obs = meshes()
    hull_mesh = next(o for o in obs if o.data.materials and 'Hull' in o.data.materials[0].name)
    wheels_mesh = next(o for o in obs if o.data.materials and 'Wheels' in o.data.materials[0].name)
    turret_mesh = next(o for o in obs if o.data.materials and 'Turret' in o.data.materials[0].name)

    # Split Gun_014 out of Turret_Green using its artist rig weights
    gun_mesh = split_mesh_by_vgroup(turret_mesh, {'Gun_014'}, 'Rosomak_Gun')
    if gun_mesh is None:
        raise RuntimeError('Failed to split Gun_014 vertex group from Rosomak turret mesh')

    # Split Hull_012 suspension/axles out of Wheels_Green so axles get olive paint and wheels get tyre/hub shader
    susp_mesh = split_mesh_by_vgroup(wheels_mesh, {'Hull_012'}, 'Rosomak_Suspension')

    # Record each wheel's axle centre (Y, Z) into vertex color / UV-independent attributes or compute radial tyre mask!
    # Even simpler & cleaner: separate tyre faces vs hub faces on wheels_mesh right here by radial distance from each wheel's axle!
    vg_names = {vg.index: vg.name for vg in wheels_mesh.vertex_groups}
    wheel_vgs = {idx: name for idx, name in vg_names.items() if name.startswith('Wheel_')}
    wheel_pts = {}
    for v in wheels_mesh.data.vertices:
        best_g, best_w = -1, 0.0
        for g in v.groups:
            if g.weight > best_w and g.group in wheel_vgs:
                best_g, best_w = g.group, g.weight
        if best_g != -1:
            wheel_pts.setdefault(best_g, []).append(v.co.copy())
    wheel_centres = {}
    for g, pts in wheel_pts.items():
        ylo, yhi = min(p.y for p in pts), max(p.y for p in pts)
        zlo, zhi = min(p.z for p in pts), max(p.z for p in pts)
        wheel_centres[g] = ((ylo + yhi) * 0.5, (zlo + zhi) * 0.5, (yhi - ylo) * 0.5)

    # Split wheels_mesh into tyres (radial r > 0.56 * wheel_radius) vs painted wheel hubs!
    me_w = wheels_mesh.data
    vert_is_tyre = [True] * len(me_w.vertices)
    for v in me_w.vertices:
        best_g, best_w = -1, 0.0
        for g in v.groups:
            if g.weight > best_w and g.group in wheel_centres:
                best_g, best_w = g.group, g.weight
        if best_g in wheel_centres:
            cy, cz, rad = wheel_centres[best_g]
            r = math.hypot(v.co.y - cy, v.co.z - cz)
            # Armoured central hub/rim is inside 55% of outer tyre radius
            if r < 0.55 * rad:
                vert_is_tyre[v.index] = False

    bm_w = bmesh.new()
    bm_w.from_mesh(me_w)
    bm_w.faces.ensure_lookup_table()
    hub_face_idx = {f.index for f in bm_w.faces if sum(not vert_is_tyre[v.index] for v in f.verts) * 2 > len(f.verts)}
    hubs_mesh = None
    if hub_face_idx:
        me_hub = me_w.copy()
        hubs_mesh = bpy.data.objects.new('Rosomak_WheelHubs', me_hub)
        bpy.context.scene.collection.objects.link(hubs_mesh)
        bmesh.ops.delete(bm_w, geom=[f for f in bm_w.faces if f.index in hub_face_idx], context='FACES')
        bm_w.to_mesh(me_w)
        bm_h = bmesh.new()
        bm_h.from_mesh(me_hub)
        bm_h.faces.ensure_lookup_table()
        bmesh.ops.delete(bm_h, geom=[f for f in bm_h.faces if f.index not in hub_face_idx], context='FACES')
        bm_h.to_mesh(me_hub)
        bm_h.free()
    bm_w.free()

    hull_mesh['role'] = ROLE_PAINT
    turret_mesh['role'] = ROLE_PAINT
    gun_mesh['role'] = ROLE_PAINT
    wheels_mesh['role'] = ROLE_TRACK
    if susp_mesh:
        susp_mesh['role'] = ROLE_WHEEL_PAINT
    if hubs_mesh:
        hubs_mesh['role'] = ROLE_WHEEL_PAINT

    hull_parts = [o for o in (hull_mesh, susp_mesh, hubs_mesh, wheels_mesh) if o is not None]
    turret_obs = [turret_mesh]
    gun_obs = [gun_mesh]

    # Rosomak is 31,355 tris: protect 100% of gun, turret, and hull armour; lightly decimate wheels/suspension to <= 30k
    protected_tris = tri_count(hull_mesh) + tri_count(turret_mesh) + tri_count(gun_mesh)
    wheel_grp = [o for o in (wheels_mesh, hubs_mesh, susp_mesh) if o is not None]
    wt = total_tris(wheel_grp)
    wheel_budget = max(2000, budget - 500 - protected_tris)
    if wt > wheel_budget:
        for o in wheel_grp:
            decimate_symmetric(o, max(100, int(wheel_budget * tri_count(o) / wt)))

    tlo, thi, tc, _ = box(turret_mesh)
    glo, ghi, gc, _ = box(gun_mesh)

    # Use transformed rig bone heads when they lie inside the mesh bounds; otherwise fall back to mesh geometry
    turret_bone = next((pt for (arm, bname), pt in bone_heads.items() if bname == 'Turret_013'), None)
    gun_bone = next((pt for (arm, bname), pt in bone_heads.items() if bname == 'Gun_014'), None)
    tp = (xform @ turret_bone) if turret_bone is not None else None
    if tp is not None and tlo.z <= tp.z <= thi.z:
        turret_pivot = Vector((0.0, tlo.y, tp.z))
    else:
        bot_zs = [v.co.z for v in turret_mesh.data.vertices if v.co.y <= tlo.y + 0.08]
        ring_z = 0.5 * (min(bot_zs) + max(bot_zs)) if bot_zs else 0.5 * (tlo.z + thi.z)
        turret_pivot = Vector((0.0, tlo.y, ring_z))

    gp = (xform @ gun_bone) if gun_bone is not None else None
    if gp is not None and glo.y <= gp.y <= ghi.y and glo.z <= gp.z <= ghi.z:
        gun_pivot_hull = Vector((gc.x, gp.y, gp.z))
    else:
        # Center of the gun mantlet / breech (max z end of gun mesh)
        breech = [v.co for v in gun_mesh.data.vertices if v.co.z >= ghi.z - 0.5]
        by = 0.5 * (min(v.y for v in breech) + max(v.y for v in breech)) if breech else gc.y
        gun_pivot_hull = Vector((gc.x, by, 0.5 * (ghi.z - 0.3)))

    return hull_parts, turret_obs, gun_obs, turret_pivot, gun_pivot_hull


def _face_centres(ob):
    n = len(ob.data.polygons)
    arr = np.empty(n * 3, dtype=np.float32)
    if n:
        ob.data.polygons.foreach_get('center', arr)
    return arr.reshape(-1, 3)


def cut_faces(ob, mask, extract_name=None):
    """Remove the faces flagged in `mask` from `ob`. With `extract_name` the removed faces are kept as a new object."""
    mask = np.asarray(mask, dtype=bool)
    if not mask.any():
        return None
    me = ob.data
    part = None
    if extract_name is not None:
        me_part = me.copy()
        part = bpy.data.objects.new(extract_name, me_part)
        bpy.context.scene.collection.objects.link(part)
        part['src'] = ob.get('src', ob.name)
        bm_p = bmesh.new()
        bm_p.from_mesh(me_part)
        bm_p.faces.ensure_lookup_table()
        bmesh.ops.delete(bm_p, geom=[f for i, f in enumerate(bm_p.faces) if not mask[i]], context='FACES')
        bmesh.ops.delete(bm_p, geom=[v for v in bm_p.verts if not v.link_faces], context='VERTS')
        bm_p.to_mesh(me_part)
        bm_p.free()
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for i, f in enumerate(bm.faces) if mask[i]], context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(me)
    bm.free()
    return part


def _face_extent(ob, axis):
    """Per-face (min, max) of the vertex coordinate along `axis` (0=x, 1=y, 2=z)."""
    me = ob.data
    nv, nl, npoly = len(me.vertices), len(me.loops), len(me.polygons)
    co = np.empty(nv * 3, dtype=np.float32)
    me.vertices.foreach_get('co', co)
    vi = np.empty(nl, dtype=np.int32)
    me.loops.foreach_get('vertex_index', vi)
    start = np.empty(npoly, dtype=np.int32)
    me.polygons.foreach_get('loop_start', start)
    val = co.reshape(-1, 3)[vi, axis]
    return np.minimum.reduceat(val, start), np.maximum.reduceat(val, start)


def _fit_mesh_to_bbox(ob, target_lo, target_hi, center_x=False):
    """Non-uniformly scale and translate mesh vertices of `ob` to match [target_lo, target_hi]."""
    lo, hi = bounds([ob])
    size = hi - lo
    tsize = Vector(target_hi) - Vector(target_lo)
    sx = tsize.x / max(1e-5, size.x)
    sy = tsize.y / max(1e-5, size.y)
    sz = tsize.z / max(1e-5, size.z)
    cx_src = (lo.x + hi.x) * 0.5 if center_x else lo.x
    cx_dst = (target_lo[0] + target_hi[0]) * 0.5 if center_x else target_lo[0]
    xf = (
        Matrix.Translation((cx_dst, target_lo[1], target_lo[2]))
        @ Matrix.Diagonal((sx, sy, sz, 1.0))
        @ Matrix.Translation((-cx_src, -lo.y, -lo.z))
    )
    ob.data.transform(xf)


def load_narew_vls_canisters(canister_model_path, target_lo, target_hi, target_tris=1500):
    """Import the 2x4 silo pack from `vertical_launch_system_missile_canisters.glb` (closed hatches, no missiles
    or external ship trusses), fit it inside the Sky Sabre launcher frame, and decimate to ~`target_tris`."""
    pre_obs = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=canister_model_path)
    imp = [o for o in bpy.data.objects if o not in pre_obs]
    # Keep the 8 silo canisters (Silos_0 + Silos.001_10), their top covers, and closed trapdoors E..H
    keep_names = {'Object_4', 'Object_5', 'Object_9', 'Object_27', 'Object_28', 'Object_32',
                  'Object_38', 'Object_41', 'Object_44', 'Object_47'}
    kept = []
    trap_copies = []
    for o in imp:
        if o.type == 'MESH' and o.name in keep_names:
            mw = o.matrix_world.copy()
            o.parent = None
            o.data.transform(mw)
            o.matrix_world = Matrix.Identity(4)
            kept.append(o)
            if o.name in {'Object_38', 'Object_41', 'Object_44', 'Object_47'}:
                # Silos_0 had open trapdoors A..D; duplicate closed trapdoors E..H onto Silos_0 (+4.938 in Y)
                dup = o.copy()
                dup.data = o.data.copy()
                dup.data.transform(Matrix.Translation((0.0, 4.938, 0.0)))
                bpy.context.scene.collection.objects.link(dup)
                trap_copies.append(dup)
        else:
            bpy.data.objects.remove(o, do_unlink=True)
    kept.extend(trap_copies)
    can = join_objects(kept, 'Narew_canisters')
    # Tip vertical silos (+Z) horizontally along +Y (rearwards along truck bed)
    can.data.transform(Matrix.Rotation(math.radians(-90), 4, 'X'))
    _fit_mesh_to_bbox(can, target_lo, target_hi, center_x=True)
    weld_and_planar(can, weld_dist=0.002, angle_deg=0.0)
    collapse_to_budget(can, target_tris, passes=8)
    can['src'] = 'Narew_canisters'
    can['role'] = ROLE_OLIVE
    print(f'Narew VLS canisters fitted: {tri_count(can)} tris (target {target_tris})')
    return can


def prepare_narew_source(canister_model_path=None):
    """Turn the deployed Sky Sabre launcher (source space: +Z up, nose toward -Y, metres) into a road-march vehicle.

    The downloaded model shows the launcher in firing position: two tall sensor masts, the 4.5 m canister pack
    erected at the rear, hydraulic ram and four outrigger legs out to 2 m either side. For an RTS unit we keep the
    truck and tip the canister pack down into its travel position (pointing forward over the load bed), and drop
    the masts, ram and outriggers, which would otherwise blow the silhouette up to 9 m tall and 4 m wide."""
    hinge_y, hinge_z = 5.80, 1.95   # pack hinge at the rear of the load bed
    pack_shift_y = 0.6              # slide the pack rearwards clear of the mid-chassis equipment
    tip_deg = 86.0                  # the pack beams are ~4 degrees off vertical towards the front
    dropped = {'mast': 0, 'ram': 0, 'outrigger': 0}
    pack_parts = []
    for ob in list(meshes()):
        if len(ob.data.polygons) == 0:
            continue
        olo, _ = bounds([ob])
        c = _face_centres(ob)
        x, y, z = c[:, 0], c[:, 1], c[:, 2]
        _, xmax = _face_extent(ob, 0)
        xmin, _ = _face_extent(ob, 0)
        _, zmax = _face_extent(ob, 2)
        outrigger = (np.maximum(np.abs(xmin), np.abs(xmax)) > 1.5)
        if ob.name in ('Object_55', 'Object_58', 'Object_59', 'Object_63'):
            # outrigger beam boxes / rear jack caps that stick out past the truck body or above the bed deck
            outrigger = outrigger | (np.maximum(np.abs(xmin), np.abs(xmax)) > 1.3) | ((y > 5.0) & (z > 1.97))
        is_pack_ob = olo.y > 5.0
        pack = ((y > 5.67) & (z > 1.9) & ~outrigger) if is_pack_ob else np.zeros(len(c), dtype=bool)
        ram_lugs = ((y <= 5.67) & (z > 1.9) & ~outrigger) if is_pack_ob else np.zeros(len(c), dtype=bool)
        # The lifting ram (and its clevis/pedestal brackets on the pack front face) only exists while erected
        ram = ((~pack) & (~outrigger) & (y > 1.15) & (y < 5.65) & (z > 2.25) & (zmax > 3.0)
               & (z > 2.25 + (y - 1.15) * 0.3)) | ram_lugs
        mast = (~pack) & (~outrigger) & (~ram) & (
            (zmax > 4.45) | ((np.abs(x) < 0.9) & (y > -1.75) & (y < -0.8) & (zmax > 3.75)))
        if ob.name == 'Object_17':
            ram = ram | (y > 1.2)   # lower stump of the lifting ram
        if ob.name == 'Object_60':
            # The hydraulic lifting ram (4,780 tris, whole object) is not needed in travel position
            ram = np.ones(len(ob.data.polygons), dtype=bool)
            pack = pack & False
            outrigger = outrigger & False
            mast = mast & False
        for key, m in (('outrigger', outrigger), ('mast', mast), ('ram', ram)):
            dropped[key] += int(m.sum())
        part = cut_faces(ob, pack, extract_name=ob.name + '_pack')
        if part is not None:
            pack_parts.append(part)
        # Platform railing and posts above the roof line
        rails = (~pack) & (z > 3.78) & (y > -2.0)
        dropped['mast'] += int((rails & ~(outrigger | mast | ram)).sum())
        # the pack faces are already gone, so drop them from the mask too (face order is preserved)
        cut_faces(ob, (outrigger | mast | ram | rails)[~pack])
    # Drop objects that are now empty
    for ob in list(meshes()):
        if len(ob.data.polygons) == 0:
            bpy.data.objects.remove(ob)
    pack_parts = [p for p in pack_parts if p.name in bpy.data.objects and len(p.data.polygons) > 0]
    # Tip the pack forward about the rear hinge until it lies along the load bed, and shift rearwards clear of equipment
    rot = Matrix.Translation((0, pack_shift_y, 0)) @ Matrix.Translation((0, hinge_y, hinge_z)) \
        @ Matrix.Rotation(math.radians(tip_deg), 4, 'X') @ Matrix.Translation((0, -hinge_y, -hinge_z))
    for p in pack_parts:
        p.data.transform(rot)
        p['role'] = ROLE_PAINT
    # The downloaded pack is an empty frame: fill it with the 2x4 VLS canister pack lying along the truck before settling
    big = [p for p in pack_parts if len(p.data.polygons) > 5000] or pack_parts
    blo, bhi = bounds(big)
    zc, len_can = (blo.z + bhi.z) * 0.5, 3.6
    y0_can = blo.y + 0.3
    can_lo = (-0.985, y0_can, zc - 0.43)
    can_hi = (0.985, y0_can + len_can, zc + 0.43)
    can = load_narew_vls_canisters(canister_model_path, can_lo, can_hi, target_tris=1500)
    pack_parts.append(can)
    # Measure the real load-bed deck top from non-pack chassis meshes under the pack sole footprint
    # (ignoring front cab/equipment y < 2.55, parts > 2.5 m, and tiny loose bolts < 0.31 m dropped later)
    pco = np.vstack([np.array([v.co[:] for v in p.data.vertices], dtype=np.float32)
                     for p in pack_parts if len(p.data.vertices)])
    plo_z = float(pco[:, 2].min())
    sole = pco[(pco[:, 1] < 6.0) & (pco[:, 2] <= plo_z + 0.05)]
    fx0, fx1 = float(sole[:, 0].min()), float(sole[:, 0].max())
    fy0, fy1 = max(2.55, float(sole[:, 1].min())), float(sole[:, 1].max())
    pack_set = set(pack_parts)
    deck_zs = []
    for ob in meshes():
        if ob in pack_set or len(ob.data.polygons) == 0:
            continue
        fcomp, _, clo, chi = face_components(ob)
        keep_comp = (chi - clo).max(axis=1) >= 0.31
        if not keep_comp.any():
            continue
        me = ob.data
        vi = np.empty(len(me.loops), dtype=np.int32)
        me.loops.foreach_get('vertex_index', vi)
        start = np.empty(len(me.polygons), dtype=np.int32)
        me.polygons.foreach_get('loop_start', start)
        tot = np.empty(len(me.polygons), dtype=np.int32)
        me.polygons.foreach_get('loop_total', tot)
        v_keep = np.zeros(len(me.vertices), dtype=bool)
        for s, n, kc in zip(start, tot, keep_comp[fcomp]):
            if kc:
                v_keep[vi[s:s + n]] = True
        co = np.empty(len(me.vertices) * 3, dtype=np.float32)
        me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)[v_keep]
        m = (co[:, 0] >= fx0) & (co[:, 0] <= fx1) & (co[:, 1] >= fy0) & (co[:, 1] <= fy1) & (co[:, 2] <= 2.5)
        if m.any():
            deck_zs.append(float(co[m, 2].max()))
    deck_z = max(deck_zs)
    lift = (deck_z - 0.015) - plo_z
    for p in pack_parts:
        p.data.transform(Matrix.Translation((0, 0, lift)))
    settled_lo, _ = bounds(pack_parts)
    gap = settled_lo.z - deck_z
    print(f'Narew source prep: dropped faces {dropped}, tipped {len(pack_parts)} pack pieces '
          f'({total_tris(pack_parts)} tris), measured deck_z={deck_z:.4f} m, pack_min_z={settled_lo.z:.4f} m, '
          f'final gap={gap:+.4f} m (lift {lift:+.3f} m)')
    # Surface roles in source space: tyres (dark rubber) are split out of the chassis meshes, glass is dark
    zw, rw = 0.59, 0.62
    n_tyre = 0
    for ob in list(meshes()):
        if ob.get('role') or ob.name.endswith('_pack'):
            continue
        src = ob.get('src', ob.name)
        if src in ('Object_9', 'Object_6', 'Object_11'):
            ob['role'] = ROLE_OPTICS
            continue
        c = _face_centres(ob)
        m = np.zeros(len(c), dtype=bool)
        for yw in (-3.10, -1.30, 2.67, 4.07):
            m |= (np.abs(c[:, 0]) > 0.78) & (np.hypot(c[:, 1] - yw, c[:, 2] - zw) < rw)
        part = cut_faces(ob, m, extract_name=ob.name + '_tyre')
        if part is not None:
            part['role'] = ROLE_TRACK
            n_tyre += len(part.data.polygons)
    print(f'Narew roles: {n_tyre} tyre faces split off, VLS canisters fitted')
    return pack_parts

def drop_tiny_parts(ob, min_dim=0.12):
    """Delete bolts and clips from `ob`: connected pieces (vertices merged at 2 mm, so UV seams do not split a piece)
    whose bounding box is smaller than `min_dim` on every side. Works on face masks, no object splitting.
    Returns ([ob], pieces_removed, triangles_removed)."""
    me = ob.data
    nv = len(me.vertices)
    if nv == 0 or len(me.polygons) == 0:
        return [ob], 0, 0
    co = np.empty(nv * 3, dtype=np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    _, vid = np.unique(np.round(co / 0.002).astype(np.int64), axis=0, return_inverse=True)
    vid = vid.reshape(-1)
    ed = np.empty(len(me.edges) * 2, dtype=np.int32)
    me.edges.foreach_get('vertices', ed)
    ed = vid[ed.reshape(-1, 2)]
    a, b = ed[:, 0], ed[:, 1]
    nm = int(vid.max()) + 1
    lab = np.arange(nm)
    for _ in range(400):
        m = np.minimum(lab[a], lab[b])
        new = lab.copy()
        np.minimum.at(new, a, m)
        np.minimum.at(new, b, m)
        new = new[new]
        if np.array_equal(new, lab):
            break
        lab = new
    vlab = lab[vid]                         # component label of every source vertex
    lo = np.full((nv, 3), 1e9, dtype=np.float32)
    hi = np.full((nv, 3), -1e9, dtype=np.float32)
    np.minimum.at(lo, vlab, co)
    np.maximum.at(hi, vlab, co)
    tiny_comp = ((hi - lo).max(axis=1) < min_dim) & (hi[:, 0] > -1e8)
    nvl = len(me.loops)
    vi = np.empty(nvl, dtype=np.int32)
    me.loops.foreach_get('vertex_index', vi)
    start = np.empty(len(me.polygons), dtype=np.int32)
    me.polygons.foreach_get('loop_start', start)
    face_tiny = tiny_comp[vlab[vi[start]]]
    tris = sum(len(p.vertices) - 2 for p, t in zip(me.polygons, face_tiny) if t) if face_tiny.any() else 0
    ncomp = int(np.unique(vlab[vi[start]][face_tiny]).size) if face_tiny.any() else 0
    cut_faces(ob, face_tiny)
    return [ob], ncomp, tris


def classify_and_decimate_narew(budget):
    """Narew (Sky Sabre truck, hull only): drop bolts, group by surface role, decimate with the silhouette parts
    (wheels, canister pack) getting the biggest share."""
    groups = {'tyre': [], 'glass': [], 'pack': [], 'canisters': [], 'body': []}
    total_drop, total_drop_tris = 0, 0
    for ob in list(meshes()):
        role = ob.get('role', ROLE_PAINT)
        if ob.name == 'Narew_canisters':
            key = 'canisters'
        elif ob.name.endswith('_pack'):
            key = 'pack'
        elif role == ROLE_TRACK:
            key = 'tyre'
        elif role == ROLE_OPTICS:
            key = 'glass'
        else:
            key = 'body'
        if key in ('body', 'tyre', 'pack') and tri_count(ob) > 40:
            kept, nd, nt = drop_tiny_parts(ob, min_dim={'tyre': 0.09, 'body': 0.26, 'pack': 0.10}[key])
            total_drop += nd
            total_drop_tris += nt
            groups[key] += kept
        else:
            ob['role'] = ROLE_OLIVE if key == 'canisters' else (
                ROLE_TRACK if key == 'tyre' else (ROLE_OPTICS if key == 'glass' else ROLE_PAINT))
            groups[key].append(ob)
    print(f'Narew cleanup: removed {total_drop} bolts/clips ({total_drop_tris} tris)')

    can_tris = total_tris(groups['canisters'])
    shares = {'tyre': 0.21, 'glass': 0.02, 'pack': 0.31, 'body': 0.46}
    avail = max(4000, budget - 300 - can_tris)
    out = list(groups['canisters'])
    for key in ('tyre', 'glass', 'pack', 'body'):
        grp = groups[key]
        j = join_objects(grp, f'Narew_{key}')
        if j is None:
            continue
        j['role'] = ROLE_TRACK if key == 'tyre' else (ROLE_OPTICS if key == 'glass' else ROLE_PAINT)
        before = tri_count(j)
        weld_and_planar(j, weld_dist=0.01, angle_deg=4.0 if key != 'tyre' else 0.0)
        target = int(avail * shares[key])
        for _ in range(6):   # collapse passes: a mesh of many loose pieces rarely reaches the ratio in one go
            if tri_count(j) <= target * 1.02:
                break
            mod = j.modifiers.new('decimate', 'DECIMATE')
            mod.decimate_type = 'COLLAPSE'
            mod.ratio = max(0.01, min(1.0, target / tri_count(j)))
            mod.use_collapse_triangulate = True
            bpy.ops.object.select_all(action='DESELECT')
            j.select_set(True)
            bpy.context.view_layer.objects.active = j
            bpy.ops.object.modifier_apply(modifier=mod.name)
        print(f'Narew {key}: {before} -> {tri_count(j)} tris (target {target})')
        out.append(j)
    if pv is not None:
        pv.outward_normals(out)
    return out, [], [], None, None


def collapse_to_budget(ob, target, passes=6):
    """Repeated QEM collapse passes: a mesh of many loose pieces rarely reaches the ratio in one go."""
    for _ in range(passes):
        if tri_count(ob) <= target * 1.02:
            break
        mod = ob.modifiers.new('decimate', 'DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = max(0.01, min(1.0, target / tri_count(ob)))
        mod.use_collapse_triangulate = True
        bpy.ops.object.select_all(action='DESELECT')
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.modifier_apply(modifier=mod.name)


def face_components(ob, quant=0.002):
    """Connected pieces of `ob` (vertices merged on a `quant` grid so UV seams do not split a piece).
    Returns (per-face component id, tris per component, bbox lo per component, bbox hi per component)."""
    me = ob.data
    nv = len(me.vertices)
    co = np.empty(nv * 3, dtype=np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    _, vid = np.unique(np.round(co / quant).astype(np.int64), axis=0, return_inverse=True)
    vid = vid.reshape(-1)
    ed = np.empty(len(me.edges) * 2, dtype=np.int32)
    me.edges.foreach_get('vertices', ed)
    ed = vid[ed.reshape(-1, 2)]
    a, b = ed[:, 0], ed[:, 1]
    lab = np.arange(int(vid.max()) + 1)
    for _ in range(600):
        m = np.minimum(lab[a], lab[b])
        new = lab.copy()
        np.minimum.at(new, a, m)
        np.minimum.at(new, b, m)
        new = new[new]
        if np.array_equal(new, lab):
            break
        lab = new
    vlab = lab[vid]
    nvl = len(me.loops)
    vi = np.empty(nvl, dtype=np.int32)
    me.loops.foreach_get('vertex_index', vi)
    start = np.empty(len(me.polygons), dtype=np.int32)
    me.polygons.foreach_get('loop_start', start)
    nloop = np.empty(len(me.polygons), dtype=np.int32)
    me.polygons.foreach_get('loop_total', nloop)
    fcomp_raw = vlab[vi[start]]
    uniq, fcomp = np.unique(fcomp_raw, return_inverse=True)
    fcomp = fcomp.reshape(-1)
    n = len(uniq)
    tris = np.zeros(n, dtype=np.int64)
    np.add.at(tris, fcomp, nloop - 2)
    lo = np.full((n, 3), 1e9, dtype=np.float32)
    hi = np.full((n, 3), -1e9, dtype=np.float32)
    comp_of_vertex = np.searchsorted(uniq, vlab)
    comp_of_vertex = np.clip(comp_of_vertex, 0, n - 1)
    ok = uniq[comp_of_vertex] == vlab
    np.minimum.at(lo, comp_of_vertex[ok], co[ok])
    np.maximum.at(hi, comp_of_vertex[ok], co[ok])
    return fcomp, tris, lo, hi


def remove_inward_faces(ob, thr=-0.6):
    """Delete faces of a track belt whose normal points toward the hull centreline (the invisible inner wall)."""
    me = ob.data
    n = len(me.polygons)
    c = np.empty(n * 3, dtype=np.float32)
    me.polygons.foreach_get('center', c)
    nr = np.empty(n * 3, dtype=np.float32)
    me.polygons.foreach_get('normal', nr)
    sgn = np.sign(c.reshape(-1, 3)[:, 0].mean()) or 1.0
    cut_faces(ob, nr.reshape(-1, 3)[:, 0] * sgn < thr)


def classify_and_decimate_krab(budget, xform):
    """AS90 (Armored Warfare, 19 meshes) -> Krab: hull, turret (Object_19 + trunnion axle), gun (barrel + cradle)."""
    # whip antennas (2.2 m above the roof), 2-tri bits, and the two inner track guides (hidden inside the belts)
    drop_src = ('Object_20', 'Object_12', 'Object_13', 'Object_5', 'Object_10', 'Object_6')
    for o in list(meshes()):
        if o.get('src') in drop_src:
            bpy.data.objects.remove(o)
    gun_src = ('Object_7', 'Object_4')
    gun_obs = [o for o in meshes() if o.get('src') in gun_src]
    rest = [o for o in meshes() if o.get('src') not in gun_src]
    hull_shells = [o for o in rest if o.get('src') in ('Object_8', 'Object_19')]
    rest = remove_interior_hidden(rest, hull_shells)

    track_src = ('Object_3', 'Object_9')
    wheel_src = ('Object_14', 'Object_15', 'Object_16', 'Object_17')
    turret_src = ('Object_19', 'Object_18')
    track_obs, wheel_obs, hull_body_obs, turret_obs = [], [], [], []
    for o in rest:
        src = o.get('src')
        if src in track_src:
            o['role'] = ROLE_TRACK
            track_obs.append(o)
        elif src in wheel_src:
            o['role'] = ROLE_WHEEL_PAINT
            wheel_obs.append(o)
        elif src in turret_src:
            o['role'] = ROLE_PAINT
            turret_obs.append(o)
        else:
            o['role'] = ROLE_PAINT
            hull_body_obs.append(o)
    for o in gun_obs:
        o['role'] = ROLE_PAINT

    # Bolts, hooks and clips first (turret and hull only; wheels stay round, the gun stays whole)
    dropped, dropped_tris = 0, 0
    for grp, dim in ((hull_body_obs, 0.14), (turret_obs, 0.10)):
        for o in grp:
            _, nd, nt = drop_tiny_parts(o, min_dim=dim)
            dropped += nd
            dropped_tris += nt
    print(f'Krab cleanup: removed {dropped} bolts/clips ({dropped_tris} tris)')
    for grp in (hull_body_obs, turret_obs):
        for o in [o for o in grp if len(o.data.polygons) == 0]:
            grp.remove(o)
            bpy.data.objects.remove(o)

    if pv is not None:
        turned = pv.outward_normals(hull_body_obs + wheel_obs + turret_obs + gun_obs)
        if turned:
            print(f'Turned {turned} inward-facing pieces on Krab')

    for o in gun_obs:   # barrel stays whole, the cradle box is simplified
        if o.get('src') == 'Object_4':
            decimate_symmetric(o, 600)
    gun_t = total_tris(gun_obs)
    shares = ((wheel_obs, 0.22), (turret_obs, 0.23), (hull_body_obs, 0.17))
    for group, share in shares:
        grp_budget = int(budget * share)
        gt = total_tris(group)
        if gt > grp_budget:
            for o in group:
                decimate_symmetric(o, max(8, int(grp_budget * tri_count(o) / gt)))
    remaining = max(2500, budget - 500 - (gun_t + total_tris(wheel_obs) + total_tris(turret_obs) + total_tris(hull_body_obs)))
    print(f'Krab tris after decimation: gun {gun_t}, wheels {total_tris(wheel_obs)}, turret {total_tris(turret_obs)}, '
          f'hull {total_tris(hull_body_obs)}, tracks budget {remaining}')
    # Belts: only the outer wall, the bottom run and the arcs are visible; drop the faces that look at the hull
    for o in track_obs:
        remove_inward_faces(o)
    tracks_joined = join_objects(track_obs, 'Krab_Tracks')
    if tracks_joined is not None:
        tracks_joined['role'] = ROLE_TRACK
        tracks_joined['is_belt'] = True
        weld_and_planar(tracks_joined, weld_dist=0.05, angle_deg=35.0)
        collapse_to_budget(tracks_joined, remaining)   # QEM stalls on the non-manifold link soup at ~10k triangles
        print(f'Krab tracks: {tri_count(tracks_joined)} tris (budget {remaining})')
        track_obs = [tracks_joined]

    tlo, thi = bounds(turret_obs)
    turret_pivot = Vector((0.0, tlo.y, (tlo.z + thi.z) * 0.5))
    # Trunnion axle (Object_18): 2.3 m wide pin at the front of the turret, source coordinates (0, -0.52, 2.29)
    gun_pivot_hull = xform @ Vector((0.0, -0.52, 2.29))
    gun_pivot_hull.x = 0.0
    print(f'Krab: {len(gun_obs)} gun pieces ({gun_t} tris), turret pivot {tuple(round(v, 3) for v in turret_pivot)}, '
          f'gun pivot {tuple(round(v, 3) for v in gun_pivot_hull)}')
    hull_obs = hull_body_obs + wheel_obs + track_obs
    return hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull


def prepare_homar_source():
    """M142 HIMARS (source space: +Y nose, +Z up, ~4.2 mm per unit) -> road-march pose.

    The downloaded model is in firing position: the pod is traversed ~36 degrees and elevated ~31 degrees, and a
    24k-triangle rocket flies out of it. We drop the rocket, split the pod (the part of the 'Material_147' mesh behind
    the cab) out of the body, undo the traverse about the turntable axis at the rear of the chassis, lower it about its
    rear end until it lies level, and settle it on the load bed, muzzle end toward the cab."""
    for o in list(meshes()):
        if o.get('src') == 'Object_5':
            bpy.data.objects.remove(o)
    body = next(o for o in meshes() if o.get('src') == 'Object_14')
    c = _face_centres(body)
    pod = cut_faces(body, c[:, 1] < 300.0, extract_name='Homar_pod')
    pod['role'] = ROLE_PAINT
    nv = len(pod.data.vertices)
    co = np.empty(nv * 3, dtype=np.float32)
    pod.data.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3).astype(np.float64)
    ctr = co.mean(0)
    _, _, vt = np.linalg.svd(co - ctr, full_matrices=False)
    a = vt[0] if vt[0][1] > 0 else -vt[0]
    phi = math.atan2(a[0], a[1])                       # traverse angle (rotate CCW about Z by phi to undo it)
    turntable = Vector((0.0, -794.0, 0.0))             # axis of the line through the pod centroid at x = 0
    m1 = Matrix.Translation(turntable) @ Matrix.Rotation(phi, 4, 'Z') @ Matrix.Translation(-turntable)
    pod.data.transform(m1)
    # Elevation from the slope of the pod's lower and upper envelope along the length (the PCA axis is pulled up by
    # the tall front frame and overestimates it by a few degrees)
    cz = np.empty(nv * 3, dtype=np.float32)
    pod.data.vertices.foreach_get('co', cz)
    cz = cz.reshape(-1, 3)
    edges = np.arange(cz[:, 1].min(), cz[:, 1].max(), 80.0)
    ys, zl, zh = [], [], []
    for y0 in edges[1:-1]:
        m = (cz[:, 1] >= y0) & (cz[:, 1] < y0 + 80.0)
        if m.sum() > 20:
            ys.append(y0 + 40.0)
            zl.append(cz[m, 2].min())
            zh.append(cz[m, 2].max())
    slope = (np.polyfit(ys, zl, 1)[0] + np.polyfit(ys, zh, 1)[0]) * 0.5
    elev = math.atan(slope)
    lo, hi = bounds([pod])
    hinge = Vector((0.0, lo.y, lo.z))
    m2 = Matrix.Translation(hinge) @ Matrix.Rotation(-elev, 4, 'X') @ Matrix.Translation(-hinge)
    pod.data.transform(m2)
    # Residual roll of the pod about its own long axis (third principal axis should be vertical)
    co2 = np.empty(nv * 3, dtype=np.float32)
    pod.data.vertices.foreach_get('co', co2)
    co2 = co2.reshape(-1, 3).astype(np.float64)
    _, _, vt2 = np.linalg.svd(co2 - co2.mean(0), full_matrices=False)
    v3 = vt2[2] if vt2[2][2] > 0 else -vt2[2]
    roll = math.atan2(v3[0], v3[2])
    if abs(math.degrees(roll)) > 1.0 and abs(math.degrees(roll)) < 20.0:
        lo, hi = bounds([pod])
        cc = Vector(((lo.x + hi.x) / 2, 0.0, (lo.z + hi.z) / 2))
        pod.data.transform(Matrix.Translation(cc) @ Matrix.Rotation(roll, 4, 'Y') @ Matrix.Translation(-cc))
    lo, hi = bounds([pod])
    print(f'Homar pod: traverse {math.degrees(phi):.1f} deg, elevation {math.degrees(elev):.1f} deg, '
          f'roll {math.degrees(roll):.1f} deg undone; size {tuple(round(v) for v in (hi - lo))}')
    # Settle on the load bed: rear end flush with the chassis rear, lowest point on the deck, centred on X
    bed_rear_y, deck_z = -800.0, -48.0
    pod.data.transform(Matrix.Translation((-(lo.x + hi.x) * 0.5, bed_rear_y - lo.y, deck_z - lo.z)))
    lo, hi = bounds([pod])
    print(f'Homar pod placed: y {lo.y:.0f}..{hi.y:.0f}, z {lo.z:.0f}..{hi.z:.0f}, x {lo.x:.0f}..{hi.x:.0f}')

    # Surface roles: dark tyres (the six 640-triangle discs of the 'Default' wheel mesh), painted hubs, dark glass
    n_tyre = 0
    for o in list(meshes()):
        src = o.get('src', o.name)
        if o.get('role'):
            continue
        if src in ('Object_8', 'Object_9', 'Object_10'):
            fcomp, tris, clo, chi = face_components(o)
            th = chi - clo
            tyre_c = (tris >= 600) & (tris <= 700) & (th[:, 0] > 80) & (th[:, 1] > 200) & (th[:, 2] > 200)
            part = cut_faces(o, tyre_c[fcomp], extract_name='Homar_tyre_' + src) if tyre_c.any() else None
            if part is not None:
                part['role'] = ROLE_TRACK
                n_tyre += len(part.data.polygons)
            o['role'] = ROLE_WHEEL_PAINT
        elif src in ('Object_7', 'Object_3', 'Object_4'):
            o['role'] = ROLE_OPTICS
        elif src == 'Object_6':
            o['role'] = ROLE_TRACK
        else:
            o['role'] = ROLE_PAINT
    print(f'Homar roles: {n_tyre} tyre faces split off')
    return pod


def classify_and_decimate_homar(budget):
    """HIMARS truck: tyres kept whole (round), hubs/body/glass/dark bits collapsed, pod kept at full detail."""
    groups = {'tyre': [], 'hub': [], 'dark': [], 'glass': [], 'pod': [], 'body': []}
    for o in list(meshes()):
        src = o.get('src', o.name)
        role = o.get('role', ROLE_PAINT)
        if o.name == 'Homar_pod':
            groups['pod'].append(o)
        elif o.name.startswith('Homar_tyre_'):
            groups['tyre'].append(o)
        elif role == ROLE_WHEEL_PAINT:
            groups['hub'].append(o)
        elif role == ROLE_OPTICS:
            groups['glass'].append(o)
        elif role == ROLE_TRACK:
            groups['dark'].append(o)
        else:
            groups['body'].append(o)
    dropped, dropped_tris = 0, 0
    for key, dim in (('body', 0.05), ('hub', 0.04)):   # min piece size in metres
        kept = []
        for o in groups[key]:
            if tri_count(o) > 40:
                _, nd, nt = drop_tiny_parts(o, min_dim=dim)
                dropped += nd
                dropped_tris += nt
            kept.append(o)
        groups[key] = kept
    print(f'Homar cleanup: removed {dropped} bolts/clips ({dropped_tris} tris)')

    fixed = sum(total_tris(groups[k]) for k in ('tyre', 'pod'))
    avail = budget - 400 - fixed
    shares = {'hub': 0.30, 'dark': 0.02, 'glass': 0.06, 'body': 0.62}
    out = []
    for key, grp in groups.items():
        j = join_objects(grp, f'Homar_{key}')
        if j is None:
            continue
        j['role'] = {'tyre': ROLE_TRACK, 'dark': ROLE_TRACK, 'hub': ROLE_WHEEL_PAINT, 'glass': ROLE_OPTICS}.get(key, ROLE_PAINT)
        before = tri_count(j)
        if key in shares:
            weld_and_planar(j, weld_dist=0.008, angle_deg=4.0)
            target = max(60, int(avail * shares[key]))
            collapse_to_budget(j, target)
            print(f'Homar {key}: {before} -> {tri_count(j)} tris (target {target})')
        else:
            print(f'Homar {key}: {before} tris kept')
        groups[key] = [j]
        out.append(j)
    pod = groups['pod'][0]
    hull_obs = [j[0] for k, j in groups.items() if k != 'pod' and j]
    plo, phi_ = bounds([pod])
    turret_pivot = Vector(((plo.x + phi_.x) * 0.5, plo.y, (plo.z + phi_.z) * 0.5))
    turret_pivot.x = 0.0
    return hull_obs, [pod], [], turret_pivot, None


def classify_and_decimate_poprad(budget):
    """Panhard VBL Mistral -> Polish Poprad SHORAD stand-in: hull + roof missile launcher turret, no gun."""
    hull_obs, turret_obs = [], []
    for o in list(meshes()):
        src = o.get('src', o.name)
        path = o.get('path', '')
        # Roof Mistral launcher mount + elevating cradle + twin missile canisters live under the /TURRET/ node;
        # CANTURRET is the separate front-hatch pintle machine gun and stays fixed on the hull.
        if '/TURRET/' in path or src.startswith(('TURRET_', 'TURRETEL_', 'OBJECT05_')):
            o['role'] = ROLE_PAINT
            turret_obs.append(o)
        elif src.startswith('TIRE'):
            o['role'] = ROLE_TRACK
            hull_obs.append(o)
        elif src.startswith('MESH_0047'):
            o['role'] = ROLE_OPTICS
            hull_obs.append(o)
        elif src.startswith('CANTURRET'):
            o['role'] = ROLE_TRACK
            hull_obs.append(o)
        else:
            o['role'] = ROLE_PAINT
            hull_obs.append(o)

    tot = total_tris(hull_obs + turret_obs)
    if tot > budget:
        for o in hull_obs + turret_obs:
            decimate_symmetric(o, max(24, int((budget - 100) * tri_count(o) / tot)))

    ring_ob = next((o for o in turret_obs if o.get('src', '').startswith('TURRET_')), turret_obs[0])
    rlo, rhi = bounds([ring_ob])
    bot_zs = [v.co.z for v in ring_ob.data.vertices if v.co.y <= rlo.y + 0.06]
    ring_z = 0.5 * (min(bot_zs) + max(bot_zs)) if bot_zs else 0.5 * (rlo.z + rhi.z)
    turret_pivot = Vector((0.0, rlo.y, ring_z))
    print(f'Poprad: hull {total_tris(hull_obs)} tris, turret {total_tris(turret_obs)} tris, '
          f'turretPivot {tuple(round(v, 4) for v in turret_pivot)}')
    return hull_obs, turret_obs, [], turret_pivot, None


def prepare_jelcz_source():
    """Tatra 815 6x6 dump truck (source space: -Y nose, +Z up) -> clean cab + chassis ready for a military cargo bed.

    Removes the yellow tipper box (Object_27), spare wheels sitting on/behind it (Object_41, 43, 45), the hydraulic
    lifting ram and spare-wheel rack in Object_4, and enclosed civilian cab interior clutter behind the dark glass."""
    drop_objs = {
        'Object_27',                              # yellow tipper dump body (Kuzov_Back_6)
        'Object_41', 'Object_43', 'Object_45',    # 3 spare wheels sitting on the dump body
        'Object_47', 'Object_49',                 # windshield pennant flags & rod
        'Object_51', 'Object_53', 'Object_55',    # civilian phone & pillows inside cab
        'Object_35', 'Object_37', 'Object_39',    # pedals inside sealed cab
        'Object_9', 'Object_10', 'Object_11',     # seats, dashboard, interior liner behind opaque glass
        'Object_13', 'Object_16',                 # cab interior accessories & steering wheel
    }
    for o in list(meshes()):
        if o.get('src', o.name) in drop_objs:
            bpy.data.objects.remove(o)

    for name in ('Object_4', 'Object_5'):
        ob = bpy.data.objects.get(name)
        if ob is None or len(ob.data.polygons) == 0:
            continue
        fcomp, _, clo, chi = face_components(ob, quant=0.003)
        cx = (clo[:, 0] + chi[:, 0]) * 0.5
        # Telescopic hydraulic tipper ram & cradle mid-chassis (y ~ 1.6..2.05)
        hyd_ram = (clo[:, 1] > 1.50) & (chi[:, 1] < 2.15) & (np.abs(cx) < 0.30) & (chi[:, 2] > 1.25)
        # Spare-wheel gantry & dump-canopy high equipment behind the cab (y > -2.06, above bed deck z > 1.56)
        dump_rack = ((clo[:, 1] > -2.06) | (chi[:, 1] > -1.95)) & (chi[:, 2] > 1.56)
        # Engine upper cylinders hidden inside the closed cab doghouse
        hidden_eng = (chi[:, 1] < -2.35) & (clo[:, 2] > 1.52) & (np.maximum(np.abs(clo[:, 0]), np.abs(chi[:, 0])) < 0.58)
        drop_c = hyd_ram | dump_rack | hidden_eng
        if drop_c.any():
            cut_faces(ob, drop_c[fcomp])

    # Drop the 4,837-triangle hairline radio whip antenna on the front-left corner of the cab
    cab = bpy.data.objects.get('Object_8')
    if cab is not None:
        fcomp, _, clo, chi = face_components(cab, quant=0.003)
        whip = (clo[:, 0] > 1.55) & (chi[:, 1] < -4.25) & (clo[:, 2] > 2.55)
        if whip.any():
            cut_faces(cab, whip[fcomp])

    # Re-unite the wheel mesh (split by glTF's 65k-vertex primitive limit across Object_19, 20, 21) before radial
    # tyre/hub splitting so no wheel has an open chunk seam through its rim or sidewall.
    wheel_chunks = [o for o in list(meshes()) if o.get('src', o.name) in ('Object_19', 'Object_20', 'Object_21')]
    wheels_all = join_objects(wheel_chunks, 'Jelcz_wheels_src')
    if wheels_all is not None:
        wheels_all['src'] = 'Jelcz_wheels_src'

    axles = ((-3.75, 0.575, 0.745), (1.47, 0.615, 0.755), (3.43, 0.615, 0.755))
    n_tyre = 0
    for o in list(meshes()):
        src = o.get('src', o.name)
        if src == 'Jelcz_wheels_src':
            c = _face_centres(o)
            r_norm = np.full(len(c), 99.0, dtype=np.float32)
            for ay, az, ar in axles:
                d = np.hypot(c[:, 1] - ay, c[:, 2] - az) / ar
                r_norm = np.minimum(r_norm, d)
            tyre_mask = r_norm >= 0.56
            part = cut_faces(o, tyre_mask, extract_name='Jelcz_tyre_all')
            if part is not None:
                part['role'] = ROLE_TRACK
                n_tyre += len(part.data.polygons)
            o['role'] = ROLE_WHEEL_PAINT
        elif src in ('Object_29', 'Object_31', 'Object_33', 'Object_6'):
            o['role'] = ROLE_OPTICS
        elif src in ('Object_18', 'Object_23', 'Object_12', 'Object_25'):
            o['role'] = ROLE_TRACK
        else:
            o['role'] = ROLE_PAINT

    for o in list(meshes()):
        if len(o.data.polygons) == 0:
            bpy.data.objects.remove(o)
    print(f'Jelcz source prep: dump body, ram & spare wheels removed; {n_tyre} tyre faces split off')


def build_jelcz_cargo_body(z0, z1, rail_top_y, deck_bot_y, tarp_model_path, bows_model_path):
    """Cut the downloaded cargo bed (deck, sideboards, headboard, tailgate) and bows from GAZ 3308 plus
    the canvas tarp from M35 Supply (WARNO), fit them to the Jelcz frame in game metres, and decimate."""
    bed_hw = 1.23                  # 2.46 m outer load-bed width
    deck_top_y = deck_bot_y + 0.09
    board_top_y = deck_top_y + 0.48
    y_hem = board_top_y - 0.06       # tarp skirt overlaps the top of the low side boards by 6 cm
    y_crown = deck_bot_y + 2.30      # 2.30 m above the load bed
    zt0, zt1 = z0 + 0.015, z1 - 0.015
    # Transform source (-Y nose, +Z up) -> game (-Z nose, +Y up)
    to_game = Matrix.Rotation(math.radians(-90), 4, 'X') @ Matrix.Rotation(math.radians(180), 4, 'Z')

    # 1. Downloaded canvas tarp from M35 Supply (WARNO): comp 3 of Object_2 (592 tris)
    pre_obs = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=tarp_model_path)
    m35_imp = [o for o in bpy.data.objects if o not in pre_obs]
    m35_main = next(o for o in m35_imp if o.type == 'MESH' and tri_count(o) > 1000)
    m35_main.data.transform(m35_main.matrix_world)
    m35_main.parent = None
    m35_main.matrix_world = Matrix.Identity(4)
    fcomp, _, _, _ = face_components(m35_main, quant=0.005)
    ob_tarp = cut_faces(m35_main, fcomp == 3, extract_name='Jelcz_tarp')
    m35_set = {ob_tarp}
    for o in list(m35_imp):
        if o not in m35_set:
            bpy.data.objects.remove(o, do_unlink=True)
    ob_tarp.data.transform(to_game)
    _fit_mesh_to_bbox(ob_tarp, (-1.212, y_hem, zt0), (1.212, y_crown, zt1), center_x=True)
    ob_tarp['src'] = 'Jelcz_tarp'
    ob_tarp['role'] = ROLE_CANVAS

    # 2. Downloaded cargo bed (deck, sideboards, headboard, tailgate) and cargo bows (`irons` subtree) from GAZ 3308
    bed_part_names = {'korba_korba_0', 'back_doors_korba_0', 'fence__0', 'Cube_korba_0'}
    pre_obs = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=bows_model_path)
    gaz_imp = [o for o in bpy.data.objects if o not in pre_obs]
    bed_obs = {}
    bow_obs = []
    for o in gaz_imp:
        if o.type != 'MESH':
            continue
        base_name = o.name.split('.')[0]
        p, pp = o.parent, o.parent.parent if o.parent else None
        is_bow = (p and p.name == 'irons') or (pp and pp.name == 'irons')
        is_bed = base_name in bed_part_names
        if is_bow or is_bed:
            mw = o.matrix_world.copy()
            o.parent = None
            o.data.transform(mw)
            o.matrix_world = Matrix.Identity(4)
            if is_bow:
                bow_obs.append(o)
            if is_bed:
                bed_obs[base_name] = o
    keep_set = set(bow_obs) | set(bed_obs.values())
    for o in list(gaz_imp):
        if o not in keep_set:
            bpy.data.objects.remove(o, do_unlink=True)

    # Strip the two floating upper bow slats (z > 165) from GAZ fence__0 and align headboard Cube_korba_0 to deck X centre
    if 'fence__0' in bed_obs:
        f_ob = bed_obs['fence__0']
        fc = _face_centres(f_ob)
        cut_faces(f_ob, fc[:, 2] > 165.0)
    if 'Cube_korba_0' in bed_obs and 'korba_korba_0' in bed_obs:
        k_lo, k_hi = bounds([bed_obs['korba_korba_0']])
        c_lo, c_hi = bounds([bed_obs['Cube_korba_0']])
        dx = 0.5 * (k_lo.x + k_hi.x) - 0.5 * (c_lo.x + c_hi.x)
        bed_obs['Cube_korba_0'].data.transform(Matrix.Translation((dx, 0.0, 0.0)))

    ob_bed = join_objects(list(bed_obs.values()), 'Jelcz_cargo_bed')
    ob_bed.data.transform(to_game)
    _fit_mesh_to_bbox(ob_bed, (-bed_hw, deck_bot_y, z0), (bed_hw, board_top_y, z1), center_x=True)
    weld_and_planar(ob_bed, weld_dist=0.004, angle_deg=4.0)
    collapse_to_budget(ob_bed, 750, passes=6)
    ob_bed['src'] = 'Jelcz_cargo_bed'
    ob_bed['role'] = ROLE_PAINT

    ob_bows = join_objects(bow_obs, 'Jelcz_bows')
    ob_bows.data.transform(to_game)
    _fit_mesh_to_bbox(ob_bows, (-1.05, deck_top_y, zt0 + 0.08), (1.05, y_crown - 0.16, zt1 - 0.08), center_x=True)
    weld_and_planar(ob_bows, weld_dist=0.004, angle_deg=5.0)
    collapse_to_budget(ob_bows, 350, passes=8)
    ob_bows['src'] = 'Jelcz_bows'
    ob_bows['role'] = ROLE_CANVAS

    print(f'Jelcz cargo body built: z={z0:.2f}..{z1:.2f} m (len {z1 - z0:.2f} m), bed {tri_count(ob_bed)} tris, '
          f'tarp {tri_count(ob_tarp)} tris + bows {tri_count(ob_bows)} tris = {tri_count(ob_tarp) + tri_count(ob_bows)} tris '
          f'(width 2.46 m, crown y={y_crown:.2f} m, +{y_crown - deck_bot_y:.2f} m above bed)')
    return ob_bed, ob_tarp, ob_bows


def classify_and_decimate_jelcz(budget, tarp_model_path, bows_model_path):
    """Tatra 815 -> Polish Jelcz military cargo truck (hull only): build cargo bed + downloaded tarp/bows, decimate chassis/cab/wheels."""
    existing = list(meshes())
    all_lo, all_hi = bounds(existing)

    # Measure behind-cab exhaust/cab rear Z and chassis rail / tank heights in game metres
    cab_obs = [o for o in existing if o.get('src', '') in ('Object_8', 'Object_14', 'Object_33')]
    _, cab_hi = bounds(cab_obs)
    # Cargo bed starts right behind the cab and vertical exhaust stack (~0.29 m behind cab back wall) to the rear
    z0 = max(cab_hi.z + 0.22, -1.33)
    z1 = all_hi.z - 0.02
    rail_top_y = 1.17
    deck_bot_y = 1.32
    ob_bed, ob_tarp, ob_bows = build_jelcz_cargo_body(z0, z1, rail_top_y, deck_bot_y, tarp_model_path, bows_model_path)

    groups = {'tyre': [], 'hub': [], 'dark': [], 'glass': [], 'cab': [], 'chassis': []}
    for o in existing:
        src = o.get('src', o.name)
        role = o.get('role', ROLE_PAINT)
        if o.name.startswith('Jelcz_tyre_'):
            groups['tyre'].append(o)
        elif role == ROLE_WHEEL_PAINT:
            groups['hub'].append(o)
        elif role == ROLE_OPTICS:
            groups['glass'].append(o)
        elif role == ROLE_TRACK:
            groups['dark'].append(o)
        elif src in ('Object_8', 'Object_14'):
            groups['cab'].append(o)
        else:
            groups['chassis'].append(o)

    dropped, dropped_tris = 0, 0
    for key, dim in (('tyre', 0.14), ('hub', 0.08), ('chassis', 0.06), ('dark', 0.045), ('cab', 0.035)):
        for o in groups[key]:
            if tri_count(o) > 40:
                _, nd, nt = drop_tiny_parts(o, min_dim=dim)
                dropped += nd
                dropped_tris += nt
    print(f'Jelcz cleanup: removed {dropped} bolts/clips ({dropped_tris} tris)')

    fixed_obs = [ob_bed, ob_tarp, ob_bows]
    glass_j = join_objects(groups['glass'], 'Jelcz_glass')
    if glass_j is not None:
        glass_j['role'] = ROLE_OPTICS
        fixed_obs.append(glass_j)

    avail = max(4000, budget - 400 - total_tris(fixed_obs))
    shares = {'tyre': 0.30, 'hub': 0.16, 'dark': 0.09, 'cab': 0.26, 'chassis': 0.19}
    role_map = {
        'tyre': ROLE_TRACK,
        'hub': ROLE_WHEEL_PAINT,
        'dark': ROLE_TRACK,
        'cab': ROLE_PAINT,
        'chassis': ROLE_PAINT,
    }
    out = list(fixed_obs)
    for key in ('tyre', 'hub', 'dark', 'cab', 'chassis'):
        j = join_objects(groups[key], f'Jelcz_{key}')
        if j is None:
            continue
        j['role'] = role_map[key]
        before = tri_count(j)
        lo0, hi0 = bounds([j])
        weld_and_planar(j, weld_dist=0.004 if key in ('tyre', 'hub') else 0.007,
                        angle_deg=0.0 if key in ('tyre', 'hub') else 3.0)
        target = max(120, int(avail * shares[key]))
        collapse_to_budget(j, target)
        for v in j.data.vertices:
            v.co.x = min(hi0.x, max(lo0.x, v.co.x))
            v.co.y = min(hi0.y, max(lo0.y, v.co.y))
            v.co.z = min(hi0.z, max(lo0.z, v.co.z))
        print(f'Jelcz {key}: {before} -> {tri_count(j)} tris (target {target})')
        out.append(j)
    return out, [], [], None, None


def classify_and_decimate_rak(budget, turret_model_path, bone_heads, xform):
    """M120K Rak: exact Rosomak 8x8 hull (without 30 mm turret/gun) + 2S31 Vena 120 mm mortar turret and barrel."""
    hull_parts, r_turret, r_gun, r_tp, _ = classify_and_decimate_rosomak(
        PRESETS['rosomak']['triangles'], bone_heads, xform
    )
    roof_y = float(r_tp.y)
    for o in r_turret + r_gun:
        bpy.data.objects.remove(o)

    # Import 2S31 Vena and extract only the main turret shell (Object_20) and 120 mm gun assembly (Object_22, Object_24),
    # dropping the Vena hull/tracks/wheels and the separate Russian commander sight/PKM MG cupola (Tourelle_02_29).
    pre_obs = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=turret_model_path)
    vena_raw = [o for o in bpy.data.objects if o not in pre_obs]

    tourelle_node = next(o for o in vena_raw if o.name.startswith('Tourelle_01'))
    axe_canon_node = next(o for o in vena_raw if o.name.startswith('Axe_Canon_01'))
    t_src = tourelle_node.matrix_world.translation.copy()
    g_src = axe_canon_node.matrix_world.translation.copy()

    dg = bpy.context.evaluated_depsgraph_get()

    def extract_vena_flat(raw_ob, new_name):
        ev = raw_ob.evaluated_get(dg)
        me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
        me.transform(raw_ob.matrix_world)
        flat = bpy.data.objects.new(new_name, me)
        bpy.context.scene.collection.objects.link(flat)
        flat['src'] = raw_ob.name.split('.')[0]
        return flat

    vena_hull_raw = next(
        o for o in vena_raw
        if o.type == 'MESH' and o.parent and o.parent.name.startswith('Chassis_') and o.name.split('.')[0] == 'Object_4'
    )
    vena_hull_tmp = extract_vena_flat(vena_hull_raw, '_vena_hull_measure')
    vh_lo, vh_hi = bounds([vena_hull_tmp])
    vena_hull_len = max(1e-6, float(vh_hi.x - vh_lo.x))
    bpy.data.objects.remove(vena_hull_tmp)

    turret_raw = next(o for o in vena_raw if o.type == 'MESH' and o.parent == tourelle_node)
    gun_raws = sorted(
        [
            o for o in vena_raw
            if o.type == 'MESH' and (o.parent == axe_canon_node or (o.parent and o.parent.parent == axe_canon_node))
        ],
        key=lambda o: o.name,
    )
    turret_shell = extract_vena_flat(turret_raw, 'Rak_Turret')
    gun_obs = [extract_vena_flat(o, f'Rak_Gun_{i}') for i, o in enumerate(gun_raws)]

    for o in vena_raw:
        if o.name in bpy.data.objects:
            bpy.data.objects.remove(o)

    # Split magenta-textured optical lens faces on the Vena turret into ROLE_OPTICS so sight windows bake dark glass,
    # and split the thin rear whip antenna into ROLE_TRACK.
    turret_extra = []
    if turret_shell.data.materials and turret_shell.data.uv_layers:
        b_img, _, _, _ = extract_orig_textures(turret_shell.data.materials[0])
        if b_img is not None and b_img.size[0] > 0 and b_img.size[1] > 0:
            px = np.empty(len(b_img.pixels), dtype=np.float32)
            b_img.pixels.foreach_get(px)
            rgba = px.reshape(b_img.size[1], b_img.size[0], 4)
            w_im, h_im = b_img.size[0], b_img.size[1]
            uv_data = turret_shell.data.uv_layers.active.data
            optic_mask = np.zeros(len(turret_shell.data.polygons), dtype=bool)
            for idx, poly in enumerate(turret_shell.data.polygons):
                u = sum(uv_data[li].uv[0] for li in poly.loop_indices) / len(poly.loop_indices)
                v = sum(uv_data[li].uv[1] for li in poly.loop_indices) / len(poly.loop_indices)
                ix = min(w_im - 1, int((u % 1.0) * w_im))
                iy = min(h_im - 1, int((v % 1.0) * h_im))
                r_c, g_c, b_c, _ = rgba[iy, ix]
                if r_c > 0.25 and b_c > 0.25 and (r_c - g_c) > 0.08 and (b_c - g_c) > 0.08:
                    optic_mask[idx] = True
            optics_ob = cut_faces(turret_shell, optic_mask, extract_name='Rak_TurretOptics')
            if optics_ob is not None:
                optics_ob['role'] = ROLE_OPTICS
                turret_extra.append(optics_ob)

    fcomp, _, clo, _ = face_components(turret_shell, quant=0.002)
    whip_comp = clo[:, 2] > 2.90
    if whip_comp.any():
        whip_ob = cut_faces(turret_shell, whip_comp[fcomp], extract_name='Rak_TurretAntenna')
        if whip_ob is not None:
            whip_ob['role'] = ROLE_TRACK
            turret_extra.append(whip_ob)

    # Scale Vena uniformly so its 7.435-unit hull corresponds to ~7.4 m real hull length (~2.76 m turret width),
    # orient Vena (+X forward, +Z up) -> game (-Z forward, +Y up), and seat on the Rosomak roof turret ring.
    vena_scale = 7.4 / vena_hull_len
    f_v, u_v = AXES['x'], AXES['z']
    r_v = f_v.cross(u_v)
    rot_v = Matrix((r_v, u_v, -f_v)).to_4x4()

    turret_pivot = Vector((0.0, roof_y, 1.05))
    vena_xform = (
        Matrix.Translation(turret_pivot)
        @ Matrix.Scale(vena_scale, 4)
        @ Matrix.Translation(-(rot_v @ t_src))
        @ rot_v
    )

    turret_shell['role'] = ROLE_PAINT
    turret_obs = [turret_shell] + turret_extra
    for o in gun_obs:
        o['role'] = ROLE_PAINT
    for o in turret_obs + gun_obs:
        o.data.transform(vena_xform)

    gun_pivot_hull = vena_xform @ g_src

    tot = total_tris(hull_parts + turret_obs + gun_obs)
    if tot > budget:
        wheel_grp = [o for o in hull_parts if o.get('role') in (ROLE_TRACK, ROLE_WHEEL_PAINT)]
        wt = total_tris(wheel_grp)
        target_wt = max(2000, wt - (tot - budget) - 200)
        for o in wheel_grp:
            decimate_symmetric(o, max(100, int(target_wt * tri_count(o) / wt)))

    tlo, thi = bounds(turret_obs)
    print(
        f'Rak: Rosomak hull {total_tris(hull_parts)} tris + Vena turret {total_tris(turret_obs)} tris '
        f'(width {thi.x - tlo.x:.3f} m, scale {vena_scale:.4f}) + gun {total_tris(gun_obs)} tris'
    )
    return hull_parts, turret_obs, gun_obs, turret_pivot, gun_pivot_hull


def make_szachownica_image():
    """Create a crisp 128x128 Polish Armed Forces checkerboard (szachownica, post-1993 orientation):
    top-left WHITE, top-right RED, bottom-left RED, bottom-right WHITE, with counter-changed border."""
    name = '_polish_szachownica'
    if name in bpy.data.images:
        return bpy.data.images[name]
    n = 128
    img = bpy.data.images.new(name, width=n, height=n, alpha=True, float_buffer=False)
    img.colorspace_settings.name = 'sRGB'

    px = np.zeros((n, n, 4), dtype=np.float32)
    white = np.array([0.91, 0.90, 0.87, 1.0], dtype=np.float32)
    red = np.array([0.78, 0.13, 0.20, 1.0], dtype=np.float32)

    # Blender image rows go bottom (y=0) to top (y=n-1); columns left (x=0) to right (x=n-1)
    pad = 4
    border = 10
    mid = n // 2
    for y in range(pad, n - pad):
        top = y >= mid
        for x in range(pad, n - pad):
            left = x < mid
            in_border = (x < pad + border or x >= n - pad - border or
                         y < pad + border or y >= n - pad - border)
            # Field quadrant: top-left & bottom-right = White; top-right & bottom-left = Red
            quad_white = (top and left) or ((not top) and (not left))
            if in_border:
                # Counter-changed border: red border around white quadrants, white around red
                px[y, x] = red if quad_white else white
            else:
                px[y, x] = white if quad_white else red

    img.pixels.foreach_set(px.ravel())
    img.pack()
    return img


def find_szachownica_spot(hull_paint_obs):
    """Find a clean outward-facing front-side hull plate spot (y_c, z_c) that hits painted hull armour on both sides."""
    bm = bmesh.new()
    for o in hull_paint_obs:
        bm.from_mesh(o.data)
    tree = BVHTree.FromBMesh(bm)
    bm.free()

    lo, hi = bounds(hull_paint_obs)
    width = hi.x - lo.x
    length = hi.z - lo.z

    # Search front 10%..46% of hull length, middle-upper hull height; strongly prefer truly planar plates (tol=0.008 m)
    best = None
    best_score = -1e9
    for tol in (0.008, 0.03, 0.09):
        for z_frac in np.linspace(0.10, 0.46, 29):
            z = lo.z + z_frac * length
            for y_frac in np.linspace(0.45, 0.90, 19):
                y = lo.y + y_frac * (hi.y - lo.y)
                hit_r = tree.ray_cast(Vector((hi.x + 1.0, y, z)), Vector((-1, 0, 0)), width)
                hit_l = tree.ray_cast(Vector((lo.x - 1.0, y, z)), Vector((1, 0, 0)), width)
                if hit_r[0] is None or hit_l[0] is None:
                    continue
                loc_r, nrm_r, _, _ = hit_r
                loc_l, nrm_l, _, _ = hit_l
                if nrm_r.x < 0.55 or nrm_l.x > -0.55:
                    continue
                if min(loc_r.x, -loc_l.x) < 0.34 * width:
                    continue
                # Verify a 5x5 grid (+-0.14 m) hits one smooth planar plate without ERA brick seams or overhangs
                flat_ok = True
                for dy in (-0.14, -0.07, 0.0, 0.07, 0.14):
                    for dz in (-0.14, -0.07, 0.0, 0.07, 0.14):
                        hr = tree.ray_cast(Vector((hi.x + 1.0, y + dy, z + dz)), Vector((-1, 0, 0)), width)
                        hl = tree.ray_cast(Vector((lo.x - 1.0, y + dy, z + dz)), Vector((1, 0, 0)), width)
                        if hr[0] is None or hl[0] is None:
                            flat_ok = False
                            break
                        if abs(hr[0].x - loc_r.x) > tol or abs(hl[0].x - loc_l.x) > tol:
                            flat_ok = False
                            break
                        if hr[1].dot(nrm_r) < 0.96 or hl[1].dot(nrm_l) < 0.96:
                            flat_ok = False
                            break
                    if not flat_ok:
                        break
                if not flat_ok:
                    continue
                score = (abs(nrm_r.x) + abs(nrm_l.x)) * 2.5 - z_frac * 3.0
                if score > best_score:
                    best_score = score
                    best = (float(y), float(z), float(min(loc_r.x, -loc_l.x) - 0.12))
        if best is not None:
            break

    if best is None:
        return (float(lo.y + 0.72 * (hi.y - lo.y)), float(lo.z + 0.28 * length), float(0.35 * width))
    print(f'Szachownica placed at y={best[0]:.2f} m, z={best[1]:.2f} m (|x| >= {best[2]:.2f} m)')
    return best


def extract_orig_textures(mat):
    """Extract existing baseColor and normal textures (plus mean luminance) from an imported glTF material."""
    base_img = None
    norm_img = None
    has_alpha = False
    if mat is not None and mat.use_nodes:
        bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if bsdf is not None:
            if bsdf.inputs['Alpha'].links:
                has_alpha = True
            if bsdf.inputs['Base Color'].links:
                n = bsdf.inputs['Base Color'].links[0].from_node
                while n is not None and n.type != 'TEX_IMAGE':
                    links = [l for i in n.inputs for l in i.links]
                    n = links[0].from_node if links else None
                if n is not None and n.image is not None and n.image.size[0] > 0:
                    base_img = n.image
            if bsdf.inputs['Normal'].links:
                n = bsdf.inputs['Normal'].links[0].from_node
                while n is not None and n.type != 'TEX_IMAGE':
                    links = [l for i in n.inputs for l in i.links]
                    n = links[0].from_node if links else None
                if n is not None and n.image is not None and n.image.size[0] > 0:
                    norm_img = n.image

    mean_lum = 0.25
    if base_img is not None:
        key = '_mean_lum'
        if key in base_img:
            mean_lum = float(base_img[key])
        else:
            px = np.empty(len(base_img.pixels), dtype=np.float32)
            base_img.pixels.foreach_get(px)
            rgba = px.reshape(-1, 4)
            rgb = rgba[:, :3]
            lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
            lum = lin @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
            valid = lum[(rgba[:, 3] > 0.2) & (lum > 0.003)]
            mean_lum = float(valid.mean()) if valid.size else 0.15
            base_img[key] = mean_lum
    return base_img, norm_img, mean_lum, has_alpha


def add_mix_rgb(nodes, links, blend_type, fac, col1, col2):
    m = nodes.new('ShaderNodeMix')
    m.data_type = 'RGBA'
    m.blend_type = blend_type
    m.clamp_result = True
    if isinstance(fac, (int, float)):
        m.inputs['Factor'].default_value = fac
    else:
        links.new(fac, m.inputs['Factor'])
    if isinstance(col1, tuple):
        m.inputs['A'].default_value = col1
    else:
        links.new(col1, m.inputs['A'])
    if isinstance(col2, tuple):
        m.inputs['B'].default_value = col2
    else:
        links.new(col2, m.inputs['B'])
    return m.outputs['Result']


def build_polish_bake_material(name, role, is_hull_paint, seed, muzzle_pos, szach_spot,
                               orig_base_img, orig_norm_img, orig_mean_lum, orig_has_alpha, bake_img):
    """Build Cycles node graph for baking Polish 3-tone camouflage + detail + edge wear + dust + AO + szachownica."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    nodes.clear()

    out_node = nodes.new('ShaderNodeOutputMaterial')
    emit_node = nodes.new('ShaderNodeEmission')
    emit_node.inputs['Strength'].default_value = 1.0
    links.new(emit_node.outputs['Emission'], out_node.inputs['Surface'])

    # Active target texture node for Cycles bake (reads bake_uv)
    uv_bake = nodes.new('ShaderNodeUVMap')
    uv_bake.uv_map = 'bake_uv'
    bake_tex = nodes.new('ShaderNodeTexImage')
    bake_tex.name = 'BAKE_TARGET'
    bake_tex.image = bake_img
    links.new(uv_bake.outputs['UV'], bake_tex.inputs['Vector'])

    tex_coord = nodes.new('ShaderNodeTexCoord')
    geom = nodes.new('ShaderNodeNewGeometry')

    # Optional original UV + normal map + detail texture
    norm_out = None
    orig_col_out = None
    orig_alpha_out = None
    if orig_base_img is not None or orig_norm_img is not None:
        uv_orig = nodes.new('ShaderNodeUVMap')
        uv_orig.uv_map = 'orig_uv'
        if orig_base_img is not None:
            t_orig = nodes.new('ShaderNodeTexImage')
            t_orig.image = orig_base_img
            links.new(uv_orig.outputs['UV'], t_orig.inputs['Vector'])
            orig_col_out = t_orig.outputs['Color']
            orig_alpha_out = t_orig.outputs['Alpha']
        if orig_norm_img is not None:
            t_norm = nodes.new('ShaderNodeTexImage')
            t_norm.image = orig_norm_img
            t_norm.image.colorspace_settings.name = 'Non-Color'
            links.new(uv_orig.outputs['UV'], t_norm.inputs['Vector'])
            nmap = nodes.new('ShaderNodeNormalMap')
            nmap.uv_map = 'orig_uv'
            nmap.inputs['Strength'].default_value = 1.0
            links.new(t_norm.outputs['Color'], nmap.inputs['Color'])
            norm_out = nmap.outputs['Normal']

    # Seed offset so all three vehicles share the exact same Polish camo scheme with distinct pattern phase
    rng = random.Random(seed)
    off_a = (rng.uniform(-25, 25), rng.uniform(-25, 25), rng.uniform(-25, 25))
    off_b = (off_a[0] + 14.3, off_a[1] - 9.7, off_a[2] + 6.1)

    # 1. Base material colour by role
    if role in (ROLE_PAINT, ROLE_WHEEL_PAINT, ROLE_GRILLE):
        # 3D Object-space coordinates (in metres) organically warped WITHOUT clamping negative metre coords!
        map_a = nodes.new('ShaderNodeMapping')
        map_a.inputs['Location'].default_value = off_a
        map_a.inputs['Scale'].default_value = (0.85, 1.05, 0.82)
        links.new(tex_coord.outputs['Object'], map_a.inputs['Vector'])

        warp = nodes.new('ShaderNodeTexNoise')
        warp.inputs['Scale'].default_value = 0.75
        warp.inputs['Detail'].default_value = 1.5
        warp.inputs['Roughness'].default_value = 0.45
        links.new(map_a.outputs['Vector'], warp.inputs['Vector'])

        warp_sub = nodes.new('ShaderNodeVectorMath'); warp_sub.operation = 'ADD'
        links.new(warp.outputs['Color'], warp_sub.inputs[0]); warp_sub.inputs[1].default_value = (-0.5, -0.5, -0.5)
        warp_sc = nodes.new('ShaderNodeVectorMath'); warp_sc.operation = 'SCALE'
        links.new(warp_sub.outputs['Vector'], warp_sc.inputs[0]); warp_sc.inputs['Scale'].default_value = 0.65
        warp_add_a = nodes.new('ShaderNodeVectorMath'); warp_add_a.operation = 'ADD'
        links.new(map_a.outputs['Vector'], warp_add_a.inputs[0])
        links.new(warp_sc.outputs['Vector'], warp_add_a.inputs[1])
        warped_a = warp_add_a.outputs['Vector']

        # Dark brown patches (~0.6-1.5 m, sharp-ish spray edges, ~28-32% coverage)
        noise_brown = nodes.new('ShaderNodeTexNoise')
        noise_brown.inputs['Scale'].default_value = 0.82
        noise_brown.inputs['Detail'].default_value = 1.6
        noise_brown.inputs['Roughness'].default_value = 0.42
        links.new(warped_a, noise_brown.inputs['Vector'])

        ramp_brown = nodes.new('ShaderNodeValToRGB')
        ramp_brown.color_ramp.elements[0].position = 0.495
        ramp_brown.color_ramp.elements[0].color = (0, 0, 0, 1)
        ramp_brown.color_ramp.elements[1].position = 0.514
        ramp_brown.color_ramp.elements[1].color = (1, 1, 1, 1)
        links.new(noise_brown.outputs['Fac'], ramp_brown.inputs['Fac'])

        camo = add_mix_rgb(nodes, links, 'MIX', ramp_brown.outputs['Color'], COL_OLIVE, COL_BROWN)

        # Black patches (~0.6-1.3 m, uncorrelated phase, ~20-22% coverage)
        map_b = nodes.new('ShaderNodeMapping')
        map_b.inputs['Location'].default_value = off_b
        map_b.inputs['Scale'].default_value = (0.92, 1.12, 0.88)
        links.new(tex_coord.outputs['Object'], map_b.inputs['Vector'])
        warp_add_b = nodes.new('ShaderNodeVectorMath'); warp_add_b.operation = 'ADD'
        links.new(map_b.outputs['Vector'], warp_add_b.inputs[0])
        links.new(warp_sc.outputs['Vector'], warp_add_b.inputs[1])
        warped_b = warp_add_b.outputs['Vector']

        noise_black = nodes.new('ShaderNodeTexNoise')
        noise_black.inputs['Scale'].default_value = 0.96
        noise_black.inputs['Detail'].default_value = 1.6
        noise_black.inputs['Roughness'].default_value = 0.42
        links.new(warped_b, noise_black.inputs['Vector'])

        ramp_black = nodes.new('ShaderNodeValToRGB')
        ramp_black.color_ramp.elements[0].position = 0.532
        ramp_black.color_ramp.elements[0].color = (0, 0, 0, 1)
        ramp_black.color_ramp.elements[1].position = 0.550
        ramp_black.color_ramp.elements[1].color = (1, 1, 1, 1)
        links.new(noise_black.outputs['Fac'], ramp_black.inputs['Fac'])

        camo = add_mix_rgb(nodes, links, 'MIX', ramp_black.outputs['Color'], camo, COL_BLACK)

        if role == ROLE_WHEEL_PAINT:
            # Road wheels & hubs are predominantly Polish olive green (with dark rubber rim from texture where present)
            camo = add_mix_rgb(nodes, links, 'MIX', 0.72, camo, COL_OLIVE)

        # Preserve 35-40% luminance detail (panel lines, hatches, rubber wheel rims) while clamping out bright markings/flags
        if orig_col_out is not None:
            bw = nodes.new('ShaderNodeRGBToBW')
            links.new(orig_col_out, bw.inputs['Color'])

            div = nodes.new('ShaderNodeMath')
            div.operation = 'DIVIDE'
            links.new(bw.outputs['Val'], div.inputs[0])
            div.inputs[1].default_value = max(0.03, orig_mean_lum)

            # Clamp upper end at 1.10 so white/red painted numbers or flags cannot bleed through
            mn = nodes.new('ShaderNodeMath')
            mn.operation = 'MINIMUM'
            links.new(div.outputs['Value'], mn.inputs[0])
            mn.inputs[1].default_value = 1.10

            mx = nodes.new('ShaderNodeMath')
            mx.operation = 'MAXIMUM'
            links.new(mn.outputs['Value'], mx.inputs[0])
            mx.inputs[1].default_value = 0.42 if role == ROLE_WHEEL_PAINT else 0.55

            # Mix 38% of relative luminance detail into 1.0, then multiply into camo
            detail_mul = nodes.new('ShaderNodeMath')
            detail_mul.operation = 'MULTIPLY'
            # 0.62 + 0.38 * clamped_rel_lum
            scale_d = nodes.new('ShaderNodeMath')
            scale_d.operation = 'MULTIPLY'
            links.new(mx.outputs['Value'], scale_d.inputs[0])
            scale_d.inputs[1].default_value = 0.38
            add_d = nodes.new('ShaderNodeMath')
            add_d.operation = 'ADD'
            links.new(scale_d.outputs['Value'], add_d.inputs[0])
            add_d.inputs[1].default_value = 0.62

            comb_d = nodes.new('ShaderNodeCombineXYZ')
            for i in range(3):
                links.new(add_d.outputs['Value'], comb_d.inputs[i])
            camo = add_mix_rgb(nodes, links, 'MULTIPLY', 1.0, camo, comb_d.outputs['Vector'])

            # Very dark areas in Hull/Turret source textures (< 0.022 linear lum: periscope glass slits) stay dark optics
            if role == ROLE_PAINT:
                opt_ramp = nodes.new('ShaderNodeValToRGB')
                opt_ramp.color_ramp.elements[0].position = 0.012
                opt_ramp.color_ramp.elements[0].color = (1, 1, 1, 1)
                opt_ramp.color_ramp.elements[1].position = 0.028
                opt_ramp.color_ramp.elements[1].color = (0, 0, 0, 1)
                links.new(bw.outputs['Val'], opt_ramp.inputs['Fac'])
                camo = add_mix_rgb(nodes, links, 'MIX', opt_ramp.outputs['Color'], camo, COL_OPTICS)

        if role == ROLE_GRILLE:
            if orig_has_alpha and orig_alpha_out is not None:
                camo = add_mix_rgb(nodes, links, 'MIX', orig_alpha_out, COL_GRILLE, camo)
            else:
                camo = add_mix_rgb(nodes, links, 'MIX', 0.65, camo, COL_GRILLE)

        # Subtle edge wear on convex edges via Cycles Geometry -> Pointiness
        wear_ramp = nodes.new('ShaderNodeValToRGB')
        wear_ramp.color_ramp.elements[0].position = 0.518
        wear_ramp.color_ramp.elements[0].color = (0, 0, 0, 1)
        wear_ramp.color_ramp.elements[1].position = 0.585
        wear_ramp.color_ramp.elements[1].color = (0.24, 0.24, 0.24, 1)
        links.new(geom.outputs['Pointiness'], wear_ramp.inputs['Fac'])
        camo = add_mix_rgb(nodes, links, 'MIX', wear_ramp.outputs['Color'], camo, COL_WEAR)

        # Muzzle / barrel end darkening (smooth 0.42 m falloff around muzzle tip in 3D vehicle space)
        dist_muz = nodes.new('ShaderNodeVectorMath')
        dist_muz.operation = 'DISTANCE'
        links.new(tex_coord.outputs['Object'], dist_muz.inputs[0])
        dist_muz.inputs[1].default_value = tuple(muzzle_pos)
        muz_ramp = nodes.new('ShaderNodeValToRGB')
        muz_ramp.color_ramp.elements[0].position = 0.08
        muz_ramp.color_ramp.elements[0].color = (0.88, 0.88, 0.88, 1)
        muz_ramp.color_ramp.elements[1].position = 0.48
        muz_ramp.color_ramp.elements[1].color = (0, 0, 0, 1)
        links.new(dist_muz.outputs['Value'], muz_ramp.inputs['Fac'])
        camo = add_mix_rgb(nodes, links, 'MIX', muz_ramp.outputs['Color'], camo, COL_MUZZLE)

        # Polish white-red szachownica (0.25 m x 0.25 m) on both hull sides near front (hull paint only!)
        if is_hull_paint and szach_spot is not None:
            sy, sz, min_abs_x = szach_spot
            sz_img = make_szachownica_image()
            sep_p = nodes.new('ShaderNodeSeparateXYZ')
            links.new(tex_coord.outputs['Object'], sep_p.inputs['Vector'])
            sep_n = nodes.new('ShaderNodeSeparateXYZ')
            links.new(geom.outputs['Normal'], sep_n.inputs['Vector'])

            # u = (Z - sz)/0.25 + 0.5, v = (Y - sy)/0.25 + 0.5
            sub_z = nodes.new('ShaderNodeMath'); sub_z.operation = 'SUBTRACT'
            links.new(sep_p.outputs['Z'], sub_z.inputs[0]); sub_z.inputs[1].default_value = sz
            div_u = nodes.new('ShaderNodeMath'); div_u.operation = 'DIVIDE'
            links.new(sub_z.outputs['Value'], div_u.inputs[0]); div_u.inputs[1].default_value = 0.25
            add_u = nodes.new('ShaderNodeMath'); add_u.operation = 'ADD'
            links.new(div_u.outputs['Value'], add_u.inputs[0]); add_u.inputs[1].default_value = 0.5

            sub_y = nodes.new('ShaderNodeMath'); sub_y.operation = 'SUBTRACT'
            links.new(sep_p.outputs['Y'], sub_y.inputs[0]); sub_y.inputs[1].default_value = sy
            div_v = nodes.new('ShaderNodeMath'); div_v.operation = 'DIVIDE'
            links.new(sub_y.outputs['Value'], div_v.inputs[0]); div_v.inputs[1].default_value = 0.25
            add_v = nodes.new('ShaderNodeMath'); add_v.operation = 'ADD'
            links.new(div_v.outputs['Value'], add_v.inputs[0]); add_v.inputs[1].default_value = 0.5

            comb_uv = nodes.new('ShaderNodeCombineXYZ')
            links.new(add_u.outputs['Value'], comb_uv.inputs['X'])
            links.new(add_v.outputs['Value'], comb_uv.inputs['Y'])

            t_sz = nodes.new('ShaderNodeTexImage')
            t_sz.image = sz_img
            t_sz.extension = 'CLIP'
            t_sz.interpolation = 'Closest'
            links.new(comb_uv.outputs['Vector'], t_sz.inputs['Vector'])

            # Mask: |X| > min_abs_x AND |Normal.x| > 0.42 so decal only lands on outer side plates
            abs_x = nodes.new('ShaderNodeMath'); abs_x.operation = 'ABSOLUTE'
            links.new(sep_p.outputs['X'], abs_x.inputs[0])
            gt_x = nodes.new('ShaderNodeMath'); gt_x.operation = 'GREATER_THAN'
            links.new(abs_x.outputs['Value'], gt_x.inputs[0]); gt_x.inputs[1].default_value = min_abs_x

            abs_nx = nodes.new('ShaderNodeMath'); abs_nx.operation = 'ABSOLUTE'
            links.new(sep_n.outputs['X'], abs_nx.inputs[0])
            gt_nx = nodes.new('ShaderNodeMath'); gt_nx.operation = 'GREATER_THAN'
            links.new(abs_nx.outputs['Value'], gt_nx.inputs[0]); gt_nx.inputs[1].default_value = 0.42

            m_side = nodes.new('ShaderNodeMath'); m_side.operation = 'MULTIPLY'
            links.new(gt_x.outputs['Value'], m_side.inputs[0])
            links.new(gt_nx.outputs['Value'], m_side.inputs[1])

            m_alpha = nodes.new('ShaderNodeMath'); m_alpha.operation = 'MULTIPLY'
            links.new(m_side.outputs['Value'], m_alpha.inputs[0])
            links.new(t_sz.outputs['Alpha'], m_alpha.inputs[1])

            camo = add_mix_rgb(nodes, links, 'MIX', m_alpha.outputs['Value'], camo, t_sz.outputs['Color'])

        base_col = camo

    elif role == ROLE_TRACK:
        # Dark rubber / steel grey (#2B2B2B) with preserved tread/link luminance detail if textured
        base_col = COL_TRACK
        if orig_col_out is not None:
            bw = nodes.new('ShaderNodeRGBToBW')
            links.new(orig_col_out, bw.inputs['Color'])
            div = nodes.new('ShaderNodeMath'); div.operation = 'DIVIDE'
            links.new(bw.outputs['Val'], div.inputs[0]); div.inputs[1].default_value = max(0.02, orig_mean_lum)
            cl = nodes.new('ShaderNodeMath'); cl.operation = 'MINIMUM'
            links.new(div.outputs['Value'], cl.inputs[0]); cl.inputs[1].default_value = 1.35
            sc = nodes.new('ShaderNodeMath'); sc.operation = 'MULTIPLY'
            links.new(cl.outputs['Value'], sc.inputs[0]); sc.inputs[1].default_value = 0.35
            ad = nodes.new('ShaderNodeMath'); ad.operation = 'ADD'
            links.new(sc.outputs['Value'], ad.inputs[0]); ad.inputs[1].default_value = 0.65
            comb = nodes.new('ShaderNodeCombineXYZ')
            for i in range(3):
                links.new(ad.outputs['Value'], comb.inputs[i])
            base_col = add_mix_rgb(nodes, links, 'MULTIPLY', 1.0, COL_TRACK, comb.outputs['Vector'])
        else:
            # Procedural fine metallic/rubber variation on untextured K2 tracks
            tn = nodes.new('ShaderNodeTexNoise')
            tn.inputs['Scale'].default_value = 18.0
            tn.inputs['Detail'].default_value = 3.0
            links.new(tex_coord.outputs['Object'], tn.inputs['Vector'])
            tr = nodes.new('ShaderNodeValToRGB')
            tr.color_ramp.elements[0].position = 0.35
            tr.color_ramp.elements[0].color = hex_to_linear_rgba('#232323')
            tr.color_ramp.elements[1].position = 0.70
            tr.color_ramp.elements[1].color = hex_to_linear_rgba('#343432')
            links.new(tn.outputs['Fac'], tr.inputs['Fac'])
            base_col = tr.outputs['Color']

    elif role == ROLE_OPTICS:
        # Dark blue-black glass/optics with subtle vertical lens reflection gradient
        sep_n = nodes.new('ShaderNodeSeparateXYZ')
        links.new(geom.outputs['Normal'], sep_n.inputs['Vector'])
        oramp = nodes.new('ShaderNodeValToRGB')
        oramp.color_ramp.elements[0].position = 0.0
        oramp.color_ramp.elements[0].color = COL_OPTICS
        oramp.color_ramp.elements[1].position = 0.85
        oramp.color_ramp.elements[1].color = COL_OPTICS_HI
        links.new(sep_n.outputs['Y'], oramp.inputs['Fac'])
        base_col = oramp.outputs['Color']

    elif role == ROLE_CANVAS:
        # Matte dark olive military tarp canvas with subtle multi-scale fabric weave and hoop-ridge wear
        n_coarse = nodes.new('ShaderNodeTexNoise')
        n_coarse.inputs['Scale'].default_value = 2.4
        n_coarse.inputs['Detail'].default_value = 3.0
        n_coarse.inputs['Roughness'].default_value = 0.55
        links.new(tex_coord.outputs['Object'], n_coarse.inputs['Vector'])
        r_coarse = nodes.new('ShaderNodeValToRGB')
        r_coarse.color_ramp.elements[0].position = 0.25
        r_coarse.color_ramp.elements[0].color = hex_to_linear_rgba('#353D1E')
        r_coarse.color_ramp.elements[1].position = 0.78
        r_coarse.color_ramp.elements[1].color = hex_to_linear_rgba('#495227')
        links.new(n_coarse.outputs['Fac'], r_coarse.inputs['Fac'])

        n_fine = nodes.new('ShaderNodeTexNoise')
        n_fine.inputs['Scale'].default_value = 26.0
        n_fine.inputs['Detail'].default_value = 4.0
        links.new(tex_coord.outputs['Object'], n_fine.inputs['Vector'])
        r_fine = nodes.new('ShaderNodeValToRGB')
        r_fine.color_ramp.elements[0].position = 0.20
        r_fine.color_ramp.elements[0].color = (0.91, 0.91, 0.91, 1.0)
        r_fine.color_ramp.elements[1].position = 0.80
        r_fine.color_ramp.elements[1].color = (1.08, 1.08, 1.08, 1.0)
        links.new(n_fine.outputs['Fac'], r_fine.inputs['Fac'])
        canvas_col = add_mix_rgb(nodes, links, 'MULTIPLY', 1.0, r_coarse.outputs['Color'], r_fine.outputs['Color'])

        w_ramp = nodes.new('ShaderNodeValToRGB')
        w_ramp.color_ramp.elements[0].position = 0.508
        w_ramp.color_ramp.elements[0].color = (0, 0, 0, 1)
        w_ramp.color_ramp.elements[1].position = 0.565
        w_ramp.color_ramp.elements[1].color = (0.28, 0.28, 0.28, 1)
        links.new(geom.outputs['Pointiness'], w_ramp.inputs['Fac'])
        base_col = add_mix_rgb(nodes, links, 'MIX', w_ramp.outputs['Color'], canvas_col, COL_WEAR)

    elif role == ROLE_OLIVE:
        # Solid Polish olive (#4B5320) with subtle edge wear (used for launcher canisters)
        wear_ramp = nodes.new('ShaderNodeValToRGB')
        wear_ramp.color_ramp.elements[0].position = 0.518
        wear_ramp.color_ramp.elements[0].color = (0, 0, 0, 1)
        wear_ramp.color_ramp.elements[1].position = 0.585
        wear_ramp.color_ramp.elements[1].color = (0.24, 0.24, 0.24, 1)
        links.new(geom.outputs['Pointiness'], wear_ramp.inputs['Fac'])
        base_col = add_mix_rgb(nodes, links, 'MIX', wear_ramp.outputs['Color'], COL_OLIVE, COL_WEAR)

    else:  # ROLE_MUZZLE
        base_col = COL_MUZZLE

    # 2. Light dust layer on lower hull & running gear (#8A7B5A, stronger toward ground y=0)
    if role != ROLE_OPTICS:
        sep_xyz = nodes.new('ShaderNodeSeparateXYZ')
        links.new(tex_coord.outputs['Object'], sep_xyz.inputs['Vector'])

        dust_noise = nodes.new('ShaderNodeTexNoise')
        dust_noise.inputs['Scale'].default_value = 2.8
        dust_noise.inputs['Detail'].default_value = 3.0
        dust_noise.inputs['Roughness'].default_value = 0.55
        links.new(tex_coord.outputs['Object'], dust_noise.inputs['Vector'])

        # Perturb Y height slightly by noise so the dust line is organic, fading from y=0 to y=1.15 m
        n_off = nodes.new('ShaderNodeMath'); n_off.operation = 'MULTIPLY'
        links.new(dust_noise.outputs['Fac'], n_off.inputs[0]); n_off.inputs[1].default_value = 0.36
        y_noisy = nodes.new('ShaderNodeMath'); y_noisy.operation = 'ADD'
        links.new(sep_xyz.outputs['Y'], y_noisy.inputs[0])
        links.new(n_off.outputs['Value'], y_noisy.inputs[1])

        dust_ramp = nodes.new('ShaderNodeValToRGB')
        max_dust = 0.36 if role == ROLE_TRACK else 0.42
        dust_ramp.color_ramp.elements[0].position = 0.14
        dust_ramp.color_ramp.elements[0].color = (max_dust, max_dust, max_dust, 1)
        dust_ramp.color_ramp.elements[1].position = 1.25
        dust_ramp.color_ramp.elements[1].color = (0, 0, 0, 1)
        links.new(y_noisy.outputs['Value'], dust_ramp.inputs['Fac'])

        base_col = add_mix_rgb(nodes, links, 'MIX', dust_ramp.outputs['Color'], base_col, COL_DUST)

    # 3. Normal-map relief sheen (if normal map exists) so normal-mapped panel seams survive into baked JPEG
    if norm_out is not None:
        dot_n = nodes.new('ShaderNodeVectorMath')
        dot_n.operation = 'DOT_PRODUCT'
        links.new(norm_out, dot_n.inputs[0])
        dot_n.inputs[1].default_value = (0.18, 0.94, -0.28)
        nramp = nodes.new('ShaderNodeValToRGB')
        nramp.color_ramp.elements[0].position = 0.0
        nramp.color_ramp.elements[0].color = (0.86, 0.86, 0.86, 1)
        nramp.color_ramp.elements[1].position = 1.0
        nramp.color_ramp.elements[1].color = (1.08, 1.08, 1.08, 1)
        links.new(dot_n.outputs['Value'], nramp.inputs['Fac'])
        base_col = add_mix_rgb(nodes, links, 'MULTIPLY', 1.0, base_col, nramp.outputs['Color'])

    # 4. Cycles Ambient Occlusion multiplied in (with normal map plugged in when available)
    ao = nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 16
    ao.inside = False
    ao.only_local = False
    ao.inputs['Distance'].default_value = 0.90
    if norm_out is not None:
        links.new(norm_out, ao.inputs['Normal'])

    ao_ramp = nodes.new('ShaderNodeValToRGB')
    ao_ramp.color_ramp.elements[0].position = 0.0
    ao_ramp.color_ramp.elements[0].color = (0.18, 0.18, 0.18, 1)
    ao_ramp.color_ramp.elements[1].position = 1.0
    ao_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1)
    links.new(ao.outputs['AO'], ao_ramp.inputs['Fac'])

    final_col = add_mix_rgb(nodes, links, 'MULTIPLY', 1.0, base_col, ao_ramp.outputs['Color'])
    links.new(final_col, emit_node.inputs['Color'])

    nt.nodes.active = bake_tex
    bake_tex.select = True
    return mat


def prepare_bake_materials_on_parts(hull_obs, turret_obs, gun_obs, seed, muzzle_pos, szach_spot, bake_img):
    """Assign deduplicated Cycles bake materials to every piece before joining for UV unwrap & bake."""
    cache = {}
    all_groups = [(hull_obs, 0, True), (turret_obs, 1, False), (gun_obs, 2, False)]

    for group, part_id, is_hull in all_groups:
        for ob in group:
            me = ob.data
            # Ensure orig_uv exists on every piece before joining so Blender merges UV layers cleanly
            if not me.uv_layers:
                me.uv_layers.new(name='orig_uv')
            else:
                me.uv_layers[0].name = 'orig_uv'
                while len(me.uv_layers) > 1:
                    me.uv_layers.remove(me.uv_layers[-1])

            # Tag every polygon with its animation part_id (0=hull, 1=turret, 2=gun)
            if '_part_id' in me.attributes:
                me.attributes.remove(me.attributes['_part_id'])
            attr = me.attributes.new('_part_id', 'INT', 'FACE')
            attr.data.foreach_set('value', [part_id] * len(me.polygons))

            role = ob.get('role', ROLE_PAINT)
            # Tag track faces so we can scale down uniform dark track UV islands and boost armour/decal texel density
            if '_is_track' in me.attributes:
                me.attributes.remove(me.attributes['_is_track'])
            t_attr = me.attributes.new('_is_track', 'INT', 'FACE')
            t_attr.data.foreach_set('value', [1 if role == ROLE_TRACK else 0] * len(me.polygons))
            is_hull_paint = is_hull and (role == ROLE_PAINT)
            if not me.materials:
                me.materials.append(None)

            for slot_idx in range(len(me.materials)):
                src_mat = me.materials[slot_idx]
                b_img, n_img, m_lum, has_a = extract_orig_textures(src_mat)
                key = (role, is_hull_paint, b_img.name if b_img else '', n_img.name if n_img else '', has_a)
                if key not in cache:
                    mname = f'_bake_{role}_{len(cache)}'
                    cache[key] = build_polish_bake_material(
                        mname, role, is_hull_paint, seed, muzzle_pos, szach_spot,
                        b_img, n_img, m_lum, has_a, bake_img,
                    )
                me.materials[slot_idx] = cache[key]


def _bilinear_resize_rgb(arr, out_h, out_w):
    """Resize an (H, W, 3) float32 array using bilinear interpolation without PIL."""
    in_h, in_w, _ = arr.shape
    ys = np.linspace(0.0, in_h - 1.0, out_h, dtype=np.float32)
    xs = np.linspace(0.0, in_w - 1.0, out_w, dtype=np.float32)
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    y1 = np.minimum(y0 + 1, in_h - 1)
    x1 = np.minimum(x0 + 1, in_w - 1)
    wy = (ys - y0)[:, None, None]
    wx = (xs - x0)[None, :, None]
    top = arr[y0][:, x0] * (1.0 - wx) + arr[y0][:, x1] * wx
    bot = arr[y1][:, x0] * (1.0 - wx) + arr[y1][:, x1] * wx
    return top * (1.0 - wy) + bot * wy


def build_polish_track_image():
    """Extract the tiling tread strip from art_paladin.glb, crop overhangs, and tint to dark steel / muddy grey."""
    paladin_glb = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'models', 'rts', 'art_paladin.glb'))
    g = _glbtool.Glb.load(paladin_glb)
    png_bytes = g.image_bytes(3)
    with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as tf:
        tf.write(png_bytes)
        tmp_path = tf.name
    try:
        src_img = bpy.data.images.load(tmp_path)
        w, h = src_img.size
        px = np.empty(w * h * 4, dtype=np.float32)
        src_img.pixels.foreach_get(px)
        bpy.data.images.remove(src_img)
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

    arr = px.reshape(h, w, 4)
    # Crop outer dual-pad tread (cols 2..218 out of 512), excluding end-connector overhang
    x_lo = max(0, int(round(w * 2 / 512)))
    x_hi = min(w, int(round(w * 218 / 512)))
    crop = arr[:, x_lo:x_hi, :]
    alpha = crop[:, :, 3:4]
    bg = np.array([28.0 / 255.0, 29.0 / 255.0, 27.0 / 255.0], dtype=np.float32)
    rgb = crop[:, :, :3] * alpha + bg * (1.0 - alpha)
    resized = _bilinear_resize_rgb(rgb, 256, 256)

    # Recolour to dark steel / muddy dark grey (sRGB values stored in 'sRGB' Blender image)
    lum = resized.mean(axis=2, keepdims=True)
    steel = np.clip(lum * np.array([0.96, 0.98, 1.00], dtype=np.float32) * 1.15 + (6.0 / 255.0), 0.0, 1.0)
    mud = np.array([48.0, 45.0, 39.0], dtype=np.float32) / 255.0
    final_rgb = np.clip(steel * 0.8 + mud * 0.2 * (lum / (50.0 / 255.0)), 0.0, 1.0)

    rgba = np.ones((256, 256, 4), dtype=np.float32)
    rgba[:, :, :3] = final_rgb
    track_img = bpy.data.images.new('polish_track_albedo', width=256, height=256, alpha=False, float_buffer=False)
    track_img.colorspace_settings.name = 'sRGB'
    track_img.pixels.foreach_set(rgba.ravel())
    track_img.pack()
    return track_img


def build_polish_track_material(track_img):
    """PBR material using the repeating tread strip texture."""
    mat = bpy.data.materials.new('polish_track')
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = 0.80
    bsdf.inputs['Metallic'].default_value = 0.10
    tex = nodes.new('ShaderNodeTexImage')
    tex.image = track_img
    tex.extension = 'REPEAT'
    links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    return mat


def compute_belt_uvs(P, target_pitch=0.70):
    """Parameterize one closed track belt loop: U across tread width (X), V arc-length along loop (integer repeats)."""
    cy = 0.5 * (P[:, 1].min() + P[:, 1].max())
    cz = 0.5 * (P[:, 2].min() + P[:, 2].max())
    ry = max(0.5 * (P[:, 1].max() - P[:, 1].min()), 1e-3)
    rz = max(0.5 * (P[:, 2].max() - P[:, 2].min()), 1e-3)
    th = np.arctan2((P[:, 1] - cy) / ry, (P[:, 2] - cz) / rz)

    nb = 128
    bi = np.clip(((th + np.pi) / (2.0 * np.pi) * nb).astype(np.int32), 0, nb - 1)
    pts = np.zeros((nb, 2), dtype=np.float64)
    has = np.zeros(nb, dtype=bool)
    for b in range(nb):
        bm = bi == b
        if bm.any():
            pts[b, 0] = np.median(P[bm, 1])
            pts[b, 1] = np.median(P[bm, 2])
            has[b] = True
    idx_valid = np.where(has)[0]
    if len(idx_valid) < nb and len(idx_valid) > 0:
        ang_valid = np.concatenate([idx_valid - nb, idx_valid, idx_valid + nb])
        pts_valid = np.vstack([pts[idx_valid], pts[idx_valid], pts[idx_valid]])
        all_b = np.arange(nb)
        pts[:, 0] = np.interp(all_b, ang_valid, pts_valid[:, 0])
        pts[:, 1] = np.interp(all_b, ang_valid, pts_valid[:, 1])
    for _ in range(4):
        pts = 0.25 * np.roll(pts, -1, axis=0) + 0.5 * pts + 0.25 * np.roll(pts, 1, axis=0)

    diffs = np.diff(np.vstack([pts, pts[:1]]), axis=0)
    seg = np.hypot(diffs[:, 0], diffs[:, 1])
    perim = float(seg.sum())
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    n_rep = max(1, int(round(perim / target_pitch)))

    t_bin = (th + np.pi) / (2.0 * np.pi) * nb
    s = np.interp(t_bin, np.arange(nb + 1), cum)
    v = (s / max(perim, 1e-4)) * n_rep
    x0, x1 = P[:, 0].min(), P[:, 0].max()
    u = 0.02 + 0.96 * (P[:, 0] - x0) / max(x1 - x0, 1e-4)
    return u, v, n_rep, perim


def uv_unwrap_track_belt(ob, track_mat, target_pitch=0.70):
    """Give a track-belt object clean loop UVs in 'UVMap' and assign the tiling polish_track material."""
    me = ob.data
    for ca in list(me.color_attributes):
        me.color_attributes.remove(ca)
    while len(me.uv_layers) > 0:
        me.uv_layers.remove(me.uv_layers[-1])
    me.uv_layers.new(name='UVMap')

    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    uv_lay = bm.loops.layers.uv.verify()

    left_faces, right_faces = [], []
    for f in bm.faces:
        (left_faces if f.calc_center_median().x < 0.0 else right_faces).append(f)

    for side_name, faces in (('L', left_faces), ('R', right_faces)):
        if not faces:
            continue
        vert_ids = sorted({l.vert.index for f in faces for l in f.loops})
        g2l = {vi: idx for idx, vi in enumerate(vert_ids)}
        P = np.array([bm.verts[vi].co[:] for vi in vert_ids], dtype=np.float64)
        u_vert, v_vert, n_rep, perim = compute_belt_uvs(P, target_pitch=target_pitch)
        print(f'Track belt {ob.name} [{side_name}]: perim={perim:.2f}m, repeats={n_rep}, pitch={perim / n_rep:.3f}m')
        for f in faces:
            l_idxs = [g2l[l.vert.index] for l in f.loops]
            vs = [v_vert[k] for k in l_idxs]
            if max(vs) - min(vs) > 0.5 * n_rep:
                vs = [v + n_rep if v < 0.5 * n_rep else v for v in vs]
            for l, k, vv in zip(f.loops, l_idxs, vs):
                l[uv_lay].uv = (float(u_vert[k]), float(vv))

    bm.to_mesh(me)
    bm.free()
    me.materials.clear()
    me.materials.append(track_mat)
    me.polygons.foreach_set('material_index', [0] * len(me.polygons))


def unwrap_and_bake_vehicle(hull_obs, turret_obs, gun_obs, tex_size, samples, seed, muzzle_pos):
    """Join parts temporarily, Smart UV Project into one 2048x2048 layout, bake in Cycles, assign clean PBR material,
    and split back into hull, turret, gun. Separate belt meshes keep their own tiling tread material and loop UVs."""
    belt_obs = [o for o in hull_obs if o.get('is_belt')]
    bake_hull_obs = [o for o in hull_obs if not o.get('is_belt')]

    if belt_obs:
        track_img = build_polish_track_image()
        track_mat = build_polish_track_material(track_img)
        for ob in belt_obs:
            uv_unwrap_track_belt(ob, track_mat)

    hull_paint_obs = [o for o in bake_hull_obs if o.get('role') == ROLE_PAINT]
    szach_spot = find_szachownica_spot(hull_paint_obs or bake_hull_obs)

    bake_img = bpy.data.images.new('polish_camo_albedo', width=tex_size, height=tex_size, alpha=False, float_buffer=False)
    bake_img.colorspace_settings.name = 'sRGB'

    prepare_bake_materials_on_parts(bake_hull_obs, turret_obs, gun_obs, seed, muzzle_pos, szach_spot, bake_img)

    combined = join_objects(bake_hull_obs + turret_obs + gun_obs, '_vehicle_bake')
    me = combined.data

    # Strip any imported vertex colour attributes so Three.js GLTFLoader won't double-multiply COLOR_0
    for ca in list(me.color_attributes):
        me.color_attributes.remove(ca)

    # Create second UV layer `bake_uv` and Smart UV Project the whole vehicle with island_margin=0.01
    bake_uv = me.uv_layers.new(name='bake_uv')
    me.uv_layers.active = bake_uv
    me.uv_layers.active_index = me.uv_layers.find('bake_uv')

    bpy.ops.object.select_all(action='DESELECT')
    combined.select_set(True)
    bpy.context.view_layer.objects.active = combined
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.01, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')

    if '_is_track' in me.attributes:
        me.attributes.remove(me.attributes['_is_track'])

    # Ensure BAKE_TARGET is active in every material slot
    for m in me.materials:
        if m and m.use_nodes:
            tn = m.node_tree.nodes.get('BAKE_TARGET')
            if tn:
                for n in m.node_tree.nodes:
                    n.select = False
                tn.select = True
                m.node_tree.nodes.active = tn

    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.render.bake.target = 'IMAGE_TEXTURES'
    scene.render.bake.margin = 8
    scene.render.bake.margin_type = 'EXTEND'
    scene.render.bake.use_clear = True

    print(f'Baking {tex_size}x{tex_size} Polish camo texture in Cycles ({samples} samples)...')
    bpy.ops.object.bake(type='EMIT')
    bake_img.pack()

    # Keep only the baked UV map (renamed to UVMap) and replace materials with one clean PBR material
    if 'orig_uv' in me.uv_layers:
        me.uv_layers.remove(me.uv_layers['orig_uv'])
    me.uv_layers[0].name = 'UVMap'

    final_mat = bpy.data.materials.new('polish_camo')
    final_mat.use_nodes = True
    f_nodes = final_mat.node_tree.nodes
    f_links = final_mat.node_tree.links
    bsdf = next(n for n in f_nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = 0.75
    bsdf.inputs['Metallic'].default_value = 0.0
    tex_node = f_nodes.new('ShaderNodeTexImage')
    tex_node.image = bake_img
    f_links.new(tex_node.outputs['Color'], bsdf.inputs['Base Color'])

    me.materials.clear()
    me.materials.append(final_mat)
    me.polygons.foreach_set('material_index', [0] * len(me.polygons))

    # Split combined mesh back into hull (0), turret (1), gun (2) using _part_id face attribute
    part_vals = [0] * len(me.polygons)
    me.attributes['_part_id'].data.foreach_get('value', part_vals)
    me.attributes.remove(me.attributes['_part_id'])

    split_out = {}
    for pid, pname in ((0, 'hull'), (1, 'turret'), (2, 'gun')):
        me_p = me.copy()
        me_p.name = pname
        bm = bmesh.new()
        bm.from_mesh(me_p)
        bm.faces.ensure_lookup_table()
        to_del = [f for i, f in enumerate(bm.faces) if part_vals[i] != pid]
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context='FACES')
        loose_verts = [v for v in bm.verts if not v.link_faces]
        if loose_verts:
            bmesh.ops.delete(bm, geom=loose_verts, context='VERTS')
        bm.to_mesh(me_p)
        bm.free()
        me_p.validate(clean_customdata=False)
        ob_p = bpy.data.objects.new(pname, me_p)
        bpy.context.scene.collection.objects.link(ob_p)
        split_out[pname] = ob_p

    bpy.data.objects.remove(combined)
    if belt_obs:
        split_out['hull'] = join_objects([split_out['hull']] + belt_obs, 'hull')
        split_out['hull'].data.uv_layers[0].name = 'UVMap'
    return split_out['hull'], split_out['turret'], split_out['gun'], bake_img


def compute_mean_albedo(obs, bake_img):
    if pt is not None:
        val = pt.mean_albedo(obs)
        if val > 0:
            return val
    px = np.empty(len(bake_img.pixels), dtype=np.float32)
    bake_img.pixels.foreach_get(px)
    rgb = px.reshape(-1, 4)[:, :3]
    lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    lum = lin @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    used = lum[lum > 0.0015]
    return float(used.mean()) if used.size else 0.06


def render_preview_composite(obs, out_path):
    """Render side view + 3/4 RTS view and composite into one 1280x720 PNG at out_path."""
    out_path = os.path.abspath(out_path)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'

    # Exclude tall thin whip antennas above 3.4 m from camera framing so the vehicle fills the frame
    lo, hi = bounds(obs)
    body_hi_y = min(hi.y, 3.45)
    c = Vector(((lo.x + hi.x) * 0.5, body_hi_y * 0.48, (lo.z + hi.z) * 0.5))
    span_z = hi.z - lo.z

    # Temporary Rotate-X +90 wrapper so Blender Z-up camera/sun framing works naturally
    pivot = bpy.data.objects.new('_prev_pivot', None)
    scene.collection.objects.link(pivot)
    for o in obs:
        o.parent = pivot
    pivot.rotation_euler = (math.radians(90), 0, 0)
    # Game (x, y, z) rotated +90 about X -> World (x, -z, y); front (-Z game) -> +Y world!
    wc = Vector((c.x, -c.z, c.y))

    # Matte ground plane under wheels/tracks for 3/4 render
    bpy.ops.mesh.primitive_plane_add(size=40.0, location=(wc.x, wc.y, 0.0))
    ground = bpy.context.active_object
    gmat = bpy.data.materials.new('_ground_mat')
    gmat.use_nodes = True
    gbsdf = next(n for n in gmat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    gbsdf.inputs['Base Color'].default_value = (0.14, 0.145, 0.135, 1.0)
    gbsdf.inputs['Roughness'].default_value = 0.95
    ground.data.materials.append(gmat)

    world = bpy.data.worlds.new('_prev_world')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (0.28, 0.31, 0.34, 1.0)
    bg.inputs[1].default_value = 1.35

    sun = bpy.data.objects.new('_prev_sun', bpy.data.lights.new('_prev_sun', 'SUN'))
    sun.data.energy = 4.2
    sun.data.angle = math.radians(5.0)
    sun.rotation_euler = (math.radians(48), math.radians(10), math.radians(35))
    scene.collection.objects.link(sun)

    fill = bpy.data.objects.new('_prev_fill', bpy.data.lights.new('_prev_fill', 'SUN'))
    fill.data.energy = 1.4
    fill.rotation_euler = (math.radians(65), 0, math.radians(-135))
    scene.collection.objects.link(fill)

    cam = bpy.data.objects.new('_prev_cam', bpy.data.cameras.new('_prev_cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam
    aim = bpy.data.objects.new('_prev_aim', None)
    scene.collection.objects.link(aim)
    track = cam.constraints.new('TRACK_TO')
    track.target = aim
    track.track_axis = 'TRACK_NEGATIVE_Z'
    track.up_axis = 'UP_Y'

    base_tmp = out_path[:-4] if out_path.endswith('.png') else out_path
    side_tmp = base_tmp + '__side_tmp.png'
    qtr_tmp = base_tmp + '__34_tmp.png'

    # 1. Side orthographic view (640 x 720, left panel) — looking at left side (-X), nose pointing left (+Y world)
    ground.hide_render = True
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = span_z * 1.12
    aim.location = (wc.x, wc.y, body_hi_y * 0.52)
    cam.location = (wc.x - 18.0, wc.y, body_hi_y * 0.52)
    sun.rotation_euler = (math.radians(50), 0, math.radians(-70))
    scene.render.resolution_x, scene.render.resolution_y = 640, 720
    scene.render.filepath = side_tmp
    bpy.ops.render.render(write_still=True)

    # 2. 3/4 elevated front-left view (640 x 720, right panel)
    ground.hide_render = False
    cam.data.type = 'PERSP'
    cam.data.lens = 45
    dist = span_z * 1.32
    aim.location = (wc.x, wc.y - 0.15, body_hi_y * 0.44)
    cam.location = (wc.x - dist * 0.78, wc.y + dist * 0.90, body_hi_y * 0.44 + dist * 0.44)
    sun.rotation_euler = (math.radians(48), 0, math.radians(-35))
    scene.render.resolution_x, scene.render.resolution_y = 640, 720
    scene.render.filepath = qtr_tmp
    bpy.ops.render.render(write_still=True)

    # Composite side (left 640x720) + 3/4 (right 640x720) into 1280x720 out_path
    img_s = bpy.data.images.load(side_tmp)
    img_q = bpy.data.images.load(qtr_tmp)
    ps = np.empty(len(img_s.pixels), dtype=np.float32); img_s.pixels.foreach_get(ps)
    pq = np.empty(len(img_q.pixels), dtype=np.float32); img_q.pixels.foreach_get(pq)
    ps = ps.reshape(720, 640, 4)
    pq = pq.reshape(720, 640, 4)
    comp = np.concatenate([ps, pq], axis=1)
    # Subtle 2px divider between panels
    comp[:, 639:641, :3] = 0.12
    comp[:, 639:641, 3] = 1.0

    img_out = bpy.data.images.new('_prev_comp', width=1280, height=720, alpha=True)
    img_out.filepath_raw = out_path
    img_out.file_format = 'PNG'
    img_out.pixels.foreach_set(comp.ravel())
    img_out.save()

    for tmp in (side_tmp, qtr_tmp):
        if os.path.exists(tmp):
            os.remove(tmp)

    for im in (img_s, img_q, img_out):
        bpy.data.images.remove(im)
    for o in obs:
        o.parent = None
    for o in (cam, sun, fill, aim, ground, pivot):
        bpy.data.objects.remove(o)
    print(f'Rendered 1280x720 side + 3/4 preview -> {out_path}')


def export_game_glb(out_base, source_filename, obs, turret_pivot, gun_pivot_hull, albedo):
    """Write <out>.glb (JPEG base colour, Y-up preserved, non-Draco for Three.js loader) and <out>.json."""
    os.makedirs(os.path.dirname(os.path.abspath(out_base)), exist_ok=True)
    hull_ob, turret_ob, gun_ob = (list(obs) + [None, None])[:3]
    obs = [o for o in (hull_ob, turret_ob, gun_ob) if o is not None]
    hull_only = turret_ob is None
    has_gun = gun_ob is not None

    lo, hi = bounds(obs)
    size = hi - lo
    boxes = {}
    for name, o in (('hull', hull_ob), ('turret', turret_ob), ('gun', gun_ob)):
        if o is None:
            continue
        plo, phi = bounds([o])
        boxes[name] = {'min': [round(v, 3) for v in plo], 'max': [round(v, 3) for v in phi]}

    if not hull_only:
        # Move turret and gun vertices to their local pivot origins (same contract as prepare_tank.py)
        turret_ob.data.transform(Matrix.Translation(-turret_pivot))
    if has_gun:
        gun_pivot = gun_pivot_hull - turret_pivot
        glo, _ = bounds([gun_ob])
        muzzle = Vector((0.0, 0.0, glo.z - gun_pivot_hull.z))
        gun_ob.data.transform(Matrix.Translation(-gun_pivot_hull))

    # Purge unused images/materials before exporting so old high-res textures are not bundled
    keep_imgs = {'polish_camo_albedo', 'polish_track_albedo'}
    for im in list(bpy.data.images):
        if im.name not in keep_imgs:
            bpy.data.images.remove(im)
    keep_mats = {'polish_camo', 'polish_track'}
    for m in list(bpy.data.materials):
        if m.name not in keep_mats:
            bpy.data.materials.remove(m)

    glb_path = out_base + '.glb'
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = hull_ob

    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format='GLB',
        use_selection=True,
        export_yup=False,
        export_apply=True,
        export_draco_mesh_compression_enable=False,
        export_attributes=False,
        export_image_format='JPEG',
        export_image_quality=88,
    )

    tris = total_tris(obs)
    info = {
        'source': source_filename,
        'size': [round(size.x, 3), round(size.y, 3), round(size.z, 3)],
    }
    if not hull_only:
        info['turretPivot'] = [round(v, 4) for v in turret_pivot]
    if has_gun:
        info['gunPivot'] = [round(v, 4) for v in gun_pivot]
        info['muzzle'] = [round(v, 4) for v in muzzle]
    info.update({
        'boxes': boxes,
        'triangles': tris,
        'albedo': round(albedo, 4),
    })
    json_path = out_base + '.json'
    with open(json_path, 'w', encoding='utf-8') as f:
        json.dump(info, f, indent=1)

    mb = os.path.getsize(glb_path) / (1024 * 1024)
    print(f'Exported {glb_path} ({mb:.2f} MB, {tris} triangles) + {json_path}')
    print(json.dumps(info, indent=1))
    return info, mb


def process_one(cfg, preset_key=None, tex_size=2048, samples=48, cpu_only=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    dev = use_gpu(cpu_only)
    print(f'\n================ Processing {preset_key or cfg["out"]} (Cycles: {dev}) ================')

    model_path = cfg['model']
    if not os.path.exists(model_path) and cfg.get('fallback_model'):
        model_path = cfg['fallback_model']
    bpy.ops.import_scene.gltf(filepath=model_path)

    bone_heads = flatten_and_clean(preset_key=preset_key)
    if preset_key == 'narew':
        prepare_narew_source(cfg['canister_model'])
    elif preset_key == 'homar':
        prepare_homar_source()
    elif preset_key == 'jelcz':
        prepare_jelcz_source()
    xform = orient_and_scale_with_transform(cfg['forward'], cfg['up'], cfg['length'])

    if preset_key == 'k2':
        hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull = classify_and_decimate_k2(cfg['triangles'])
    elif preset_key == 'borsuk':
        hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull = classify_and_decimate_borsuk(cfg['triangles'])
    elif preset_key == 'rosomak':
        hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull = classify_and_decimate_rosomak(
            cfg['triangles'], bone_heads, xform
        )
    elif preset_key == 'narew':
        hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull = classify_and_decimate_narew(cfg['triangles'])
    elif preset_key == 'krab':
        hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull = classify_and_decimate_krab(cfg['triangles'], xform)
    elif preset_key == 'homar':
        hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull = classify_and_decimate_homar(cfg['triangles'])
    elif preset_key == 'poprad':
        hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull = classify_and_decimate_poprad(cfg['triangles'])
    elif preset_key == 'jelcz':
        hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull = classify_and_decimate_jelcz(
            cfg['triangles'], cfg['tarp_model'], cfg['bows_model']
        )
    elif preset_key == 'rak':
        hull_obs, turret_obs, gun_obs, turret_pivot, gun_pivot_hull = classify_and_decimate_rak(
            cfg['triangles'], cfg['turret_model'], bone_heads, xform
        )
    else:
        # Generic geometric fallback matching prepare_tank.py
        parts = []
        for o in list(meshes()):
            parts += split_loose_safe(o) if tri_count(o) < 45000 else [o]
        lo, hi = bounds(parts)
        size = hi - lo
        barrel = pt.find_barrel(parts, lo.z, size)
        blo, bhi, bc, bd = box(barrel)
        reach = max(max(bd.x, bd.y), 0.12)
        gun_obs = [p for p in parts if p is barrel or (
            max(abs(box(p)[0].x - bc.x), abs(box(p)[1].x - bc.x)) < reach and
            max(abs(box(p)[0].y - bc.y), abs(box(p)[1].y - bc.y)) < reach and
            box(p)[0].z >= blo.z - 0.15 and box(p)[1].z <= bhi.z + 0.05
        )]
        deck_y = pt.deck_height(parts, size)
        shell = pt.find_shell([p for p in parts if p not in gun_obs], deck_y, size)
        slo, shi, sc, _ = box(shell)
        turret_obs = [p for p in parts if p not in gun_obs and (p is shell or (
            slo.x - 0.12 <= box(p)[2].x <= shi.x + 0.12 and
            slo.z - 0.12 <= box(p)[2].z <= shi.z + 0.12 and
            box(p)[0].y >= slo.y - 0.03
        ))]
        hull_obs = [p for p in parts if p not in gun_obs and p not in turret_obs]
        for o in hull_obs + turret_obs + gun_obs:
            o['role'] = ROLE_PAINT
        tot = total_tris(hull_obs + turret_obs + gun_obs)
        if tot > cfg['triangles']:
            for o in hull_obs + turret_obs:
                decimate_symmetric(o, max(20, int(cfg['triangles'] * tri_count(o) / tot)))
        turret_pivot = Vector((0.0, slo.y, sc.z))
        gun_pivot_hull = Vector((bc.x, bc.y, bhi.z))

    # Final safety budget check across all parts
    cur_total = total_tris(hull_obs + turret_obs + gun_obs)
    print(f'Post-decimation triangles: {cur_total} (budget <= {cfg["triangles"]})')
    if cur_total > cfg['triangles']:
        excess_ratio = (cfg['triangles'] - 200) / cur_total
        for o in sorted(hull_obs + turret_obs, key=tri_count, reverse=True):
            if total_tris(hull_obs + turret_obs + gun_obs) <= cfg['triangles']:
                break
            decimate_symmetric(o, max(50, int(tri_count(o) * excess_ratio)))
        print(f'Trimmed triangles to budget: {total_tris(hull_obs + turret_obs + gun_obs)}')

    glo, ghi = bounds(gun_obs)
    muzzle_world = Vector(((glo.x + ghi.x) * 0.5, (glo.y + ghi.y) * 0.5, glo.z))
    if not gun_obs:
        muzzle_world = Vector((0.0, 0.0, -500.0))   # no barrel: keep the muzzle darkening far away from the body

    hull_ob, turret_ob, gun_ob, bake_img = unwrap_and_bake_vehicle(
        hull_obs, turret_obs, gun_obs,
        tex_size=tex_size, samples=samples, seed=cfg.get('seed', 101), muzzle_pos=muzzle_world,
    )
    obs = [hull_ob, turret_ob, gun_ob]
    if not turret_obs or not gun_obs:
        # hull-only model (Narew) or hull + turret without a gun (Homar): throw away the empty objects
        if not turret_obs:
            obs.remove(turret_ob)
            bpy.data.objects.remove(turret_ob)
        if not gun_obs:
            obs.remove(gun_ob)
            bpy.data.objects.remove(gun_ob)
    albedo = compute_mean_albedo(obs, bake_img)

    if cfg.get('preview'):
        render_preview_composite(obs, cfg['preview'])

    src_label = os.path.basename(model_path)
    if cfg.get('turret_model'):
        src_label = f"{src_label} + {os.path.basename(cfg['turret_model'])}"
    export_game_glb(cfg['out'], src_label, obs, turret_pivot, gun_pivot_hull, albedo)


def parse_args():
    ap = argparse.ArgumentParser()
    ap.add_argument('model', nargs='?', default=None)
    ap.add_argument('--preset', choices=['k2', 'borsuk', 'rosomak', 'narew', 'krab', 'homar', 'poprad', 'jelcz', 'rak', 'all'], default=None)
    ap.add_argument('--out', default=None)
    ap.add_argument('--preview', default=None)
    ap.add_argument('--length', type=float, default=7.6)
    ap.add_argument('--forward', default='-y')
    ap.add_argument('--up', default='z')
    ap.add_argument('--triangles', type=int, default=40000)
    ap.add_argument('--tex', type=int, default=2048)
    ap.add_argument('--samples', type=int, default=48)
    ap.add_argument('--cpu', action='store_true')
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    return ap.parse_args(argv)


def main():
    a = parse_args()
    if a.preset == 'all' or (a.preset is None and a.model is None):
        for key in ('k2', 'rosomak', 'borsuk'):
            process_one(PRESETS[key], preset_key=key, tex_size=a.tex, samples=a.samples, cpu_only=a.cpu)
    elif a.preset is not None:
        process_one(PRESETS[a.preset], preset_key=a.preset, tex_size=a.tex, samples=a.samples, cpu_only=a.cpu)
    else:
        if not a.out:
            raise SystemExit('--out is required when passing a custom model path')
        cfg = {
            'model': a.model,
            'out': a.out,
            'preview': a.preview,
            'length': a.length,
            'forward': a.forward,
            'up': a.up,
            'triangles': a.triangles,
            'seed': 101,
        }
        process_one(cfg, preset_key=None, tex_size=a.tex, samples=a.samples, cpu_only=a.cpu)


if __name__ == '__main__':
    main()
