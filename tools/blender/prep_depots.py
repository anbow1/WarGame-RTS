"""Prepare public/models/rts/depot_ammo.{glb,json} and depot_fuel.{glb,json} from downloaded models.

    blender -b --python tools/blender/prep_depots.py -- --preview-dir tools/blender/out

Outputs in public/models/rts/:
  - depot_ammo.glb (+ .json): ~12 x 8 m ammo dump built from military_supply_crate.glb,
    with two top-level nodes `intact` (3-4 stacks + ground crates) and `destroyed`
    (scattered, tilted, charred crates, some removed).
  - depot_fuel.glb (+ .json): ~15 x 10 m fuel dump built from the horizontal tank berm
    of arctic_fuel_depot__intact_and_destroyed.glb (winter white snow/camo recoloured to
    woodland green/earth for Polish summer) plus rows of korean_military_drum_barrel.glb,
    with two top-level nodes `intact` and `destroyed`.
  - Both: metres, +Y up, standing on y = 0, centred on X/Z, diffuse textures capped at
    1024 px JPEG, non-diffuse maps stripped, < 15k triangles and < 2 MB per file.
"""
import argparse
import json
import math
import os
import random
import sys

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slim_vehicle as sv  # noqa: E402

CRATE_SRC = 'tools/blender/external/downloads/military_supply_crate.glb'
BARREL_SRC = 'tools/blender/external/downloads/korean_military_drum_barrel.glb'
ARCTIC_SRC = 'tools/blender/external/downloads/arctic_fuel_depot__intact_and_destroyed.glb'
DEFAULT_OUT_DIR = 'public/models/rts'


def args_of():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out-dir', default=DEFAULT_OUT_DIR)
    ap.add_argument('--preview-dir', default=None)
    ap.add_argument('--tex', type=int, default=1024)
    return ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])


def simplify_materials(obs, roughness=0.85, specular=0.3):
    """Keep only Base Color image + matte Principled BSDF, purging normal/roughness/metallic maps."""
    seen = set()
    for ob in obs:
        for mat in ob.data.materials:
            if mat is None or mat.name in seen:
                continue
            seen.add(mat.name)
            img = sv.base_image(mat)
            col = (0.5, 0.5, 0.5, 1.0)
            if mat.use_nodes:
                bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
                if bsdf is not None and not bsdf.inputs['Base Color'].links:
                    col = tuple(bsdf.inputs['Base Color'].default_value)
            mat.use_nodes = True
            nt = mat.node_tree
            nt.nodes.clear()
            out = nt.nodes.new('ShaderNodeOutputMaterial')
            bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
            bsdf.inputs['Metallic'].default_value = 0.0
            bsdf.inputs['Roughness'].default_value = roughness
            if 'Specular IOR Level' in bsdf.inputs:
                bsdf.inputs['Specular IOR Level'].default_value = specular
            nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
            if img is not None:
                tex = nt.nodes.new('ShaderNodeTexImage')
                tex.image = img
                tex.extension = 'REPEAT'
                nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
            else:
                bsdf.inputs['Base Color'].default_value = col
            mat.blend_method = 'OPAQUE'


def purge_unused_images(obs):
    used_imgs = set()
    for ob in obs:
        for mat in ob.data.materials:
            if mat and mat.use_nodes:
                for n in mat.node_tree.nodes:
                    if n.type == 'TEX_IMAGE' and n.image is not None:
                        used_imgs.add(n.image.name)
    for img in list(bpy.data.images):
        if img.name not in used_imgs:
            bpy.data.images.remove(img)


def make_charred_material(ob, suffix='_charred', darken=0.35):
    """Clone object's materials with darkened/soot-stained copies of their diffuse images."""
    new_mats = []
    for mat in ob.data.materials:
        if mat is None:
            new_mats.append(None)
            continue
        cm = mat.copy()
        cm.name = mat.name + suffix
        img = sv.base_image(cm)
        if img is not None:
            cimg = img.copy()
            cimg.name = img.name + suffix
            if not cimg.has_data:
                cimg.update()
            px = np.empty(len(cimg.pixels), dtype=np.float32)
            cimg.pixels.foreach_get(px)
            rgba = px.reshape(-1, 4)
            # Darken and desaturate toward soot/ash brown-charcoal (in sRGB pixel buffer)
            rgb = rgba[:, :3]
            grey = rgb.mean(axis=1, keepdims=True)
            charred = (rgb * 0.45 + grey * 0.55) * darken
            rgba[:, :3] = np.clip(charred, 0.0, 1.0)
            cimg.pixels.foreach_set(px)
            cimg.update()
            cimg.pack()
            for n in cm.node_tree.nodes:
                if n.type == 'TEX_IMAGE':
                    n.image = cimg
        else:
            bsdf = next((n for n in cm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if bsdf is not None:
                c = bsdf.inputs['Base Color'].default_value
                bsdf.inputs['Base Color'].default_value = (c[0] * darken * darken, c[1] * darken * darken, c[2] * darken * darken, c[3])
        new_mats.append(cm)
    ob.data.materials.clear()
    for m in new_mats:
        ob.data.materials.append(m)


def recolour_arctic_summer(img):
    """Recolour winter white snow/camo and pale arctic ground into Polish summer woodland/earth tones (sRGB)."""
    if not img.has_data:
        img.update()
    px = np.empty(len(img.pixels), dtype=np.float32)
    img.pixels.foreach_get(px)
    rgba = px.reshape(-1, 4)
    rgb = rgba[:, :3]
    mx = rgb.max(axis=1)
    mn = rgb.min(axis=1)
    sat = np.where(mx > 1e-6, (mx - mn) / np.maximum(mx, 1e-6), 0.0)
    lum = 0.2126 * rgb[:, 0] + 0.7152 * rgb[:, 1] + 0.0722 * rgb[:, 2]

    # 1. White / pale-grey winter camo & snow patches (sRGB) -> woodland olive-green
    snow = (lum > 0.40) & (sat < 0.22)
    if np.any(snow):
        v = np.clip((lum[snow] - 0.40) / 0.60, 0.0, 1.0)
        rgb[snow, 0] = 0.22 + 0.08 * v
        rgb[snow, 1] = 0.29 + 0.09 * v
        rgb[snow, 2] = 0.14 + 0.05 * v

    # 2. Pale sandy-beige berm/earth -> warm summer earth-olive
    sand = (~snow) & (lum > 0.35) & (rgb[:, 0] > rgb[:, 2] * 1.12) & (sat < 0.45)
    if np.any(sand):
        rgb[sand, 0] *= 0.80
        rgb[sand, 1] *= 0.86
        rgb[sand, 2] *= 0.72

    rgba[:, :3] = np.clip(rgb, 0.0, 1.0)
    img.pixels.foreach_set(px)
    img.update()
    img.pack()


def clone_mesh_obj(src_ob, name):
    ob = src_ob.copy()
    ob.data = src_ob.data.copy()
    ob.name = name
    bpy.context.scene.collection.objects.link(ob)
    return ob


def place_copy(proto, name, loc, rot_xyz=(0.0, 0.0, 0.0), scale=(1.0, 1.0, 1.0)):
    """Place a duplicate of `proto` (already in game frame: +Y up, resting on y=0) at `loc` with Euler `rot_xyz`."""
    ob = clone_mesh_obj(proto, name)
    m = Matrix.Translation(Vector(loc)) @ Euler(rot_xyz, 'YXZ').to_matrix().to_4x4() @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    ob.data.transform(m)
    return ob


def normalize_proto_game(ob, target_size_xyz):
    """Orient/scale a prototype object to game frame (+Y up, centred X/Z, min Y = 0) with exact `target_size_xyz`."""
    # Source is Blender Z-up; rotate -90 deg about X so Blender Z -> game +Y
    ob.data.transform(Matrix.Rotation(math.radians(-90), 4, 'X'))
    lo, hi = sv.bounds([ob])
    cur = hi - lo
    # Ensure longest horizontal axis is along X
    if cur.z > cur.x:
        ob.data.transform(Matrix.Rotation(math.radians(90), 4, 'Y'))
        lo, hi = sv.bounds([ob])
        cur = hi - lo
    sx = target_size_xyz[0] / max(cur.x, 1e-6)
    sy = target_size_xyz[1] / max(cur.y, 1e-6)
    sz = target_size_xyz[2] / max(cur.z, 1e-6)
    cen = Vector(((lo.x + hi.x) / 2, lo.y, (lo.z + hi.z) / 2))
    ob.data.transform(Matrix.Diagonal((sx, sy, sz, 1.0)) @ Matrix.Translation(-cen))


def centre_xz_ground_y(obs):
    """Centre a group of game-frame objects on X/Z and stand on y = 0."""
    lo, hi = sv.bounds(obs)
    shift = Vector((-(lo.x + hi.x) / 2, -lo.y, -(lo.z + hi.z) / 2))
    for ob in obs:
        ob.data.transform(Matrix.Translation(shift))


def write_sidecar(out_stem, source_names, intact_ob, destroyed_ob):
    ilo, ihi = sv.bounds([intact_ob])
    dlo, dhi = sv.bounds([destroyed_ob])
    isize = ihi - ilo
    dsize = dhi - dlo
    albedo = sv.mean_albedo([intact_ob])
    info = {
        'source': source_names,
        'size': [round(v, 3) for v in isize],
        'destroyedSize': [round(v, 3) for v in dsize],
        'triangles': sv.tris(intact_ob) + sv.tris(destroyed_ob),
        'intactTriangles': sv.tris(intact_ob),
        'destroyedTriangles': sv.tris(destroyed_ob),
        'albedo': round(albedo, 4),
    }
    with open(out_stem + '.json', 'w', encoding='utf-8') as f:
        json.dump(info, f, indent=1)
    return info


def preview_two(intact_ob, destroyed_ob, pdir, stem):
    os.makedirs(pdir, exist_ok=True)
    destroyed_ob.hide_render = True
    sv.render_views([intact_ob], os.path.join(pdir, f'{stem}_intact'), views=('side', 'q', 'top'))
    destroyed_ob.hide_render = False
    intact_ob.hide_render = True
    sv.render_views([destroyed_ob], os.path.join(pdir, f'{stem}_destroyed'), views=('side', 'q', 'top'))
    intact_ob.hide_render = False


def build_ammo_depot(out_dir, preview_dir, tex_limit):
    obs = sv.load(os.path.abspath(CRATE_SRC))
    proto = sv.join(obs, '_crate_proto')
    sv.decimate(proto, 190)
    simplify_materials([proto], roughness=0.88, specular=0.25)

    # Crate size: 2.0 m long (X), 0.44 m tall (Y), 0.72 m wide (Z) -> reads clearly from RTS cam
    cw, ch, cd = 2.0, 0.44, 0.72
    normalize_proto_game(proto, (cw, ch, cd))

    rng = random.Random(4201)
    intact_parts = []
    idx = 0

    def add_stack(cx, cz, base_yaw, cols, rows, layers):
        nonlocal idx
        for ly in range(layers):
            for r in range(rows):
                for c in range(cols):
                    if ly == layers - 1 and layers >= 3 and rng.random() < 0.35:
                        continue
                    lx = (c - (cols - 1) / 2) * (cw + 0.08) + rng.uniform(-0.04, 0.04)
                    lz = (r - (rows - 1) / 2) * (cd + 0.08) + rng.uniform(-0.04, 0.04)
                    wx = cx + lx * math.cos(base_yaw) + lz * math.sin(base_yaw)
                    wz = cz - lx * math.sin(base_yaw) + lz * math.cos(base_yaw)
                    wy = ly * ch
                    yaw = base_yaw + rng.uniform(-0.05, 0.05)
                    intact_parts.append(place_copy(proto, f'c_{idx}', (wx, wy, wz), (0.0, yaw, 0.0)))
                    idx += 1

    # 4 stacks across ~12 x 8 m footprint + loose ground crates (total ~36 intact crates)
    add_stack(-3.2, -1.8, 0.06, cols=2, rows=2, layers=3)
    add_stack(2.8, -1.7, -0.05, cols=2, rows=2, layers=2)
    add_stack(-2.8, 2.0, -0.04, cols=2, rows=2, layers=3)
    add_stack(3.0, 2.1, 0.08, cols=2, rows=2, layers=2)

    # Loose crates on the ground between stacks
    loose_spots = [
        (0.0, -2.5, 0.4), (0.2, -0.2, -0.25), (-0.4, 1.4, 0.15),
        (5.1, 0.3, 1.45), (-5.2, 0.1, 1.5), (0.3, 3.1, -0.1),
    ]
    for lx, lz, lyaw in loose_spots:
        intact_parts.append(place_copy(proto, f'c_{idx}', (lx, 0.0, lz), (0.0, lyaw, 0.0)))
        idx += 1

    # Destroyed variant: fewer crates, scattered, tilted, charred
    charred_proto = clone_mesh_obj(proto, '_crate_charred')
    make_charred_material(charred_proto, '_ammo_charred', darken=0.35)
    destroyed_parts = []
    for k in range(20):
        ang = rng.uniform(0, math.tau)
        rad = rng.uniform(0.6, 5.2)
        dx = math.cos(ang) * rad * 1.15
        dz = math.sin(ang) * rad * 0.8
        yaw = rng.uniform(0, math.tau)
        pitch = rng.uniform(-0.45, 0.45) if k % 3 != 0 else rng.uniform(-0.15, 0.15)
        roll = rng.uniform(-0.55, 0.55)
        ob = place_copy(charred_proto, f'dc_{k}', (dx, 0.0, dz), (pitch, yaw, roll))
        # Clamp lowest vertex to y = 0 (or slightly embedded -0.04 for tilted debris)
        blo, _ = sv.bounds([ob])
        ob.data.transform(Matrix.Translation(Vector((0.0, -blo.y - 0.02, 0.0))))
        destroyed_parts.append(ob)

    sv.remove(proto)
    sv.remove(charred_proto)

    intact_ob = sv.join(intact_parts, 'intact')
    destroyed_ob = sv.join(destroyed_parts, 'destroyed')
    # Centre on intact X/Z and keep destroyed aligned to same origin, standing on y=0
    ilo, ihi = sv.bounds([intact_ob])
    cx = (ilo.x + ihi.x) / 2
    cz = (ilo.z + ihi.z) / 2
    intact_ob.data.transform(Matrix.Translation(Vector((-cx, -ilo.y, -cz))))
    dlo, _ = sv.bounds([destroyed_ob])
    destroyed_ob.data.transform(Matrix.Translation(Vector((-cx, -dlo.y, -cz))))

    sv.downscale_textures(tex_limit)
    purge_unused_images([intact_ob, destroyed_ob])

    out_stem = os.path.abspath(os.path.join(out_dir, 'depot_ammo'))
    os.makedirs(os.path.dirname(out_stem), exist_ok=True)
    sv.export(out_stem + '.glb', [intact_ob, destroyed_ob])
    info = write_sidecar(out_stem, os.path.basename(CRATE_SRC), intact_ob, destroyed_ob)
    print('depot_ammo:', json.dumps(info, indent=1))

    if preview_dir:
        preview_two(intact_ob, destroyed_ob, os.path.abspath(preview_dir), 'depot_ammo')


def keep_parent_meshes(obs, pnames, target_names):
    return [o for o in obs if pnames[o] in target_names]


def drop_far_outliers(ob, max_dist_from_median=22.0):
    """Remove tiny detached signposts far outside the main berm."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    if not bm.verts:
        bm.free()
        return
    xs = np.array([v.co.x for v in bm.verts])
    ys = np.array([v.co.y for v in bm.verts])
    mx, my = float(np.median(xs)), float(np.median(ys))
    # Compute face centroids and drop faces far from main berm
    bad = [f for f in bm.faces if math.hypot(f.calc_center_median().x - mx, f.calc_center_median().y - my) > max_dist_from_median]
    if bad:
        bmesh.ops.delete(bm, geom=bad, context='FACES')
        loose = [v for v in bm.verts if not v.link_faces]
        bmesh.ops.delete(bm, geom=loose, context='VERTS')
        bm.to_mesh(ob.data)
    bm.free()


def build_fuel_depot(out_dir, preview_dir, tex_limit):
    # 1. Load Arctic fuel depot and extract b_rgs_16 (intact) & b_rgs_ruin_17 (destroyed)
    obs = sv.load(os.path.abspath(ARCTIC_SRC))
    # Re-load with parent names preserved by reading before clearing? sv.load clears parents!
    # So load directly here to capture parent names first.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(ARCTIC_SRC))
    bpy.context.view_layer.update()
    raw_obs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    pnames = {o: (o.parent.name if o.parent else '') for o in raw_obs}
    for o in raw_obs:
        m = o.matrix_world.copy()
        o.parent = None
        o.data.transform(m)
        o.matrix_world = Matrix.Identity(4)
    for o in list(bpy.context.scene.objects):
        if o.type != 'MESH':
            bpy.data.objects.remove(o)

    intact_tank_obs = keep_parent_meshes(raw_obs, pnames, {'b_rgs_16'})
    ruin_tank_obs = keep_parent_meshes(raw_obs, pnames, {'b_rgs_ruin_17'})
    keep_set = set(intact_tank_obs + ruin_tank_obs)
    for o in raw_obs:
        if o not in keep_set:
            sv.remove(o)

    rgs_intact = sv.join(intact_tank_obs, '_rgs_intact')
    rgs_ruin = sv.join(ruin_tank_obs, '_rgs_ruin')
    # b_rgs_ruin_17 maps its diffuse texture via UVMap.001; collapse both to a single 'UVMap'
    if 'UVMap.001' in rgs_ruin.data.uv_layers:
        if 'UVMap' in rgs_ruin.data.uv_layers:
            rgs_ruin.data.uv_layers.remove(rgs_ruin.data.uv_layers['UVMap'])
        rgs_ruin.data.uv_layers['UVMap.001'].name = 'UVMap'
    if 'UVMap.001' in rgs_intact.data.uv_layers:
        rgs_intact.data.uv_layers.remove(rgs_intact.data.uv_layers['UVMap.001'])
    drop_far_outliers(rgs_intact, 20.5)
    drop_far_outliers(rgs_ruin, 20.5)

    sv.decimate(rgs_intact, 2500)
    sv.decimate(rgs_ruin, 2500)
    simplify_materials([rgs_intact, rgs_ruin], roughness=0.88, specular=0.25)

    # Recolour snow / winter camo to summer woodland olive & earth
    recoloured = set()
    for ob in (rgs_intact, rgs_ruin):
        for mat in ob.data.materials:
            img = sv.base_image(mat)
            if img is not None and img.name not in recoloured:
                recoloured.add(img.name)
                recolour_arctic_summer(img)

    # Transform Arctic parts from Blender Z-up to game Y-up
    for ob in (rgs_intact, rgs_ruin):
        ob.data.transform(Matrix.Rotation(math.radians(-90), 4, 'X'))
    # Shift ruin back onto intact local frame (Arctic source shifts ruins by +640 X)
    ilo, ihi = sv.bounds([rgs_intact])
    rlo, rhi = sv.bounds([rgs_ruin])
    icx, icz = (ilo.x + ihi.x) / 2, (ilo.z + ihi.z) / 2
    rcx, rcz = (rlo.x + rhi.x) / 2, (rlo.z + rhi.z) / 2
    rgs_intact.data.transform(Matrix.Translation(Vector((-icx, -ilo.y, -icz))))
    rgs_ruin.data.transform(Matrix.Translation(Vector((-rcx, -rlo.y, -rcz))))

    # Scale horizontal tank berm to ~12.8 m x 6.8 m and place at z = -1.7 m (back of the ~15 x 10 m depot)
    ilo, ihi = sv.bounds([rgs_intact])
    cur_x = ihi.x - ilo.x
    cur_z = ihi.z - ilo.z
    sx = 12.8 / max(cur_x, 1e-6)
    sz = 6.8 / max(cur_z, 1e-6)
    sy = (sx + sz) * 0.5
    for ob in (rgs_intact, rgs_ruin):
        ob.data.transform(Matrix.Translation(Vector((0.0, 0.0, -1.7))) @ Matrix.Diagonal((sx, sy, sz, 1.0)))

    # 2. Append drum barrel from korean_military_drum_barrel.glb (without wiping scene)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(BARREL_SRC))
    bpy.context.view_layer.update()
    barrel_new = [o for o in bpy.data.objects if o not in before]
    barrel_meshes = [o for o in barrel_new if o.type == 'MESH']
    for o in barrel_meshes:
        m = o.matrix_world.copy()
        o.parent = None
        o.data.transform(m)
        o.matrix_world = Matrix.Identity(4)
    for o in barrel_new:
        if o.type != 'MESH':
            bpy.data.objects.remove(o)

    barrel_proto = sv.join(barrel_meshes, '_barrel_proto')
    sv.decimate(barrel_proto, 150)
    simplify_materials([barrel_proto], roughness=0.75, specular=0.35)
    # Real military fuel drum: ~0.62 m diameter, ~0.95 m tall
    normalize_proto_game(barrel_proto, (0.62, 0.95, 0.62))

    rng = random.Random(7302)
    intact_barrels = []
    # Two rows of drums in front (z = +2.2 .. +4.3 m) + a small cluster on the right flank
    bidx = 0
    for row_z in (2.3, 3.15, 4.0):
        for col_i in range(7):
            bx = -5.2 + col_i * 0.85 + rng.uniform(-0.04, 0.04)
            bz = row_z + rng.uniform(-0.04, 0.04)
            intact_barrels.append(place_copy(barrel_proto, f'b_{bidx}', (bx, 0.0, bz), (0.0, rng.uniform(0, math.tau), 0.0)))
            bidx += 1
    # Side row on +X flank (stacked 2 high on a couple)
    for row_z in (-2.5, -1.6, -0.7, 2.5, 3.4):
        for bx in (6.4, 7.15):
            if rng.random() < 0.25:
                continue
            intact_barrels.append(place_copy(barrel_proto, f'b_{bidx}', (bx, 0.0, row_z), (0.0, rng.uniform(0, math.tau), 0.0)))
            bidx += 1

    # Destroyed barrels: charred, toppled on their sides, scattered
    charred_barrel = clone_mesh_obj(barrel_proto, '_barrel_charred')
    make_charred_material(charred_barrel, '_fuel_charred', darken=0.35)
    destroyed_barrels = []
    for k in range(18):
        if k < 12:
            bx = rng.uniform(-6.2, 4.8)
            bz = rng.uniform(2.5, 4.6)
        else:
            bx = rng.uniform(6.6, 7.5)
            bz = rng.uniform(-3.0, 3.8)
        pitch = math.pi / 2 + rng.uniform(-0.15, 0.15) if k % 4 != 0 else rng.uniform(-0.35, 0.35)
        yaw = rng.uniform(0, math.tau)
        roll = rng.uniform(-0.2, 0.2)
        ob = place_copy(charred_barrel, f'db_{k}', (bx, 0.0, bz), (pitch, yaw, roll))
        blo, _ = sv.bounds([ob])
        ob.data.transform(Matrix.Translation(Vector((0.0, -blo.y - 0.02, 0.0))))
        destroyed_barrels.append(ob)

    sv.remove(barrel_proto)
    sv.remove(charred_barrel)

    intact_ob = sv.join([rgs_intact] + intact_barrels, 'intact')
    destroyed_ob = sv.join([rgs_ruin] + destroyed_barrels, 'destroyed')

    # Centre X/Z on intact footprint, stand both on y = 0
    ilo, ihi = sv.bounds([intact_ob])
    cx = (ilo.x + ihi.x) / 2
    cz = (ilo.z + ihi.z) / 2
    intact_ob.data.transform(Matrix.Translation(Vector((-cx, -ilo.y, -cz))))
    dlo, _ = sv.bounds([destroyed_ob])
    destroyed_ob.data.transform(Matrix.Translation(Vector((-cx, -dlo.y, -cz))))

    sv.downscale_textures(tex_limit)
    purge_unused_images([intact_ob, destroyed_ob])

    out_stem = os.path.abspath(os.path.join(out_dir, 'depot_fuel'))
    os.makedirs(os.path.dirname(out_stem), exist_ok=True)
    sv.export(out_stem + '.glb', [intact_ob, destroyed_ob])
    info = write_sidecar(
        out_stem,
        f'{os.path.basename(ARCTIC_SRC)} + {os.path.basename(BARREL_SRC)}',
        intact_ob,
        destroyed_ob,
    )
    print('depot_fuel:', json.dumps(info, indent=1))

    if preview_dir:
        preview_two(intact_ob, destroyed_ob, os.path.abspath(preview_dir), 'depot_fuel')


def run():
    a = args_of()
    build_ammo_depot(a.out_dir, a.preview_dir, a.tex)
    build_fuel_depot(a.out_dir, a.preview_dir, a.tex)


if __name__ == '__main__':
    run()
