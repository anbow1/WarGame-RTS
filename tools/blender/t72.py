"""T-72 for the game, made from the T-72 of inobi_ll (Sketchfab, CC BY 4.0, 1.36 million triangles).

    python -I tools/blender/t72.py <source.glb> public/models/rts/mbt_t72 [--quick]     (python with the bpy module)
    python -I tools/anim/tag.py mbt_t72                                                  (wheels and belts)

The source paints every part with one repeating picture, and most of its triangles are track links. So:
  - every part is thinned out, and the fine detail of the original (bolts, hinges, hollows) goes to two pictures of the
    thin model: colour with the shade of hollows, and relief;
  - the rusty paint becomes Russian green, tyres become rubber, lamps get glass;
  - each belt becomes a closed band laid through the middles of the original links, with a picture of four of those links,
    so that it can run (material "t72_track", the picture moves along v, one link is 1/4 of it).
Frame of the result: metres, +Y up, nose to -Z, on y = 0; nodes hull, turret, gun and a sidecar json as for other tanks.
"""
import json
import math
import os
import sys

import bpy  # first: it brings bmesh and mathutils
import bmesh
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slim_vehicle as sv  # noqa: E402

SRC, OUT = sys.argv[1], os.path.abspath(sys.argv[2])
QUICK = '--quick' in sys.argv
SIZE = 1024 if QUICK else 2048
RAYS = 4 if QUICK else 16
LINKS = 4                                # links in the belt's picture
GREEN = (0.080, 0.092, 0.048)            # Russian protective green, linear
WORK = os.path.join(bpy.app.tempdir, 't72')
os.makedirs(WORK, exist_ok=True)


# ---------------------------------------------------------------- helpers

def pts(ob):
    p = np.empty(len(ob.data.vertices) * 3)
    ob.data.vertices.foreach_get('co', p)
    return p.reshape(-1, 3)


def copy(obs, name):
    out = []
    for o in obs:
        c = o.copy()
        c.data = o.data.copy()
        bpy.context.scene.collection.objects.link(c)
        out.append(c)
    return sv.join(out, name)


def active(ob):
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def thin(ob, budget, crumbs=0.05):
    """Welds, throws away loose crumbs (they stay in the relief picture) and thins out to the budget."""
    while ob.data.color_attributes:
        ob.data.color_attributes.remove(ob.data.color_attributes[0])
    while ob.data.uv_layers:
        ob.data.uv_layers.remove(ob.data.uv_layers[0])
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-4)
    seen, drop = set(), []
    for v in bm.verts:
        if v in seen:
            continue
        part, todo = [], [v]
        seen.add(v)
        while todo:
            a = todo.pop()
            part.append(a)
            for e in a.link_edges:
                b = e.other_vert(a)
                if b not in seen:
                    seen.add(b)
                    todo.append(b)
        c = np.array([x.co for x in part])
        if np.linalg.norm(c.max(0) - c.min(0)) < crumbs:
            drop += part
    bmesh.ops.delete(bm, geom=drop, context='VERTS')
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(1.5), verts=bm.verts, edges=bm.edges)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    if hasattr(ob.data, 'free_normals_split'):
        ob.data.free_normals_split()
    for n in ('custom_normal', 'sharp_edge', 'sharp_face'):
        a = ob.data.attributes.get(n)
        if a:
            ob.data.attributes.remove(a)
    before = sv.tris(ob)
    sv.decimate(ob, budget)
    active(ob)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(38))
    print(f'  {ob.name}: {before} -> {sv.tris(ob)}')
    return ob


# ---------------------------------------------------------------- the source, sorted

obs = sv.load(SRC)
kinds = {}
for o in obs:
    kinds.setdefault(sv.tris(o), []).append(o)
links = [o for o in obs if sv.tris(o) > 50000]
turret_hi, gun_hi = kinds[30205], kinds[6810]
wheel, sprocket, idler, roller, hub = kinds[13716], kinds[5388], kinds[3884], kinds[1532], kinds[636]
rolling = wheel + sprocket + idler + roller + hub
hull_hi = [o for o in obs if o not in links + turret_hi + gun_hi + rolling]
assert len(wheel) == 12 and len(sprocket) == len(idler) == len(hub) == 2 and len(roller) == 6 and len(links) == 14

rot = Matrix(((-1, 0, 0), (0, 0, 1), (0, 1, 0))).to_4x4()                # nose from -y to -z, up from z to y
for o in obs:
    o.data.transform(rot)
floor = min(pts(o)[:, 1].min() for o in links)
lo, hi = sv.bounds([o for o in obs if o not in gun_hi])
shift = Matrix.Translation((-(lo.x + hi.x) / 2, -floor, 0))
glo, ghi = sv.bounds(obs)
shift.translation.z = -(glo.z + ghi.z) / 2
for o in obs:
    o.data.transform(shift)


def centre(o):
    p = pts(o)
    return (p.min(0) + p.max(0)) / 2


def side(o):
    return 1 if centre(o)[0] > 0 else -1


# ---------------------------------------------------------------- colours of the original parts

def picture(name, a, data=False):
    im = bpy.data.images.new(name, a.shape[1], a.shape[0], float_buffer=True, is_data=data)
    im.colorspace_settings.name = 'Non-Color'                               # the numbers are linear already
    im.pixels.foreach_set(np.dstack([a, np.ones(a.shape[:2])]).astype(np.float32).ravel())
    im.pack()
    return im


def linear(im):
    w, h = im.size
    a = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(a)
    a = a.reshape(h, w, 4)[..., :3].astype(np.float64)
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def base_of(mat):
    n = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].links[0].from_node
    while n.type != 'TEX_IMAGE':
        n = next(i for i in n.inputs if i.links).links[0].from_node
    return n.image


def green(a):
    """The rusty paint becomes even green: its scratches and stains stay, much weaker, the rust turns to old dark paint."""
    grey = a @ [0.2126, 0.7152, 0.0722]
    rust = np.clip((a[..., 0] / np.maximum(a[..., 1], 1e-4) - 1.05) / 0.6, 0, 1)
    mid = np.median(grey[rust < 0.1])
    tone = np.clip(grey / mid, 0.4, 2.2) ** 0.45
    tone = tone / tone.mean()
    out = np.array(GREEN) * tone[..., None]
    worn = np.array((0.070, 0.066, 0.040)) * tone[..., None]
    k = (rust * 0.35)[..., None]
    return out * (1 - k) + worn * k


mats = {bool(o in links): o.data.materials[0] for o in (links[0], hull_hi[0])}
paint = picture('paint', green(linear(base_of(mats[False]))))
mud = linear(base_of(mats[True]))
steel = picture('steel', np.array((0.052, 0.049, 0.046)) * np.clip((mud @ [0.2126, 0.7152, 0.0722]) / 0.05, 0.45, 2.0)[..., None] ** 0.6)
relief_of = next(n for n in mats[False].node_tree.nodes if n.type == 'NORMAL_MAP').inputs['Color'].links[0].from_node.image


def matter(name, im, uneven):
    """Shows the colour as light: picture (or the flat colour of the vertex) darkened in the hollows."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    new, link = t.nodes.new, t.links.new
    tex = new('ShaderNodeTexImage')
    tex.image = im
    flat = new('ShaderNodeVertexColor')
    flat.layer_name = 'flat'
    mix = new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    link(flat.outputs['Alpha'], mix.inputs['Factor'])
    link(tex.outputs['Color'], mix.inputs['A'])
    link(flat.outputs['Color'], mix.inputs['B'])
    wide, near = new('ShaderNodeAmbientOcclusion'), new('ShaderNodeAmbientOcclusion')
    for a, d in ((wide, 0.7), (near, 0.07)):
        a.inputs['Distance'].default_value = d
        a.samples = 1 if QUICK else 2
    shade = new('ShaderNodeMath')
    shade.operation = 'MULTIPLY'
    p1, p2 = new('ShaderNodeMath'), new('ShaderNodeMath')
    for p, a, e in ((p1, wide, 0.75), (p2, near, 0.8)):
        p.operation = 'POWER'
        p.inputs[1].default_value = e
        link(a.outputs['AO'], p.inputs[0])
    link(p1.outputs[0], shade.inputs[0])
    link(p2.outputs[0], shade.inputs[1])
    dark = new('ShaderNodeMix')
    dark.data_type = 'RGBA'
    dark.blend_type = 'MULTIPLY'
    dark.inputs['Factor'].default_value = 0.75
    link(mix.outputs['Result'], dark.inputs['A'])
    link(shade.outputs[0], dark.inputs['B'])
    e = new('ShaderNodeEmission')
    link(dark.outputs['Result'], e.inputs['Color'])
    out = new('ShaderNodeOutputMaterial')
    link(e.outputs[0], out.inputs['Surface'])
    # the same surface for the relief pass: the original's fine unevenness, weakened
    b = new('ShaderNodeBsdfDiffuse')
    b.name = 'relief'
    ni = new('ShaderNodeTexImage')
    ni.image = relief_of
    nm = new('ShaderNodeNormalMap')
    nm.inputs['Strength'].default_value = uneven
    link(ni.outputs['Color'], nm.inputs['Color'])
    link(nm.outputs['Normal'], b.inputs['Normal'])
    return m


def show(mode):
    for m in (M_PAINT, M_STEEL):
        t = m.node_tree
        src = next(n for n in t.nodes if (n.name == 'relief' if mode == 'NORMAL' else n.type == 'EMISSION'))
        t.links.new(src.outputs[0], next(n for n in t.nodes if n.type == 'OUTPUT_MATERIAL').inputs['Surface'])


M_PAINT, M_STEEL = matter('paint', paint, 0.2), matter('steel', steel, 0.3)


def flat(o, pick):
    """Colours of an original part's faces: alpha 1 where a face has its own flat colour (all its corners picked)."""
    a = o.data.color_attributes.new('flat', 'FLOAT_COLOR', 'CORNER')
    c = np.zeros((len(o.data.loops), 4), np.float32)
    if pick:
        v = np.zeros((len(o.data.vertices), 4), np.float32)
        pick(pts(o), v)
        at = np.empty(len(o.data.loops), int)
        o.data.loops.foreach_get('vertex_index', at)
        c = v[at]
        n = np.empty(len(o.data.polygons), int)
        o.data.polygons.foreach_get('loop_total', n)
        face = np.repeat(np.arange(len(n)), n)
        c[np.minimum.reduceat(c[:, 3], np.r_[0, np.cumsum(n)[:-1]])[face] < 0.5] = 0
    a.data.foreach_set('color', c.ravel())


def rubber(p, c):
    q = p - (p.min(0) + p.max(0)) / 2
    r = np.hypot(q[:, 1], q[:, 2])
    c[r > 0.87 * r.max()] = (0.024, 0.023, 0.022, 1)


# lamps in the source's frame: middle and size of the glass and its cover
LAMPS = [(-0.57, -1.20, 0.93, 0.312), (1.12, -0.02, 1.29, 0.35), (-0.81, -2.55, 0.30, 0.147), (0.79, -2.55, 0.30, 0.147)]


def glass(p, c):
    """The front discs of the lamps are dark glass."""
    for x, y, zz, d in LAMPS:
        m = shift @ rot @ Vector((x, y, zz))
        q = p - np.array(m)
        front = (np.hypot(q[:, 0], q[:, 1]) < 0.36 * min(d, 0.32)) & (q[:, 2] < -0.2 * d) & (q[:, 2] > -0.56 * d)
        c[front] = (0.016, 0.019, 0.024, 1)


for o in obs:
    o.data.materials.clear()
    o.data.materials.append(M_STEEL if o in links else M_PAINT)
    flat(o, rubber if o in wheel + roller else glass if o in turret_hi or sv.tris(o) == 14753 else None)

# ---------------------------------------------------------------- thin parts

print('thinning')
hull = thin(copy(hull_hi, 'hull'), 11500)
turret = thin(copy(turret_hi, 'turret'), 10500)
gun = thin(copy(gun_hi, 'gun'), 1700)
pairs = [(hull, hull_hi), (turret, turret_hi), (gun, gun_hi)]
spin = []                                                                   # (thin part, original, the others like it)
for name, group, budget in (('wheel', wheel, 640), ('sprocket', sprocket, 700), ('idler', idler, 460), ('roller', roller, 110), ('hub', hub, 90)):
    for s in (1, -1):
        mine = [o for o in group if side(o) == s]
        if not mine:
            continue
        t = thin(copy(mine[:1], f'{name}{"R" if s > 0 else "L"}'), budget, 0.03)
        spin.append((t, mine[0], mine[1:]))
        pairs.append((t, mine[:1]))

# ---------------------------------------------------------------- one sheet for all of them

bpy.ops.object.select_all(action='DESELECT')
for t, _ in pairs:
    t.data.uv_layers.new(name='UVMap')
    t.select_set(True)
bpy.context.view_layer.objects.active = hull
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(58), island_margin=0.0, area_weight=0.3, scale_to_bounds=False)
bpy.ops.uv.select_all(action='SELECT')
bpy.ops.uv.average_islands_scale()
bpy.ops.uv.pack_islands(margin=0.0016, margin_method='FRACTION', rotate=True, shape_method='CONCAVE')
bpy.ops.object.mode_set(mode='OBJECT')
used = 0.0
for t, _ in pairs:
    uv = np.empty(len(t.data.loops) * 2)
    t.data.uv_layers[0].data.foreach_get('uv', uv)
    q = uv.reshape(-1, 3, 2)
    a, b = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]
    used += float(np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]).sum() / 2)
print(f'sheet used: {used:.2f}')

# ---------------------------------------------------------------- pictures

sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.use_denoising = False
sheet = bpy.data.images.new('colour', SIZE, SIZE, float_buffer=True)
sheet.colorspace_settings.name = 'Non-Color'
bumps = bpy.data.images.new('relief', SIZE, SIZE, float_buffer=True, is_data=True)


def thin_matter(name, im):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes.new('ShaderNodeTexImage')
    n.image = im
    m.node_tree.nodes.active = n
    return m


def bake(low, high, mode, im, reach, clear=False, others=()):
    show(mode)
    low.data.materials.clear()
    low.data.materials.append(thin_matter('bake', im))
    keep = set(high) | set(others) | {low}
    for o in bpy.data.objects:
        o.hide_render = o not in keep
    bpy.ops.object.select_all(action='DESELECT')
    for h in high:
        h.select_set(True)
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    sc.cycles.samples = RAYS if mode == 'EMIT' else (1 if QUICK else 4)
    bpy.ops.object.bake(type=mode, use_selected_to_active=True, cage_extrusion=reach, max_ray_distance=reach * 2.2, margin=6, margin_type='EXTEND',
                        use_clear=clear, normal_space='TANGENT')


print('pictures')
for k, (t, h) in enumerate(pairs):
    reach = 0.03 if t in (hull, turret, gun) else 0.02
    near = [o for o in obs if o not in links] if t is hull else ()
    near = [o for o in near if o not in turret_hi + gun_hi] if near else ()   # the turret turns: no shade of it on the hull
    for mode, im in (('EMIT', sheet), ('NORMAL', bumps)):
        bake(t, h, mode, im, reach, clear=k == 0, others=near if mode == 'EMIT' else ())
    print('  ', t.name, flush=True)

# ---------------------------------------------------------------- belts

print('belts')


def middles(group):
    """Middles of the links' treads (the big plates), in order around the loop, as (z, y)."""
    out = []
    for o in group:
        p = pts(o)
        e = np.empty(len(o.data.edges) * 2, int)
        o.data.edges.foreach_get('vertices', e)
        e = e.reshape(-1, 2)
        _, q = np.unique((p * 1e4).round().astype(int), axis=0, return_inverse=True)
        q = q.reshape(-1)
        lab = np.arange(q.max() + 1)
        a, b = q[e[:, 0]], q[e[:, 1]]
        while True:
            m = np.minimum(lab[a], lab[b])
            new = lab.copy()
            np.minimum.at(new, a, m)
            np.minimum.at(new, b, m)
            new = new[new]
            if (new == lab).all():
                break
            lab = new
        lab = lab[q]
        for i in np.unique(lab):
            w = p[lab == i]
            d = w.max(0) - w.min(0)
            if len(w) > 1200 and d[0] > 0.45:
                out.append(((w.max(0) + w.min(0)) / 2)[[2, 1]])
    return np.array(out)


def loop_of(mid):
    todo = list(range(len(mid)))
    i = int(np.argmin(mid[:, 1] * 10 + mid[:, 0] * 1e-3))
    way = [i]
    todo.remove(i)
    while todo:
        d = np.linalg.norm(mid[todo] - mid[way[-1]], axis=1)
        if len(way) > 1:                                                    # go on ahead, not back
            s = mid[way[-1]] - mid[way[-2]]
            d = d + 0.05 * ((mid[todo] - mid[way[-1]]) @ s < 0)
        j = todo[int(np.argmin(d))]
        if np.linalg.norm(mid[j] - mid[way[-1]]) > 0.3:
            break
        way.append(j)
        todo.remove(j)
    print('  links in the loop', len(way), 'left out', len(todo))
    c = mid[way]
    area = np.sum(c[:, 0] * np.roll(c[:, 1], -1) - np.roll(c[:, 0], -1) * c[:, 1])
    return c if area > 0 else c[::-1]                                       # over the ground towards +z (tail), back on top


low_belts, belt_hi = [], {s: [o for o in links if side(o) == s] for s in (1, -1)}
loops = {s: loop_of(middles(belt_hi[s])) for s in (1, -1)}
allp = np.concatenate([pts(o) for o in belt_hi[1]])
x0, x1 = allp[:, 0].min(), allp[:, 0].max()
ground = allp[(np.abs(allp[:, 2] - np.median(allp[:, 2])) < 1.0) & (allp[:, 1] < 0.3)]
plate = float(loops[1][:, 1].min())                                          # height of the middles over the ground
top = plate * 2
pitch = float(np.median(np.linalg.norm(np.diff(loops[1], axis=0), axis=1)))
print(f'  link every {pitch:.4f} m, plate {top:.3f} m thick, wide {x1 - x0:.3f} m')

# the picture: four links lying on the ground, seen from below (left half) and from above (right half)
flatrow = loops[1][loops[1][:, 1] < plate + 0.002]
z = np.sort(flatrow[:, 0])
z0 = float(z[len(z) // 2 - LINKS // 2]) - pitch / 2
strip = bpy.data.images.new('belt', 512, 256, float_buffer=True)
strip.colorspace_settings.name = 'Non-Color'
near_links = [o for o in belt_hi[1] if pts(o)[:, 2].min() < z0 + 0.6 and pts(o)[:, 2].max() > z0 and pts(o)[:, 1].min() < 0.01]
for k, (y, up) in enumerate(((0.0, -1), (top, 1))):
    me = bpy.data.meshes.new('plane')
    c = [(x0, y, z0), (x1, y, z0), (x1, y, z0 + LINKS * pitch), (x0, y, z0 + LINKS * pitch)]
    u = [(0, 0), (1, 0), (1, 1), (0, 1)]
    order = (0, 1, 2, 3) if up < 0 else (3, 2, 1, 0)
    me.from_pydata([c[i] for i in order], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name='UVMap')
    for i, j in enumerate(order):
        uv.data[i].uv = ((u[j][0] + k) / 2, u[j][1])
    pl = bpy.data.objects.new('plane', me)
    sc.collection.objects.link(pl)
    assert me.polygons[0].normal.y * up > 0
    bake(pl, near_links, 'EMIT', strip, 0.01 if up < 0 else 0.012, clear=k == 0)
    bpy.data.objects.remove(pl)


def pixels(im):
    a = np.empty(im.size[0] * im.size[1] * 4, np.float32)
    im.pixels.foreach_get(a)
    return np.clip(a.reshape(im.size[1], im.size[0], 4)[..., :3].astype(np.float64), 0, 1)


def save(name, a, srgb):
    if srgb:
        a = np.where(a <= 0.0031308, a * 12.92, 1.055 * np.maximum(a, 0) ** (1 / 2.4) - 0.055)
    im = bpy.data.images.new(name, a.shape[1], a.shape[0], is_data=not srgb)
    im.pixels.foreach_set(np.dstack([a, np.ones(a.shape[:2])]).astype(np.float32).ravel())
    im.filepath_raw = os.path.join(WORK, name + '.png')
    im.file_format = 'PNG'
    im.save()
    bpy.data.images.remove(im)
    im = bpy.data.images.load(os.path.join(WORK, name + '.png'))
    im.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
    return im


b = pixels(strip)
b[b.max(-1) < 1e-4] = (0.006, 0.006, 0.006)                                  # gaps between links
belt_im = save('t72_belt', b, True)
a = pixels(sheet)
missed = a.max(-1) < 1.5e-3                                                  # rays that found nothing: shaded paint
print(f'missed {missed.mean():.3f}')
a[missed] = np.array(GREEN) * 0.55
colour_im = save('t72_colour', a, True)
relief_im = save('t72_relief', pixels(bumps), False)


def band(s):
    """A closed flat tube through the middles of the links: outer face, inner face, two thin edges."""
    c = loops[s]
    n = len(c)
    way = np.roll(c, -1, 0) - np.roll(c, 1, 0)
    way /= np.linalg.norm(way, axis=1)[:, None]
    out = np.stack([way[:, 1], -way[:, 0]], 1)                                # away from the middle of the loop
    keep = [0]
    for i in range(1, n):                                                     # straight stretches need no cuts
        a, d = c[keep[-1]], c[(i + 1) % n] - c[keep[-1]]
        between = c[keep[-1] + 1:i + 1] - a
        off = np.abs(between[:, 0] * d[1] - between[:, 1] * d[0]) / max(np.linalg.norm(d), 1e-6)
        if off.max() > 0.0035 or i - keep[-1] > 14:
            keep.append(i)
    x = sorted((s * x0, s * x1))
    verts, faces, uvs = [], [], []
    rows = keep + [n]
    for i in rows:
        j = i % n
        for face in (1, -1):
            zz, yy = c[j] + out[j] * face * plate
            for xx in x:
                verts.append((xx, max(yy, 0.0), zz))
    v = lambda r, face, e: r * 4 + (0 if face > 0 else 2) + e
    for r in range(len(rows) - 1):
        a, d = rows[r] / LINKS, rows[r + 1] / LINKS
        o0, o1, p0, p1 = v(r, 1, 0), v(r, 1, 1), v(r + 1, 1, 0), v(r + 1, 1, 1)
        i0, i1, q0, q1 = v(r, -1, 0), v(r, -1, 1), v(r + 1, -1, 0), v(r + 1, -1, 1)
        faces.append((o0, o1, p1, p0)); uvs.append(((0.004, a), (0.496, a), (0.496, d), (0.004, d)))
        faces.append((i1, i0, q0, q1)); uvs.append(((0.996, a), (0.504, a), (0.504, d), (0.996, d)))
        faces.append((o1, i1, q1, p1)); uvs.append(((0.47, a), (0.496, a), (0.496, d), (0.47, d)))
        faces.append((i0, o0, p0, q0)); uvs.append(((0.004, a), (0.03, a), (0.03, d), (0.004, d)))
    me = bpy.data.meshes.new('belt')
    me.from_pydata(verts, [], faces)
    uv = me.uv_layers.new(name='UVMap')
    k = 0
    for f in uvs:
        for t in f:
            uv.data[k].uv = t
            k += 1
    ob = bpy.data.objects.new('belt', me)
    sc.collection.objects.link(ob)
    bm = bmesh.new()
    bm.from_mesh(me)
    low = min(bm.faces, key=lambda f: f.calc_center_median().y)
    if low.normal.y > 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    active(ob)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(50))
    print('  belt', s, sv.tris(ob))
    return ob


# ---------------------------------------------------------------- put together

def final(name, im, rough, relief=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    p = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
    n = t.nodes.new('ShaderNodeTexImage')
    n.image = im
    t.links.new(n.outputs['Color'], p.inputs['Base Color'])
    p.inputs['Metallic'].default_value = 0
    p.inputs['Roughness'].default_value = rough
    if relief:
        r = t.nodes.new('ShaderNodeTexImage')
        r.image = relief
        q = t.nodes.new('ShaderNodeNormalMap')
        t.links.new(r.outputs['Color'], q.inputs['Color'])
        t.links.new(q.outputs['Normal'], p.inputs['Normal'])
    m.use_backface_culling = False
    return m


F_BODY, F_BELT = final('t72_body', colour_im, 0.72, relief_im), final('t72_track', belt_im, 0.8)
for t, _ in pairs:
    t.data.materials.clear()
    t.data.materials.append(F_BODY)
whole = [hull]
for t, first, rest in spin:
    whole.append(t)
    for o in rest:
        c = copy([t], t.name + 'x')
        d = centre(o) - centre(first)
        turn = Matrix.Identity(4)
        if o in roller and sv.tris(o) == sv.tris(first):
            turn = Matrix.Identity(4)
        c.data.transform(Matrix.Translation(d) @ turn)
        whole.append(c)
for s in (1, -1):
    b = band(s)
    b.data.materials.append(F_BELT)
    whole.append(b)
hull = sv.join(whole, 'hull')

ring = pts(turret_hi[0])
low = ring[ring[:, 1] < ring[:, 1].min() + 0.04]
for _ in range(6):                                                           # the circle of the turret's lower edge
    eq = np.c_[2 * low[:, 0], 2 * low[:, 2], np.ones(len(low))]
    cx, cz, k = np.linalg.lstsq(eq, low[:, 0] ** 2 + low[:, 2] ** 2, rcond=None)[0]
    r = math.sqrt(k + cx * cx + cz * cz)
    off = np.abs(np.hypot(low[:, 0] - cx, low[:, 2] - cz) - r)
    low = low[off <= max(np.quantile(off, 0.8), 0.005)]
print(f'turret ring {r:.3f} m')
piv = Vector((float(cx), float(ring[:, 1].min()), float(cz)))
g = pts(gun_hi[0])
tube = g[g[:, 2] < g[:, 2].min() + 2.5]
gpiv = Vector((float((tube[:, 0].min() + tube[:, 0].max()) / 2), float((tube[:, 1].min() + tube[:, 1].max()) / 2), float(g[:, 2].max()) - 0.12))
three = [hull, turret, gun]
lo, hi = sv.bounds(three)
boxes = {}
for o in three:
    a, b = sv.bounds([o])
    boxes[o.name] = {'min': [round(v, 3) for v in a], 'max': [round(v, 3) for v in b]}
albedo = sv.mean_albedo(three)
turret.data.transform(Matrix.Translation(-piv))
gun.data.transform(Matrix.Translation(-gpiv))
info = {
    'source': 'https://sketchfab.com/3d-models/t-72-fe83405ad7c441ff851b2760b3370b1c',
    'size': [round(v, 3) for v in hi - lo], 'turretPivot': [round(v, 4) for v in piv], 'gunPivot': [round(v, 4) for v in gpiv - piv],
    'muzzle': [0.0, 0.0, round(float(g[:, 2].min()) - gpiv.z, 4)], 'boxes': boxes, 'triangles': sum(sv.tris(o) for o in three), 'albedo': round(albedo, 4),
    'linkPitch': round(pitch, 4),
}
for o in three:
    o.hide_render = False
sv.export(OUT + '.glb', three)
json.dump(info, open(OUT + '.json', 'w', encoding='utf-8'), indent=1)
print(json.dumps({k: v for k, v in info.items() if k != 'boxes'}), os.path.getsize(OUT + '.glb') // 1024, 'kB')
