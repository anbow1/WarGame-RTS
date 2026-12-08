"""Slims three downloaded drone models into the RTS game's GLBs and JSON sidecars.

    blender -b --python tools/blender/slim_drones.py -- orlan  --src tools/blender/external/downloads/orlan-10.glb    --out public/models/rts/drone_orlan  --preview-dir tools/blender/out
    blender -b --python tools/blender/slim_drones.py -- fpv    --src tools/blender/external/downloads/fpv_drone.glb   --out public/models/rts/drone_fpv    --preview-dir tools/blender/out
    blender -b --python tools/blender/slim_drones.py -- lancet --src tools/blender/external/downloads/zala_lancet.glb --out public/models/rts/drone_lancet --preview-dir tools/blender/out

Recipes:
  orlan   Russian Orlan-10 fixed-wing recon UAV, wingspan 3.1 m, <= 3000 tris, textures <= 512 px.
  fpv     FPV strike quadcopter, ~0.25 m across, <= 2000 tris, plain material colours (drops 20 textures).
  lancet  ZALA Lancet loitering munition, length 1.65 m, <= 3000 tris, keeps material colours (untextured).

Contract: metres, +Y up, nose toward -Z, centred on the origin (0, 0, 0), single mesh per GLB (no Draco),
writes <out>.glb and <out>.json sidecar (source, size, triangles, albedo).
"""
import argparse
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector


def args_of():
    ap = argparse.ArgumentParser()
    ap.add_argument('recipe', choices=['orlan', 'fpv', 'lancet'])
    ap.add_argument('--src', required=True)
    ap.add_argument('--out', required=True, help='output path without extension')
    ap.add_argument('--preview-dir', default=None)
    return ap.parse_args(sys.argv[sys.argv.index('--') + 1:])


# ----------------------------------------------------------------------------- helpers

def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def bounds(obs):
    lo = Vector((1e9, 1e9, 1e9))
    hi = -lo
    for ob in obs:
        for v in ob.data.vertices:
            lo = Vector(map(min, lo, v.co))
            hi = Vector(map(max, hi, v.co))
    return lo, hi


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))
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
        if o.type != 'MESH':
            bpy.data.objects.remove(o)
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)
    return obs


def join(obs, name):
    obs = [o for o in obs if o is not None]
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


def decimate(ob, budget):
    t = tris(ob)
    if budget is None or t <= budget:
        return
    mod = ob.modifiers.new('decimate', 'DECIMATE')
    mod.ratio = max(0.002, budget / t)
    mod.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=mod.name)


def to_game_centred(forward, up, target_size, axis, obs):
    """Model frame -> game frame (+X right, +Y up, nose -Z), scaled by `axis` ('x' | 'z' | 'xz'), centred on (0,0,0)."""
    f, u = Vector(forward), Vector(up)
    r = f.cross(u)
    rot = Matrix((r, u, -f)).to_4x4()
    for ob in obs:
        ob.data.transform(rot)
    lo, hi = bounds(obs)
    sz = hi - lo
    if axis == 'x':
        span = sz.x
    elif axis == 'z':
        span = sz.z
    else:
        span = max(sz.x, sz.z)
    s = target_size / span
    centre = (lo + hi) / 2
    for ob in obs:
        ob.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation(-centre))
    print(f'scale x{s:.5f}')
    return s


def downscale_textures(max_size):
    for img in bpy.data.images:
        if img.source != 'FILE':
            continue
        if not img.has_data:
            img.update()
        if not img.has_data:
            continue
        w, h = img.size
        if max(w, h) > max_size:
            k = max_size / max(w, h)
            img.scale(max(1, round(w * k)), max(1, round(h * k)))
            img.pack()


def base_image(mat):
    if mat is None or not mat.use_nodes:
        return None
    bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf is None or not bsdf.inputs['Base Color'].links:
        return None
    node = bsdf.inputs['Base Color'].links[0].from_node
    while node is not None and node.type != 'TEX_IMAGE':
        links = [l for i in node.inputs for l in i.links]
        node = links[0].from_node if links else None
    return node.image if node is not None and node.image is not None and node.image.size[0] > 0 else None


def srgb_to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((np.maximum(c, 0.0) + 0.055) / 1.055) ** 2.4)


def flatten_materials_to_plain(obs):
    """Replace textured PBR graphs on `obs` with plain material Base Color / Roughness / Metallic and drop images."""
    seen = set()
    for o in obs:
        for mat in o.data.materials:
            if mat is None or mat.name in seen:
                continue
            seen.add(mat.name)
            if not mat.use_nodes:
                continue
            bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if bsdf is None:
                continue
            img = base_image(mat)
            col = list(bsdf.inputs['Base Color'].default_value)
            if img is not None:
                px = np.empty(len(img.pixels), dtype=np.float32)
                img.pixels.foreach_get(px)
                rgba = px.reshape(-1, 4)
                rgb = rgba[:, :3]
                # ignore pure black UV padding pixels when sampling representative colour
                used = rgb[rgb.max(axis=1) > 0.02]
                sample = used if len(used) > 0 else rgb
                srgb_mean = sample.mean(axis=0)
                lin = srgb_to_linear(srgb_mean)
                col = [float(lin[0]), float(lin[1]), float(lin[2]), 1.0]
            # Preserve clean matte/satin defaults per material role
            rough = 0.65
            metal = 0.15
            if 'motor' in mat.name.lower():
                rough, metal = 0.4, 0.7
            elif 'rotor' in mat.name.lower():
                rough, metal = 0.55, 0.1
            elif 'frame' in mat.name.lower():
                rough, metal = 0.6, 0.15
            nodes = mat.node_tree.nodes
            links = mat.node_tree.links
            links.clear()
            for n in list(nodes):
                if n.type not in ('BSDF_PRINCIPLED', 'OUTPUT_MATERIAL'):
                    nodes.remove(n)
            out_node = next((n for n in nodes if n.type == 'OUTPUT_MATERIAL'), None)
            if out_node is None:
                out_node = nodes.new('ShaderNodeOutputMaterial')
            links.new(bsdf.outputs['BSDF'], out_node.inputs['Surface'])
            bsdf.inputs['Base Color'].default_value = col
            bsdf.inputs['Roughness'].default_value = rough
            bsdf.inputs['Metallic'].default_value = metal
    for img in list(bpy.data.images):
        bpy.data.images.remove(img)


def mean_albedo(obs):
    weight, total = 0.0, 0.0
    for o in obs:
        for slot, mat in enumerate(o.data.materials):
            t = sum(len(f.vertices) - 2 for f in o.data.polygons if f.material_index == slot)
            if t == 0:
                continue
            img = base_image(mat)
            if img is None:
                bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if mat and mat.use_nodes else None
                if bsdf is None:
                    continue
                c = bsdf.inputs['Base Color'].default_value
                lum = float(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
                if lum <= 0.0015:
                    continue
                weight += t
                total += t * lum
                continue
            px = np.empty(len(img.pixels), dtype=np.float32)
            img.pixels.foreach_get(px)
            rgb = px.reshape(-1, 4)[:, :3]
            lin = srgb_to_linear(rgb)
            lum_all = lin @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
            used = lum_all[lum_all > 0.0015]
            lum = float(used.mean()) if used.size else 0.0
            weight += t
            total += t * lum
    return total / weight if weight else 0.0


def export(path, obs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(path),
        export_format='GLB',
        use_selection=True,
        export_yup=False,
        export_apply=True,
        export_draco_mesh_compression_enable=False,
        export_attributes=False,
        export_image_format='JPEG',
        export_image_quality=85,
    )


def render_views(obs, base, views=('side', 'q', 'top')):
    """Game frame (Y up, nose -Z) parented under a rotated empty so Blender's Z is up for the cameras."""
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x, scene.render.resolution_y = 1100, 650
    lo, hi = bounds(obs)
    pivot = bpy.data.objects.new('pv', None)
    scene.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(90), 0, 0)
    for o in obs:
        o.parent = pivot
    size = max(hi - lo)
    c = (lo + hi) / 2
    cb = Vector((c.x, -c.z, c.y))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam
    aim = bpy.data.objects.new('aim', None)
    aim.location = cb
    scene.collection.objects.link(aim)
    t = cam.constraints.new('TRACK_TO')
    t.target = aim
    t.track_axis = 'TRACK_NEGATIVE_Z'
    t.up_axis = 'UP_Y'
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4
    scene.collection.objects.link(sun)
    world = bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.75, 0.78, 0.8, 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = 1.2
    cam.data.clip_end = max(10.0, size * 30)
    cam.data.clip_start = max(0.01, size * 0.01)
    for name in views:
        if name == 'side':
            cam.data.type = 'ORTHO'
            cam.data.ortho_scale = size * 1.15
            cam.location = cb + Vector((-size * 3, 0, 0))
            sun.rotation_euler = (math.radians(55), 0, math.radians(-60))
        elif name == 'top':
            cam.data.type = 'ORTHO'
            cam.data.ortho_scale = size * 1.15 * 1100 / 650
            cam.location = cb + Vector((0, 0, size * 3))
            sun.rotation_euler = (math.radians(30), 0, math.radians(-60))
        else:
            cam.data.type = 'PERSP'
            cam.data.lens = 40
            cam.location = cb + Vector((-size * 0.9, size * 1.1, size * 0.55))
            sun.rotation_euler = (math.radians(55), 0, math.radians(-150))
        bpy.context.view_layer.update()
        scene.render.filepath = os.path.abspath(f'{base}_{name}.png')
        bpy.ops.render.render(write_still=True)
    for o in obs:
        o.parent = None
    for o in (cam, sun, aim, pivot):
        bpy.data.objects.remove(o)


# ----------------------------------------------------------------------------- recipes

def prepare_orlan(obs):
    """Orlan-10: nose -Y, up +Z; wingspan 3.1 m, <= 3000 tris, textures <= 512 px."""
    budgets = {'Object_2': 2250, 'Object_3': 650}
    for o in obs:
        decimate(o, budgets.get(o.name, 500))
    to_game_centred((0, -1, 0), (0, 0, 1), 3.1, 'x', obs)
    ob = join(obs, 'drone_orlan')
    if tris(ob) > 3000:
        decimate(ob, 2900)
    downscale_textures(512)
    return ob


FPV_BUDGETS = {
    'Controller_Top_Controller_Top_0': 60,
    'Electronics_Electronics_0': 380,
    'Frame_Top_Frame_0': 550,
    'Motor_Rotor_Rotor_0': 550,
    'Motor_Top_Motor_Top_0': 360,
}


def prepare_fpv(obs):
    """FPV quad: nose -Y (camera), up +Z; ~0.25 m across, <= 2000 tris, plain material colours."""
    for o in obs:
        decimate(o, FPV_BUDGETS.get(o.name, 300))
    to_game_centred((0, -1, 0), (0, 0, 1), 0.25, 'xz', obs)
    flatten_materials_to_plain(obs)
    ob = join(obs, 'drone_fpv')
    if tris(ob) > 2000:
        decimate(ob, 1950)
    return ob


def lancet_budget(name, cur_tris):
    """Keep fuselage, 8 X-wings and prop sharp while aggressively trimming tiny spheres/lenses."""
    if name.startswith('Lens_'):
        return 24 if 'Bezel' not in name else 24
    if name.startswith('Gimbal_Ball'):
        return 180 if 'Carbon' in name else 40
    if name.startswith('Gimbal_Collar'):
        return 48
    if name.startswith('Prop_Spinner'):
        return 72
    if name.startswith('Prop_Blade'):
        return 90
    if name.startswith('Fuselage_'):
        return 320
    if name.startswith('Wing_Front_'):
        if 'Carbon' in name:
            return 60
        if 'Dark_Gunmetal' in name:
            return 45
        return 45
    if name.startswith('Wing_Rear_'):
        if 'Carbon' in name:
            return 50
        if 'Dark_Gunmetal' in name:
            return 35
        return 35
    if name.startswith('Brushless_Motor'):
        return 48
    if name.startswith('Cooling_Air_Scoop'):
        return 48
    if name.startswith('Pitot_Tube'):
        return 24
    return min(cur_tris, 40)


def prepare_lancet(obs):
    """ZALA Lancet: nose -X (gimbal), up +Z; length 1.65 m, <= 3000 tris, keep material colours."""
    for o in obs:
        decimate(o, lancet_budget(o.name, tris(o)))
    to_game_centred((-1, 0, 0), (0, 0, 1), 1.65, 'z', obs)
    ob = join(obs, 'drone_lancet')
    if tris(ob) > 3000:
        decimate(ob, 2900)
    return ob


RECIPES = {
    'orlan': prepare_orlan,
    'fpv': prepare_fpv,
    'lancet': prepare_lancet,
}


def run():
    a = args_of()
    obs = load(a.src)
    print(f'{len(obs)} objects, {sum(tris(o) for o in obs)} triangles')
    ob = RECIPES[a.recipe](obs)
    obs_out = [ob]
    lo, hi = bounds(obs_out)
    size = hi - lo
    t_count = tris(ob)
    albedo = mean_albedo(obs_out)
    print('size', tuple(round(v, 3) for v in size), 'centre', tuple(round(v, 4) for v in ((lo + hi) / 2)), 'tris', t_count)

    if a.preview_dir:
        pdir = os.path.abspath(a.preview_dir)
        os.makedirs(pdir, exist_ok=True)
        name = os.path.basename(a.out)
        render_views(obs_out, os.path.join(pdir, name + '_preview'))

    out_abs = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)
    export(out_abs + '.glb', obs_out)
    info = {
        'source': os.path.basename(a.src),
        'size': [round(v, 3) for v in size],
        'triangles': t_count,
        'albedo': round(albedo, 4),
    }
    with open(out_abs + '.json', 'w', encoding='utf-8') as f:
        json.dump(info, f, indent=1)
    print(json.dumps(info, indent=1))


if __name__ == '__main__':
    run()
