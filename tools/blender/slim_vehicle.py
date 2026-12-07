"""Slims a downloaded Sketchfab vehicle into the RTS game's hull / turret pair, KEEPING its paint.

    blender -b --python slim_vehicle.py -- himars --src <glb> --out public/models/rts/mlrs_himars --preview-dir tools/blender/out
    blender -b --python slim_vehicle.py -- pantsir --src <glb> --out public/models/rts/aa_pancyr --preview-dir tools/blender/out

Two recipes (hand-made part lists, the sources are exploded multi-object scenes):
  himars   M142 HIMARS: drops the stray missile and tread strip, splits the launcher pod out of its mesh,
           lowers it from firing elevation to the travel position (pointing forward), pod = turret.
  pantsir  Pantsir-S1: KAMAZ truck = hull, combat module (guns, missile packs, radars) = turret.
Both: metres, +Y up, nose toward -Z, on y = 0, centred on X/Z; decimates per part to a budget, downsizes
the original textures, writes <out>.glb (no Draco, JPEG) and <out>.json (the same sidecar as the tanks).
Debug: --turn 90 turns the turret about its pivot before rendering (turret-centre check).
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
    ap.add_argument('recipe', choices=['himars', 'pantsir'])
    ap.add_argument('--src', required=True)
    ap.add_argument('--out', required=True, help='path without extension')
    ap.add_argument('--preview-dir', default=None)
    ap.add_argument('--tex', type=int, default=1536)
    ap.add_argument('--turn', type=float, default=0.0, help='debug: turret yaw in degrees for the render only')
    ap.add_argument('--tag', default='')
    ap.add_argument('--green', action=argparse.BooleanOptionalAction, default=None,
                    help='recolour desert tan to NATO olive drab (default on for himars)')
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
    bpy.ops.import_scene.gltf(filepath=path)
    bpy.context.view_layer.update()
    obs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    for o in obs:
        m = o.matrix_world.copy()
        o.parent = None
        o.data.transform(m)
        o.matrix_world = Matrix.Identity(4)
    for o in list(bpy.context.scene.objects):
        if o.type != 'MESH':
            bpy.data.objects.remove(o)
    return obs


def remove(ob):
    bpy.data.objects.remove(ob)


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


def split_loose(ob):
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.mesh.separate(type='LOOSE')
    return list(bpy.context.selected_objects)


def decimate(ob, budget):
    t = tris(ob)
    if budget is None or t <= budget:
        return
    mod = ob.modifiers.new('decimate', 'DECIMATE')
    mod.ratio = max(0.002, budget / t)
    mod.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=mod.name)


def to_game(forward, up, length, obs, ref=None):
    """Model frame -> game frame (X right, Y up, nose -Z), scaled to `length`, on y = 0, centred on X and Z."""
    f, u = Vector(forward), Vector(up)
    r = f.cross(u)
    rot = Matrix((r, u, -f)).to_4x4()
    for ob in obs:
        ob.data.transform(rot)
    lo, hi = bounds(ref or obs)
    s = length / (hi.z - lo.z)
    centre = Vector(((lo.x + hi.x) / 2, lo.y, (lo.z + hi.z) / 2))
    for ob in obs:
        ob.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation(-centre))
    print(f'scale x{s:.5f}')
    return s


def downscale_textures(size):
    for img in bpy.data.images:
        if img.source != 'FILE':
            continue
        if not img.has_data:
            img.update()
        if not img.has_data:
            continue
        w, h = img.size
        if max(w, h) > size:
            k = size / max(w, h)
            img.scale(max(1, round(w * k)), max(1, round(h * k)))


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


def linear_to_srgb(c):
    c = np.maximum(c, 0.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * (c ** (1.0 / 2.4)) - 0.055)


def tan_to_olive_srgb(rgb):
    """Shift yellow/orange tan sRGB pixels (N, 3) to NATO olive drab (~#4b5320..#565a35); leave low-sat/dark pixels."""
    mx = rgb.max(axis=1)
    mn = rgb.min(axis=1)
    d = mx - mn
    s = np.where(mx > 1e-6, d / np.maximum(mx, 1e-6), 0.0)
    h = np.zeros_like(mx)
    mask = d > 1e-6
    r, g, b = rgb[:, 0], rgb[:, 1], rgb[:, 2]
    mr = mask & (mx == r)
    mg = mask & (mx == g) & ~mr
    mb = mask & ~mr & ~mg
    h[mr] = ((g[mr] - b[mr]) / d[mr]) % 6.0
    h[mg] = ((b[mg] - r[mg]) / d[mg]) + 2.0
    h[mb] = ((r[mb] - g[mb]) / d[mb]) + 4.0
    h /= 6.0
    tan = (s > 0.15) & (mx > 0.08) & (h > 0.04) & (h < 0.16)
    if not np.any(tan):
        return rgb, 0
    nh = (h[tan] + 0.085) % 1.0
    ns = np.where(s[tan] > 0.48, s[tan] * 0.85, np.clip(0.30 + 0.8 * s[tan], 0.38, 0.52))
    nv = np.clip(mx[tan] * 0.45, 0.0, 1.0)
    h6 = nh * 6.0
    i = np.floor(h6).astype(np.int32) % 6
    f = h6 - np.floor(h6)
    p = nv * (1.0 - ns)
    q = nv * (1.0 - ns * f)
    t = nv * (1.0 - ns * (1.0 - f))
    nr = np.select([i == 0, i == 1, i == 2, i == 3, i == 4], [nv, q, p, p, t], default=nv)
    ng = np.select([i == 0, i == 1, i == 2, i == 3, i == 4], [t, nv, nv, q, p], default=p)
    nb = np.select([i == 0, i == 1, i == 2, i == 3, i == 4], [p, p, t, nv, nv], default=q)
    out = rgb.copy()
    out[tan] = np.stack([nr, ng, nb], axis=1)
    return out, int(tan.sum())


def recolour_green(obs):
    seen_imgs, seen_mats = set(), set()
    for o in obs:
        for mat in o.data.materials:
            if mat is None or mat.name in seen_mats:
                continue
            seen_mats.add(mat.name)
            img = base_image(mat)
            if img is not None:
                if img.name in seen_imgs:
                    continue
                seen_imgs.add(img.name)
                px = np.empty(len(img.pixels), dtype=np.float32)
                img.pixels.foreach_get(px)
                rgba = px.reshape(-1, 4)
                new_rgb, n = tan_to_olive_srgb(rgba[:, :3])
                if n:
                    rgba[:, :3] = new_rgb
                    img.pixels.foreach_set(px)
                    img.update()
                    img.pack()
                    print(f'recoloured image {img.name}: {n}/{ len(rgba) } tan pixels -> olive drab')
            elif mat.use_nodes:
                bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
                if bsdf is not None and not bsdf.inputs['Base Color'].links:
                    c = np.array([[bsdf.inputs['Base Color'].default_value[j] for j in range(3)]], dtype=np.float32)
                    srgb = linear_to_srgb(c)
                    new_srgb, n = tan_to_olive_srgb(srgb)
                    if n:
                        lin = srgb_to_linear(new_srgb)[0]
                        bsdf.inputs['Base Color'].default_value = (float(lin[0]), float(lin[1]), float(lin[2]),
                                                                    bsdf.inputs['Base Color'].default_value[3])
                        hx = '#{:02x}{:02x}{:02x}'.format(*(int(round(v * 255)) for v in new_srgb[0]))
                        print(f'recoloured material {mat.name}: base colour -> {hx}')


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
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=False,
                              export_apply=True, export_draco_mesh_compression_enable=False,
                              export_attributes=False, export_image_format='JPEG', export_image_quality=85)


def render_views(obs, base, pivot_game=None, turret=None, yaw=0.0, solid=False, views=('side', 'q', 'top')):
    """Game frame (Y up, nose -Z) parented under a rotated empty, so Blender's Z is up for the cameras."""
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x, scene.render.resolution_y = 1100, 650
    lo, hi = bounds(obs)
    pivot = bpy.data.objects.new('pv', None)
    scene.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(90), 0, 0)
    saved = {}
    for o in obs:
        o.parent = pivot
        if solid:
            col = {'hull': (0.5, 0.5, 0.5, 1), 'turret': (0.15, 0.35, 0.9, 1), 'gun': (0.9, 0.15, 0.1, 1)}.get(o.name, (0.6, 0.6, 0.6, 1))
            m = bpy.data.materials.new(o.name + '_flat')
            m.use_nodes = True
            m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = col
            saved[o.name] = (list(o.data.materials), [f.material_index for f in o.data.polygons])
            o.data.materials.clear()
            o.data.materials.append(m)
    if turret is not None and yaw:
        # Turn about its pivot: the turret's vertices are not centred here, so rotate about the pivot point.
        p = Vector(pivot_game)
        turret.data.transform(Matrix.Translation(p) @ Matrix.Rotation(math.radians(yaw), 4, 'Y') @ Matrix.Translation(-p))
    size = max(hi - lo)
    c = (lo + hi) / 2
    cb = Vector((c.x, -c.z, c.y))  # game -> blender centre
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
    cam.data.clip_end = size * 30
    for name in views:
        if name == 'side':
            cam.data.type = 'ORTHO'
            cam.data.ortho_scale = size * 1.1
            cam.location = cb + Vector((-size * 3, 0, 0))
            sun.rotation_euler = (math.radians(55), 0, math.radians(-60))
        elif name == 'top':
            cam.data.type = 'ORTHO'
            cam.data.ortho_scale = size * 1.1 * 1100 / 650
            cam.location = cb + Vector((0, 0, size * 3))
            t.up_axis = 'UP_Y'
            sun.rotation_euler = (math.radians(30), 0, math.radians(-60))
        else:
            cam.data.type = 'PERSP'
            cam.data.lens = 40
            cam.location = cb + Vector((-size * 0.9, size * 1.1, size * 0.55))
            sun.rotation_euler = (math.radians(55), 0, math.radians(-150))
        bpy.context.view_layer.update()
        scene.render.filepath = f'{base}_{name}.png'
        bpy.ops.render.render(write_still=True)
    if solid:
        for o in obs:
            mats, idx = saved[o.name]
            o.data.materials.clear()
            for m in mats:
                o.data.materials.append(m)
            o.data.polygons.foreach_set('material_index', idx)
    if turret is not None and yaw:
        p = Vector(pivot_game)
        turret.data.transform(Matrix.Translation(p) @ Matrix.Rotation(math.radians(-yaw), 4, 'Y') @ Matrix.Translation(-p))
    for o in obs:
        o.parent = None
    for o in (cam, sun, aim, pivot):
        bpy.data.objects.remove(o)


# ----------------------------------------------------------------------------- recipes

def himars(obs):
    """Model frame: Z up, length along Y, cab at +Y. Objects by import order (Object_2 = index 0).
    Returns (hull, turret, budgets, frame)."""
    for i in (3, 4):                     # the stray missile, the tread strip
        remove(obs[i])
    islands = split_loose(obs[12])       # launcher pod (raised) + cab armour bits + far stray pieces
    pod, cab = [], []
    for p in islands:
        lo, hi = bounds([p])
        c = (lo + hi) / 2
        if abs(c.x) > 340 or c.y < -1000:
            remove(p)                    # strays off to the side
        elif lo.y > 450:
            cab.append(p)                # cab armour, stays on the hull
        else:
            pod.append(p)
    # The pod is raised AND traversed: its long axis (PCA) gives the traverse yaw and the elevation.
    pts = np.array([[v.co.x, v.co.y, v.co.z] for p in pod for v in p.data.vertices])
    cen = pts.mean(axis=0)
    w, vec = np.linalg.eigh(np.cov((pts - cen).T))
    d = vec[:, 2]
    if d[2] < 0:
        d = -d
    phi = math.asin(max(-1, min(1, d[2])))
    psi = math.atan2(-d[0], d[1])
    print(f'pod {len(pod)} islands, {sum(tris(p) for p in pod)} tris, axis {d.round(3)}, eigen {w.round(0)}, '
          f'yaw {math.degrees(psi):.1f} deg, raised {math.degrees(phi):.1f} deg')
    C = Vector(cen)
    undo = Matrix.Translation(C) @ Matrix.Rotation(-phi + math.radians(HIMARS_TRIM), 4, 'X') @ Matrix.Rotation(-psi + math.radians(HIMARS_TRIM_YAW), 4, 'Z') @ Matrix.Translation(-C)
    for p in pod:
        p.data.transform(undo)
    # Lay it on the bed: centred on X, rear end a little in from the chassis rear, bottom on the bed.
    chassis = obs[11]
    cl, ch = bounds([chassis])
    bed = [v.co.z for v in chassis.data.vertices if abs(v.co.x) < 150 and cl.y + 60 < v.co.y < cl.y + 500]
    bed_z = float(np.percentile(bed, 85)) if bed else cl.z + 100
    plo, phi_ = bounds(pod)
    shift = Vector((-(plo.x + phi_.x) / 2, cl.y + 90 - plo.y, bed_z - plo.z))
    print('chassis y range', round(cl.y), round(ch.y), 'bed z', round(bed_z), 'shift', [round(v) for v in shift])
    for p in pod:
        p.data.transform(Matrix.Translation(shift))
    return dict(hull=[obs[i] for i in (0, 1, 2, 5, 6, 7, 8, 9, 10, 11, 13)] + cab, turret=pod,
                budgets={0: None}, frame=((0, 1, 0), (0, 0, 1), 7.0), pivot='pod')


PANTSIR_HULL = {1: 1400, 4: 150, 14: 60, 15: 1500, 16: 1200, 17: 1700, 18: 1700, 19: 600,
                20: 600, 21: 600, 22: 500, 23: 600, 24: 600, 25: 2500, 26: 900, 27: 400, 28: 600,
                29: 1000, 30: 100, 33: 1400, 41: 150}
# 2 and 3 (glass panels, one reaches 5 m up) and 13 (the two whip antennas, 6.2 m tall) is dropped.
PANTSIR_TURRET = {0: 600, 5: 700, 6: 700, 7: 700, 8: 700, 9: 700, 10: 700, 11: 700, 12: 700,
                  31: 1200, 32: 700, 34: 3800, 35: 1300, 36: 1600, 37: 800, 38: 2500, 39: 1300, 40: 700,
                  42: None}


def find_turret_ring(ob):
    """Find the cylindrical turret-ring component in `ob` (model frame: Z up, X/Y plan) and return a helper mesh."""
    pts = np.array([[v.co.x, v.co.y, v.co.z] for v in ob.data.vertices], dtype=np.float64)
    adj = [[] for _ in range(len(pts))]
    for p in ob.data.polygons:
        vs = p.vertices
        for k in range(len(vs)):
            a, b = vs[k], vs[(k + 1) % len(vs)]
            adj[a].append(b)
            adj[b].append(a)
    vis = np.zeros(len(pts), dtype=bool)
    best = None
    for start in range(len(pts)):
        if vis[start]:
            continue
        comp, q = [start], [start]
        vis[start] = True
        while q:
            u = q.pop()
            for w in adj[u]:
                if not vis[w]:
                    vis[w] = True
                    comp.append(w)
                    q.append(w)
        if len(comp) < 24:
            continue
        cpts = pts[comp]
        lo, hi = cpts.min(axis=0), cpts.max(axis=0)
        wx, wy, wz = hi - lo
        d = (wx + wy) / 2
        if d < 1.5 or abs(wx - wy) / d > 0.05 or wz < 0.2 * d:
            continue
        cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
        rad = np.hypot(cpts[:, 0] - cx, cpts[:, 1] - cy)
        if rad.std() / max(rad.mean(), 1e-6) < 0.02:
            if best is None or hi[2] > best[0]:
                best = (hi[2], cpts)
    if best is None:
        return None
    mesh = bpy.data.meshes.new('_turret_ring')
    mesh.from_pydata([tuple(p) for p in best[1]], [], [])
    ring_ob = bpy.data.objects.new('_turret_ring', mesh)
    bpy.context.scene.collection.objects.link(ring_ob)
    return ring_ob


def pantsir(obs):
    """Model frame: Z up, length along Y, cab at -Y."""
    hull = [obs[i] for i in PANTSIR_HULL]
    turret = [obs[i] for i in PANTSIR_TURRET]
    for i, o in enumerate(obs):
        if i not in PANTSIR_HULL and i not in PANTSIR_TURRET:
            remove(o)
    budgets = {}
    for d in (PANTSIR_HULL, PANTSIR_TURRET):
        for i, b in d.items():
            budgets[obs[i].name] = b
    ring = find_turret_ring(obs[33])
    return dict(hull=hull, turret=turret, budgets=budgets, frame=((0, -1, 0), (0, 0, 1), 10.0), pivot='ring',
                body=obs[34], ring=ring, ring_src=f'obs[33] ({obs[33].name})')


def run():
    a = args_of()
    obs = load(a.src)
    print(f'{len(obs)} objects, {sum(tris(o) for o in obs)} triangles')
    r = himars(obs) if a.recipe == 'himars' else pantsir(obs)
    hull, turret = r['hull'], r['turret']
    for o in hull + turret:
        decimate(o, r['budgets'].get(o.name) if a.recipe == 'pantsir' else HIMARS_BUDGETS.get(o.name, None))
    allobs = hull + turret
    ring_ob = r.get('ring')
    to_game(*r['frame'], allobs + ([ring_ob] if ring_ob is not None else []), ref=hull)
    if a.recipe == 'himars':
        decimate_total(hull, turret, 30000)
    body_box = bounds([r['body']]) if r.get('body') else None
    ring_box = bounds([ring_ob]) if ring_ob is not None else None
    if ring_ob is not None:
        ring_mesh = ring_ob.data
        remove(ring_ob)
        bpy.data.meshes.remove(ring_mesh)
    hull_ob = join(hull, 'hull')
    turret_ob = join(turret, 'turret')
    obs2 = [hull_ob, turret_ob]
    size_lo, size_hi = bounds(obs2)
    size = size_hi - size_lo
    tlo, thi = bounds([turret_ob])
    if r['pivot'] == 'ring' and ring_box is not None:
        blo, bhi = body_box
        old_piv = Vector(((blo.x + bhi.x) / 2, blo.y, (blo.z + bhi.z) / 2))
        rlo, rhi = ring_box
        piv = Vector(((rlo.x + rhi.x) / 2, rhi.y, (rlo.z + rhi.z) / 2))
        print(f"turret ring from {r['ring_src']}: old pivot {tuple(round(v, 4) for v in old_piv)} -> new pivot {tuple(round(v, 4) for v in piv)}")
    elif r['pivot'] == 'body':
        blo, bhi = body_box
        piv = Vector(((blo.x + bhi.x) / 2, blo.y, (blo.z + bhi.z) / 2))
    else:
        piv = Vector(((tlo.x + thi.x) / 2, tlo.y, (tlo.z + thi.z) / 2))
    print('size', tuple(round(v, 3) for v in size), 'pivot', tuple(round(v, 3) for v in piv))
    downscale_textures(a.tex)
    use_green = (a.recipe == 'himars') if a.green is None else a.green
    if use_green:
        recolour_green(obs2)
    albedo = mean_albedo(obs2)
    boxes = {}
    for name, o in (('hull', hull_ob), ('turret', turret_ob)):
        lo, hi = bounds([o])
        boxes[name] = {'min': [round(v, 3) for v in lo], 'max': [round(v, 3) for v in hi]}
    if a.preview_dir:
        pdir = os.path.abspath(a.preview_dir)
        os.makedirs(pdir, exist_ok=True)
        stem = os.path.join(pdir, ('_' if a.turn or a.tag else '') + os.path.basename(a.out) + a.tag)
        if a.turn:
            render_views(obs2, stem + '_turn', piv, turret_ob, a.turn, views=('top',))
        else:
            render_views(obs2, os.path.join(pdir, '_' + os.path.basename(a.out) + '_solid'), solid=True)
            render_views(obs2, os.path.join(pdir, os.path.basename(a.out) + '_preview'))
    turret_ob.data.transform(Matrix.Translation(-piv))
    if not a.turn:
        export(a.out + '.glb', obs2)
        info = {
            'source': os.path.basename(a.src),
            'size': [round(v, 3) for v in size],
            'turretPivot': [round(v, 4) for v in piv],
            'boxes': boxes,
            'triangles': sum(tris(o) for o in obs2),
            'albedo': round(albedo, 4),
        }
        with open(a.out + '.json', 'w') as f:
            json.dump(info, f, indent=1)
        print(json.dumps(info, indent=1))


HIMARS_TRIM_YAW = 6.5
HIMARS_TRIM = 6.0   # degrees of pitch the principal axis misses by (rear end lowered)
HIMARS_BUDGETS = {'Object_8': 6500, 'Object_9': 1500, 'Object_10': 900, 'Object_13': 6500, 'Object_2': 3500}


def decimate_total(hull, turret, limit):
    pass


if __name__ == '__main__':
    run()
