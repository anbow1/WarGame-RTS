"""Looks at every vehicle once and writes down where dirt gathers and paint wears off: godot/wear/<model>.bin.
   BEZ_BRUDU=1 tools/godot/przygotuj.sh && python tools/godot/brud.py [model...]    (needs bpy, numpy and Pillow; about 10 s a model)
   tools/godot/nakladka.py puts the result into the models of the Godot version, so the runner needs none of these.

A file is packed with zlib. For each primitive of each mesh: number of corners and triangles (uint32), then for each corner
how open it is to the sky and air (0 = deep in a corner, 255 = free) and how much it is field paint (0 = rubber, glass, a lamp),
then for each triangle which of its edges stick out sharply (bit i = the edge facing its corner i)."""
import io, json, os, struct, sys, zlib
import bpy
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..', '..')
MODELS = os.path.join(ROOT, 'godot', 'models'); OUT = os.path.join(ROOT, 'godot', 'wear')
KINDS = ('aa_', 'apc_', 'art_', 'ew_', 'heli_', 'ifv_', 'jet_', 'mbt_', 'mlrs_', 'mortar_', 'truck_', 'cargo_')
# painted by the shader: their own pictures are too coarse
PAINTED = ('aa_narew', 'aa_poprad', 'apc_rosomak', 'art_krab', 'ifv_borsuk', 'mbt_k2', 'mlrs_homar', 'mortar_rak', 'truck_jelcz')
# and these, by the names of their body paint
WHOLE = {'apc_stryker': ('Material', 'Material.013'), 'mortar_stryker': ('Material', 'Material.013'), 'mlrs_himars': ('Material_147',)}
# window panes that were baked green together with the rest: boxes (low, high) in metres on the vehicle
GLASS = {'truck_jelcz': [((-1.3, 2.12, -3.4), (1.3, 2.99, -2.14))],
         'aa_poprad': [((-1.1, 1.97, -0.73), (1.1, 2.31, -0.37)), ((1.1, 1.94, -0.3), (1.4, 2.19, 0.18)), ((-1.4, 1.94, -0.3), (-1.1, 2.19, 0.18))]}
TYPES = {5120: 'i1', 5121: 'u1', 5122: 'i2', 5123: 'u2', 5125: 'u4', 5126: 'f4'}


def read(path):
    raw = open(path, 'rb').read(); n = struct.unpack('<I', raw[12:16])[0]
    return json.loads(raw[20:20 + n]), raw[20 + n + 8:]


def accessor(doc, blob, i):
    a = doc['accessors'][i]; v = doc['bufferViews'][a['bufferView']]; t = np.dtype(TYPES[a['componentType']]); w = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    start = v.get('byteOffset', 0) + a.get('byteOffset', 0); step = v.get('byteStride') or t.itemsize * w
    b = np.frombuffer(blob, 'u1', step * (a['count'] - 1) + t.itemsize * w, start)
    r = np.lib.stride_tricks.as_strided(b, (a['count'], t.itemsize * w), (step, 1)).copy().view(t).reshape(a['count'], w)
    return r.astype(np.float64) / np.iinfo(t).max if a.get('normalized') else r


def pieces(doc, blob, side):
    """Every primitive in the place it has on the whole vehicle: corners, normals, triangles, picture places, material."""
    at = {}
    def walk(i, base):
        q = doc['nodes'][i]; m = np.eye(4)
        if 'matrix' in q: m = np.array(q['matrix']).reshape(4, 4).T
        else:
            x, y, z, w = q.get('rotation', (0, 0, 0, 1)); s = q.get('scale', (1, 1, 1))
            m[:3, :3] = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) * s
            m[:3, 3] = q.get('translation', (0, 0, 0))
        n = q.get('name', '').lower(); turret = np.array(side.get('turretPivot', (0, 0, 0)))
        if n == 'turret' and 'turretPivot' in side: m[:3, 3] = turret
        if n == 'gun' and 'gunPivot' in side: m[:3, 3] = np.array(side['gunPivot']) + turret
        m = base @ m
        if 'mesh' in q: at.setdefault(q['mesh'], (m, n))
        for c in q.get('children', ()): walk(c, m)
    for i in doc['scenes'][doc.get('scene', 0)]['nodes']: walk(i, np.eye(4))
    for k, mesh in enumerate(doc['meshes']):
        m, name = at.get(k, (np.eye(4), ''))
        for p in mesh['primitives']:
            a = p['attributes']; v = accessor(doc, blob, a['POSITION']).astype(np.float64); n = accessor(doc, blob, a['NORMAL']).astype(np.float64)
            t = accessor(doc, blob, p['indices']).reshape(-1, 3).astype(np.int64) if 'indices' in p else np.arange(len(v)).reshape(-1, 3)
            n = n @ np.linalg.inv(m[:3, :3]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
            uv = accessor(doc, blob, a['TEXCOORD_0']).astype(np.float64) if 'TEXCOORD_0' in a else np.zeros((len(v), 2))
            yield v @ m[:3, :3].T + m[:3, 3], n, t, uv, doc['materials'][p['material']] if 'material' in p else {}, name


def weld(v):
    return np.unique(np.round(v / 0.0015).astype(np.int64), axis=0, return_inverse=True)[1].reshape(-1)


def faces(v, n, t):
    f = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]); area = np.linalg.norm(f, axis=1); f /= np.maximum(area, 1e-12)[:, None]
    back = (f * n[t].sum(1)).sum(1) < 0  # some of the downloaded models have triangles turned inside out
    f[back] *= -1
    return f, area * 0.5, back


def sharp(v, n, t):
    """Edges between two faces that meet at more than 35 degrees, outwards, and are not shaded as round."""
    w = weld(v); f, area, _ = faces(v, n, t); out = np.zeros(len(t), np.uint8)
    tri = np.tile(np.arange(len(t)), 3); far = np.repeat(np.arange(3), len(t))
    a = np.concatenate([t[:, 1], t[:, 2], t[:, 0]]); b = np.concatenate([t[:, 2], t[:, 0], t[:, 1]])
    turn = w[a] > w[b]; a, b = np.where(turn, b, a), np.where(turn, a, b)
    key = w[a] * (w.max() + 1) + w[b]; ok = (w[a] != w[b]) & (area[tri] > 1e-8); order = np.argsort(key[ok], kind='stable'); idx = np.nonzero(ok)[0][order]; k = key[idx]
    first = np.nonzero(np.r_[True, k[1:] != k[:-1]])[0]; count = np.diff(np.r_[first, len(k)]); first = first[count == 2]
    i, j = idx[first], idx[first + 1]; fi, fj = f[tri[i]], f[tri[j]]
    bend = (fi * fj).sum(1); middle_i = v[t[tri[i], far[i]]]; outward = (fj * (middle_i - v[a[i]])).sum(1) < -1e-4
    split = np.minimum((n[a[i]] * n[a[j]]).sum(1), (n[b[i]] * n[b[j]]).sum(1)) < 0.94; long = np.linalg.norm(v[a[i]] - v[b[i]], axis=1) > 0.05
    good = (bend < 0.82) & outward & split & long
    for q in (i[good], j[good]): np.bitwise_or.at(out, tri[q], (1 << far[q]).astype(np.uint8))
    return out


def joined(t, count):
    """For each corner the first corner of the part it hangs together with."""
    root = np.arange(count); a, b = np.concatenate([t[:, 0], t[:, 1]]), np.concatenate([t[:, 1], t[:, 2]])
    while True:
        low = np.minimum(root[a], root[b]); new = root.copy(); np.minimum.at(new, a, low); np.minimum.at(new, b, low); new = new[new]
        if (new == root).all(): return root
        root = new


def glass(v, t, boxes, out):
    """Marks with 128 the parts that lie wholly inside one of the boxes."""
    root = joined(t, len(v)); lo = np.full((len(v), 3), 1e9); hi = -lo; np.minimum.at(lo, root, v); np.maximum.at(hi, root, v)
    for a, b in boxes: out[((lo >= a) & (hi <= b)).all(1)[root]] = 128


def painted(v, t, uv, area, picture):
    """255 where the picture shows field paint, judged by whole parts."""
    if picture is None: return np.zeros(len(v), np.uint8)
    w = weld(v); root = joined(w[t], w.max() + 1)
    part = root[w[t[:, 0]]]; h, wide = picture.shape[:2]; seen = 0
    for q in ((1, 1, 1), (3, 1, 1), (1, 3, 1), (1, 1, 3)):
        p = (uv[t] * (np.array(q) / sum(q))[None, :, None]).sum(1) % 1.0
        seen = seen + picture[np.minimum((p[:, 1] * h).astype(int), h - 1), np.minimum((p[:, 0] * wide).astype(int), wide - 1)] / 4
    size = np.bincount(part, area + 1e-9, len(root)); c = np.stack([np.bincount(part, seen[:, i] * (area + 1e-9), len(root)) for i in range(3)], 1) / np.maximum(size, 1e-12)[:, None]
    r, g, bl = c.T; top = c.max(1); chroma = (top - c.min(1)) / np.maximum(top, 1.0)
    field = ((chroma > 0.17) & (bl < np.maximum(r, g) * 0.92) & (r < g * 1.45) & (top < 170)) | (top > 150)  # the smudged white and red squares go under the paint too
    out = np.zeros(len(v), np.uint8); out[field[root[w]]] = 255
    return out


def openness(parts):
    """How much of the air around each corner is free, by Blender's light: 1.1 m around, the ground under the vehicle counts too."""
    bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene; s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.cycles.samples = 48; s.cycles.use_denoising = False
    s.world = bpy.data.worlds.new('w'); s.world.light_settings.distance = 1.1
    v = np.concatenate([p[0] for p in parts]); base = np.cumsum([0] + [len(p[0]) for p in parts]); tris = []
    for k, (pv, pn, pt, *_r) in enumerate(parts):
        q = pt.copy(); back = faces(pv, pn, pt)[2]; q[back] = q[back][:, [0, 2, 1]]; tris.append(q + base[k])
    t = np.concatenate(tris); count = len(v)
    v = np.concatenate([v, [[-9, -0.02, -14], [-9, -0.02, 14], [9, -0.02, 14], [9, -0.02, -14]]]); g = np.array([[0, 1, 2], [0, 2, 3]]) + count; t = np.concatenate([t, g])
    m = bpy.data.meshes.new('m'); m.vertices.add(len(v)); m.vertices.foreach_set('co', v.astype('f4').ravel()); m.loops.add(t.size); m.loops.foreach_set('vertex_index', t.astype('i4').ravel())
    m.polygons.add(len(t)); m.polygons.foreach_set('loop_start', np.arange(0, t.size, 3, dtype='i4')); m.update(calc_edges=True)
    m.color_attributes.new('open', 'FLOAT_COLOR', 'CORNER'); m.color_attributes.active_color_index = 0; m.materials.append(bpy.data.materials.new('x'))
    o = bpy.data.objects.new('o', m); s.collection.objects.link(o); bpy.context.view_layer.objects.active = o; o.select_set(True)
    bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
    if len(m.loops) != t.size: raise SystemExit('Blender dropped triangles')
    c = np.empty(t.size * 4, 'f4'); m.color_attributes[0].data.foreach_get('color', c); c = c[::4]
    sum_ = np.bincount(t.ravel(), c, len(v)); n = np.bincount(t.ravel(), minlength=len(v)); r = (sum_ / np.maximum(n, 1))[:count]
    return [np.clip(r[base[k]:base[k + 1]] * 255, 0, 255).astype(np.uint8) for k in range(len(parts))]


def look(name):
    doc, blob = read(os.path.join(MODELS, name + '.glb')); side = os.path.join(MODELS, name + '.json'); side = json.load(open(side)) if os.path.exists(side) else {}
    parts = list(pieces(doc, blob, side)); pictures = {}
    def picture(m):
        q = m.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        if q is None or name not in PAINTED: return None
        i = doc['textures'][q['index']]['source']
        if i not in pictures: b = doc['bufferViews'][doc['images'][i]['bufferView']]; o = b.get('byteOffset', 0); pictures[i] = np.asarray(Image.open(io.BytesIO(blob[o:o + b['byteLength']])).convert('RGB'), np.float64)
        return pictures[i]
    if any('TEXCOORD_2' in p['attributes'] for m in doc['meshes'] for p in m['primitives']): raise SystemExit(name + ': already covered, run BEZ_BRUDU=1 tools/godot/przygotuj.sh first')
    air = openness([p for p in parts]); out = b''; edges = 0; field = 0; total = 0
    for (v, n, t, uv, m, part), a in zip(parts, air):
        if 'rotor' in part or 'blades' in part: a = np.full_like(a, 255)
        e = sharp(v, n, t); w = painted(v, t, uv, faces(v, n, t)[1], picture(m) if 'track' not in m.get('name', '') else None)
        if m.get('name') in WHOLE.get(name, ()): w[:] = 255
        glass(v, t, GLASS.get(name, ()), w)
        out += struct.pack('<2I', len(v), len(t)) + a.tobytes() + w.tobytes() + e.tobytes(); edges += int(np.unpackbits(e).sum()); field += int((w > 0).sum()); total += len(v)
    b = zlib.compress(out, 9); open(os.path.join(OUT, name + '.bin'), 'wb').write(b)
    print('%-16s %6d corners, open %.2f, %5d sharp edges, painted %3d%%, %d kB' % (name, total, np.concatenate(air).mean() / 255, edges // 2, 100 * field // max(total, 1), len(b) // 1024), flush=True)


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for n in sys.argv[1:] or sorted(f[:-4] for f in os.listdir(MODELS) if f.endswith('.glb') and f.startswith(KINDS)): look(n)
