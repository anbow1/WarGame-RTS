"""Running belts for the MT-LB of the game (ew_mtlb.glb, from "MTLB" by citizensnip, CC BY 4.0).

    blender -b --factory-startup --python-exit-code 1 --python tools/blender/mtlb_belt.py -- <in.glb> <out.glb>

The model has every track link as loose pieces on the hull's one picture, so nothing could run. Here the links come out of
the hull, and a closed band is laid through the middles of their plates, with a picture of four of those very links (material
"mtlb_track", the picture moves along v, one link is 1/4 of it). The file is edited in place of a new export: the rest of the
hull, the wheels, the mast and the hull's picture stay byte for byte what they were. The sidecar json gets anim.tracks.
Runs once: a file that has the band already is refused.
"""
import json
import math
import os
import struct
import sys

import bpy
import numpy as np

SRC, OUT = sys.argv[sys.argv.index('--') + 1:][:2]
LINKS = 4                       # links in the picture
SIZE = (512, 256)               # outer face in the left half, inner face in the right one
HALF = 0.013                    # half the band's thickness (m)
WIDE = (0.485, 0.515)           # how wide a link's plate is (m)
PLATE_TRIS = 30                 # and it has at least so many triangles
FLAT = 0.004                    # how far the band may cut a corner (m)
GAP = (0.012, 0.012, 0.012)     # what shows through between the links, linear
SOIL = (1.35, 1.12, 0.78)       # the links are bare grey, which the sky turns blue: a little dry earth on them
TYPES = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}

# ---------------------------------------------------------------- the file

raw = open(SRC, 'rb').read()
n = struct.unpack('<I', raw[12:16])[0]
doc = json.loads(raw[20:20 + n])
data = raw[28 + n:]
assert not any(m['name'] == 'mtlb_track' for m in doc['materials']), 'has its belts already'


def read(i):
    a = doc['accessors'][i]
    v = doc['bufferViews'][a['bufferView']]
    t, w = np.dtype(TYPES[a['componentType']]), WIDTH[a['type']]
    step = v.get('byteStride') or t.itemsize * w
    at = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    return np.ndarray((a['count'], w), t, data, at, (step, t.itemsize)).copy()


node = next(k for k in doc['nodes'] if k.get('name') == 'hull')
prim = doc['meshes'][node['mesh']]['primitives'][0]
attrs = {k: read(i) for k, i in prim['attributes'].items()}
tri = read(prim['indices']).reshape(-1, 3).astype(int)
unit, move = node['scale'][0], np.array(node['translation'])


def real(name):
    a = doc['accessors'][prim['attributes'][name]]
    v = attrs[name].astype(float)
    return np.maximum(v / np.iinfo(attrs[name].dtype).max, -1) if a.get('normalized') else v


pos = real('POSITION') * unit + move                                          # metres, +Y up, nose to -Z

# ---------------------------------------------------------------- loose pieces and the links among them

_, spot = np.unique(np.round(pos * 500).astype(int), axis=0, return_inverse=True)
spot = spot.reshape(-1)
lab = np.arange(spot.max() + 1)
corner = spot[tri]
while True:
    low = lab[corner].min(1)
    new = lab.copy()
    for k in range(3):
        np.minimum.at(new, corner[:, k], low)
    new = new[new]
    if (new == lab).all():
        break
    lab = new
lab = lab[spot]
ids, lab = np.unique(lab, return_inverse=True)
lo, hi = np.full((len(ids), 3), np.inf), np.full((len(ids), 3), -np.inf)
np.minimum.at(lo, lab, pos)
np.maximum.at(hi, lab, pos)
mid, size = (lo + hi) / 2, hi - lo
count = np.bincount(lab[tri[:, 0]], minlength=len(ids))
still = np.ones(len(ids), bool)
still[lab[attrs['_ANIM'][:, 0] > 0]] = False                                  # wheels are no links


def loop_of(side):
    plates = np.flatnonzero(still & (mid[:, 0] * side > 0.9) & (size[:, 0] > WIDE[0]) & (size[:, 0] < WIDE[1]) & (count >= PLATE_TRIS) & (size[:, 2] < 0.2) & (hi[:, 1] < 1.0))
    p = mid[plates][:, [2, 1]]
    # from the lowest link on to the nearest one ahead, over the ground towards the tail
    todo = list(range(len(p)))
    walk = [todo.pop(int(np.argmin(p[:, 1] * 10 + np.abs(p[:, 0]))))]
    ahead = np.array([1.0, 0.0])
    while todo:
        d = p[todo] - p[walk[-1]]
        far = np.linalg.norm(d, axis=1)
        k = int(np.argmin(far + 0.5 * (d @ ahead < 0)))
        ahead = d[k] / max(far[k], 1e-6)
        walk.append(todo.pop(k))
    way = p[walk]
    gaps = np.linalg.norm(np.roll(way, -1, 0) - way, axis=1)
    level = np.abs(np.roll(way, -1, 0)[:, 1] - way[:, 1]) + way[:, 1] - way[:, 1].min() < 0.002
    pitch = float(np.median(gaps[level]))                                     # as they lie on the ground
    print(f'{len(way)} links, {pitch:.4f} m apart on the ground, {gaps.min():.3f} to {gaps.max():.3f} all round')
    assert gaps.max() < 1.6 * np.median(gaps) and gaps.min() > 0.5 * np.median(gaps)
    return plates, way, pitch


# the left track is the right one's mirror image, but thinning broke a few of its plates: both go by the right one
plates, way, pitch = loop_of(1)
x0, x1 = float(lo[plates][:, 0].min()), float(hi[plates][:, 0].max())
gone = np.zeros(len(ids), bool)
for s in (1, -1):
    a, d = way, np.roll(way, -1, 0) - way
    q = mid[:, None, [2, 1]] - a[None]
    t = np.clip((q * d).sum(2) / (d * d).sum(1), 0, 1)
    off = np.linalg.norm(q - t[..., None] * d, axis=2).min(1)
    gone |= still & (np.minimum(s * lo[:, 0], s * hi[:, 0]) > x0 - 0.03) & (np.maximum(s * lo[:, 0], s * hi[:, 0]) < x1 + 0.03) & (off < 0.075) & (size[:, 2] < 0.2) & (size[:, 1] < 0.2)
drop = gone[lab[tri[:, 0]]]
print(f'link pieces {gone.sum()}, triangles {drop.sum()} of {len(tri)}')

# ---------------------------------------------------------------- the picture of four links on the ground

flat = way[way[:, 1] < way[:, 1].min() + 0.003]
flat = flat[np.argsort(flat[:, 0])]
start = float(flat[len(flat) // 2 - LINKS // 2, 0]) - pitch / 2
near = drop & (pos[tri][:, :, 0].min(1) > 0.8) & (pos[tri][:, :, 1].max(1) < 0.2)
near &= (pos[tri][:, :, 2].max(1) > start - 0.2) & (pos[tri][:, :, 2].min(1) < start + LINKS * pitch + 0.2)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
view = doc['bufferViews'][doc['images'][0]['bufferView']]
skin_file = os.path.join(bpy.app.tempdir, 'albedo.webp')
open(skin_file, 'wb').write(data[view.get('byteOffset', 0):view.get('byteOffset', 0) + view['byteLength']])
skin = bpy.data.images.load(skin_file)
me = bpy.data.meshes.new('links')
corners = tri[near].reshape(-1)
me.from_pydata((pos[corners] * [1, -1, 1])[:, [0, 2, 1]].tolist(), [], np.arange(len(corners)).reshape(-1, 3).tolist())
uv = me.uv_layers.new(name='UVMap')
tex = real('TEXCOORD_0')[corners]
uv.data.foreach_set('uv', np.c_[tex[:, 0], 1 - tex[:, 1]].astype(np.float32).reshape(-1))
mat = bpy.data.materials.new('links')
mat.use_nodes = True
t = mat.node_tree
b = next(k for k in t.nodes if k.type == 'BSDF_PRINCIPLED')
i = t.nodes.new('ShaderNodeTexImage')
i.image = skin
t.links.new(i.outputs['Color'], b.inputs['Base Color'])
b.inputs['Roughness'].default_value = 1
b.inputs['Specular IOR Level'].default_value = 0
me.materials.append(mat)
sc.collection.objects.link(bpy.data.objects.new('links', me))
world = bpy.data.worlds.new('w')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)    # even light: hollows get their shade
sc.world = world
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = 96
sc.render.film_transparent = True
sc.view_settings.view_transform = 'Raw'
sc.render.image_settings.file_format = 'OPEN_EXR'
sc.render.image_settings.color_mode = 'RGBA'
wide, long = x1 - x0, LINKS * pitch
sc.render.resolution_x, sc.render.resolution_y = SIZE[0] // 2, SIZE[1]
sc.render.pixel_aspect_x, sc.render.pixel_aspect_y = 1, 1
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
cam.data.type = 'ORTHO'
cam.data.clip_start, cam.data.clip_end = 0.01, 5
sc.collection.objects.link(cam)
sc.camera = cam
# the frame is filled by both sides: the pixels need not be square
ratio = (long / wide) * (sc.render.resolution_x / sc.render.resolution_y)
if ratio >= 1:
    sc.render.pixel_aspect_y = ratio
else:
    sc.render.pixel_aspect_x = 1 / ratio
cam.data.sensor_fit = 'HORIZONTAL'
cam.data.ortho_scale = wide
halves = []
for name, up in (('below', False), ('above', True)):
    cam.location = ((x0 + x1) / 2, -(start + long / 2), 2 if up else -2)
    cam.rotation_euler = (0, 0 if up else math.pi, 0)
    sc.render.filepath = os.path.join(bpy.app.tempdir, name + '.exr')
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(sc.render.filepath)
    im.colorspace_settings.name = 'Non-Color'
    a = np.array(im.pixels[:], np.float32).reshape(im.size[1], im.size[0], 4)   # rows from the tail end (v = 0) to the nose
    if not up:
        a = a[:, ::-1]                                                         # from below x runs the other way
    halves.append(a[::-1])                                                    # v runs towards the tail, as the band does on the ground
a = np.concatenate(halves, 1)
colour = a[..., :3] * np.array(SOIL, np.float32) + (1 - a[..., 3:]) * np.array(GAP, np.float32)
print('covered', round(float(a[..., 3].mean()), 2), 'mean colour', colour.mean((0, 1)).round(4))
srgb = np.where(colour <= 0.0031308, colour * 12.92, 1.055 * np.clip(colour, 1e-6, 1) ** (1 / 2.4) - 0.055)
im = bpy.data.images.new('belt', SIZE[0], SIZE[1])
im.pixels = np.concatenate([srgb, np.ones((SIZE[1], SIZE[0], 1))], 2).astype(np.float32).reshape(-1).tolist()
im.file_format = 'WEBP'
im.filepath_raw = os.path.join(bpy.app.tempdir, 'belt.webp')
im.save(quality=88)
picture = open(im.filepath_raw, 'rb').read()
assert picture[8:12] == b'WEBP'

# ---------------------------------------------------------------- the band

P, N, U, K, F = [], [], [], [], []


def quad(p, nrm, uvs, kind):
    k = len(P)
    P.extend(p); N.extend(nrm); U.extend(uvs); K.extend([[kind, 0, 0, 0]] * 4)
    face = np.cross(p[1] - p[0], p[2] - p[0]) @ (nrm[0] + nrm[2])
    F.extend([[k, k + 1, k + 2], [k, k + 2, k + 3]] if face > 0 else [[k, k + 2, k + 1], [k, k + 3, k + 2]])


for s in (1, -1):
    m = len(way)
    along = np.roll(way, -1, 0) - np.roll(way, 1, 0)
    along /= np.linalg.norm(along, axis=1)[:, None]
    out = np.stack([along[:, 1], -along[:, 0]], 1)                            # away from the loop's middle
    keep = [0]
    for i in range(1, m):                                                     # straight stretches need no cuts
        a, d = way[keep[-1]], way[(i + 1) % m] - way[keep[-1]]
        q = way[keep[-1] + 1:i + 1] - a
        if np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]).max() / np.linalg.norm(d) > FLAT or i - keep[-1] > 11:
            keep.append(i)
    rows = keep + [m]
    xa, xb = s * x0, s * x1
    at = lambda i, face, x: np.array([x, max(way[i % m][1] + out[i % m][1] * face * HALF, 0.0), way[i % m][0] + out[i % m][0] * face * HALF])
    for i, j in zip(rows, rows[1:]):
        # v of the file runs down the picture, so it falls towards the tail on the ground: trackScroll is positive
        v0, v1 = 1 - (i + 0.5) / LINKS, 1 - (j + 0.5) / LINKS
        for face, u0, u1 in ((1, 0.004, 0.496), (-1, 0.504, 0.996)):
            ni, nj = (np.array([0, out[k % m][1], out[k % m][0]]) * face for k in (i, j))
            quad([at(i, face, xa), at(i, face, xb), at(j, face, xb), at(j, face, xa)], [ni, ni, nj, nj], [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], 3 if s < 0 else 4)
        for x, u0, u1 in ((xa, 0.004, 0.03), (xb, 0.47, 0.496)):
            nx = np.array([1.0 if x == max(xa, xb) else -1.0, 0, 0])
            quad([at(i, 1, x), at(i, -1, x), at(j, -1, x), at(j, 1, x)], [nx] * 4, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], 3 if s < 0 else 4)
print('belt triangles', len(F))

# ---------------------------------------------------------------- write

blob = bytearray(data)
used = set()                                                                  # old hull arrays are dropped below


def put(b, target=None, stride=None):
    while len(blob) % 4:
        blob.append(0)
    v = {'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(b)}
    if target:
        v['target'] = target
    if stride:
        v['byteStride'] = stride
    blob.extend(b)
    doc['bufferViews'].append(v)
    return len(doc['bufferViews']) - 1


def store(acc, a, target=34962):
    a = np.ascontiguousarray(a)
    wide = a.dtype.itemsize * a.shape[1]
    pad = -wide % 4 if target == 34962 else 0
    if pad:
        a = np.concatenate([a, np.zeros((len(a), pad // a.dtype.itemsize), a.dtype)], 1)
    acc = {k: v for k, v in acc.items() if k not in ('byteOffset', 'min', 'max', 'bufferView', 'count')}
    acc.update(bufferView=put(a.tobytes(), target, wide + pad if pad else None), count=len(a))
    if acc.pop('bounds', False):
        acc['min'], acc['max'] = a[:, :3].min(0).tolist(), a[:, :3].max(0).tolist()
    doc['accessors'].append(acc)
    return len(doc['accessors']) - 1


left = tri[~drop]
have = np.unique(left)
to = np.full(len(pos), -1)
to[have] = np.arange(len(have))
old = {k: doc['accessors'][i] for k, i in prim['attributes'].items()}
prim['attributes'] = {k: store({**old[k], **({'bounds': True} if k == 'POSITION' else {})}, attrs[k][have]) for k in old}
small = len(have) < 65536
prim['indices'] = store({'componentType': 5123 if small else 5125, 'type': 'SCALAR'}, to[left].reshape(-1, 1).astype(np.uint16 if small else np.uint32), 34963)

doc['images'].append({'name': 'belt', 'mimeType': 'image/webp', 'bufferView': put(picture)})
doc.setdefault('samplers', []).append({'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497})
doc['textures'].append({'sampler': len(doc['samplers']) - 1, 'extensions': {'EXT_texture_webp': {'source': len(doc['images']) - 1}}})
doc['materials'].append({'name': 'mtlb_track', 'pbrMetallicRoughness': {'baseColorTexture': {'index': len(doc['textures']) - 1}, 'metallicFactor': 0, 'roughnessFactor': 0.8}})
f32 = lambda a: np.array(a, np.float32)
doc['meshes'][node['mesh']]['primitives'].append({
    'attributes': {
        'POSITION': store({'componentType': 5126, 'type': 'VEC3', 'bounds': True}, f32((np.array(P) - move) / unit)),
        'NORMAL': store({'componentType': 5126, 'type': 'VEC3'}, f32(N)),
        'TEXCOORD_0': store({'componentType': 5126, 'type': 'VEC2'}, f32(U)),
        '_ANIM': store({'componentType': 5121, 'type': 'VEC4'}, np.array(K, np.uint8)),
    },
    'indices': store({'componentType': 5123, 'type': 'SCALAR'}, np.array(F, np.uint16).reshape(-1, 1), 34963),
    'material': len(doc['materials']) - 1, 'mode': 4,
})

# leave out what nothing points at any more
for p in (q for m in doc['meshes'] for q in m['primitives']):
    used.update(p['attributes'].values())
    used.add(p['indices'])
kept = sorted(used)
new = {o: k for k, o in enumerate(kept)}
doc['accessors'] = [doc['accessors'][i] for i in kept]
for p in (q for m in doc['meshes'] for q in m['primitives']):
    p['attributes'] = {k: new[i] for k, i in p['attributes'].items()}
    p['indices'] = new[p['indices']]
keep = sorted({a['bufferView'] for a in doc['accessors']} | {i['bufferView'] for i in doc['images']})
packed, views = bytearray(), []
for i in keep:
    v = dict(doc['bufferViews'][i])
    while len(packed) % 4:
        packed.append(0)
    at = v.get('byteOffset', 0)
    v['byteOffset'] = len(packed)
    packed += blob[at:at + v['byteLength']]
    views.append(v)
for a in doc['accessors'] + doc['images']:
    a['bufferView'] = keep.index(a['bufferView'])
doc['bufferViews'] = views
while len(packed) % 4:
    packed.append(0)
doc['buffers'][0]['byteLength'] = len(packed)
head = json.dumps(doc, separators=(',', ':')).encode()
head += b' ' * (-len(head) % 4)
with open(OUT, 'wb') as f:
    f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(packed)))
    f.write(struct.pack('<I4s', len(head), b'JSON') + head + struct.pack('<I4s', len(packed), b'BIN\0') + packed)

card = json.load(open(SRC[:-4] + '.json', encoding='utf-8'))
card['anim']['tracks'] = True
json.dump(card, open(OUT[:-4] + '.json', 'w', encoding='utf-8'), indent=1)
print(f'trackScroll {1 / (LINKS * pitch):.3f}, {len(raw) // 1024} -> {os.path.getsize(OUT) // 1024} kB')
if '--show' in sys.argv:
    open(OUT[:-4] + '_belt.webp', 'wb').write(picture)
