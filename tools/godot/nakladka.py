"""Adds to the Godot copies of the vehicles what tools/godot/brud.py found (godot/wear/*.bin): further UV sets tell
   vehicle.gdshader how far the nearest sharp edge is, how open the place is, whether it is field paint and where it is on the vehicle.
   python3 tools/godot/nakladka.py model.glb [model.glb...]   (in place; needs only Python itself)
   TEXCOORD_2 + 3 = three distances to the edges of the triangle (metres, 9 when not sharp), openness 0..1
   TEXCOORD_4 + 5 = field paint 0..1, height over the ground, across, along (metres, with the turret facing ahead)"""
import array, json, math, os, struct, sys, zlib

WEAR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'godot', 'wear')
SIZE = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}; PARTS = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def cover(path):
    name = os.path.basename(path)[:-4]; found = os.path.join(WEAR, name + '.bin')
    if not os.path.exists(found): return
    raw = open(path, 'rb').read(); n = struct.unpack('<I', raw[12:16])[0]; doc = json.loads(raw[20:20 + n]); blob = bytearray(raw[20 + n + 8:][:doc['buffers'][0]['byteLength']])
    if any('TEXCOORD_2' in p['attributes'] for m in doc['meshes'] for p in m['primitives']): return
    wear = zlib.decompress(open(found, 'rb').read()); at = 0
    side = path[:-4] + '.json'; side = json.load(open(side)) if os.path.exists(side) else {}; turret = side.get('turretPivot', (0, 0, 0)); gun = side.get('gunPivot')

    def rows(i):
        a = doc['accessors'][i]; v = doc['bufferViews'][a['bufferView']]; w = SIZE[a['componentType']] * PARTS[a['type']]; s = v.get('byteOffset', 0) + a.get('byteOffset', 0); step = v.get('byteStride') or w
        return [bytes(blob[s + k * step:s + k * step + w]) for k in range(a['count'])]

    def add(data, **a):
        blob.extend(b'\0' * (-len(blob) % 4)); doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data)}); blob.extend(data)
        doc['accessors'].append({'bufferView': len(doc['bufferViews']) - 1, **a}); return len(doc['accessors']) - 1

    where = {}
    for q in doc['nodes']:
        if 'mesh' in q:
            k = q.get('name', '').lower(); t = q.get('translation', (0, 0, 0))
            if k == 'turret' and 'turretPivot' in side: t = turret
            if k == 'gun' and gun: t = [gun[i] + turret[i] for i in range(3)]
            where.setdefault(q['mesh'], t)
    for k, m in enumerate(doc['meshes']):
        off = where.get(k, (0, 0, 0))
        for p in m['primitives']:
            attr = p['attributes']; pos = [struct.unpack('<3f', b) for b in rows(attr['POSITION'])]
            corners, tris = struct.unpack_from('<2I', wear, at); at += 8
            open_ = wear[at:at + corners]; paint = wear[at + corners:at + 2 * corners]; sharp = wear[at + 2 * corners:at + 2 * corners + tris]; at += 2 * corners + tris
            idx = [int.from_bytes(b, 'little') for b in rows(p['indices'])] if 'indices' in p else list(range(len(pos)))
            if corners != len(pos) or tris * 3 != len(idx): raise SystemExit('%s: godot/wear is of another version of this model, run tools/godot/brud.py' % name)
            made = {}; old = []; edge = array.array('f'); new = array.array('I')
            for f in range(tris):
                t = idx[f * 3:f * 3 + 3]; bits = sharp[f]; d = [None, None, None]
                if bits:
                    a, b, c = pos[t[0]], pos[t[1]], pos[t[2]]; u = (b[0] - a[0], b[1] - a[1], b[2] - a[2]); w = (c[0] - a[0], c[1] - a[1], c[2] - a[2])
                    twice = math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]); q = (a, b, c)
                    for i in range(3):
                        if bits >> i & 1: d[i] = twice / max(math.dist(q[(i + 1) % 3], q[(i + 2) % 3]), 1e-6)
                for i in range(3):
                    e = tuple(9.0 if d[j] is None else (d[j] if i == j else 0.0) for j in range(3)); key = (t[i], e); g = made.get(key)
                    if g is None: g = made[key] = len(old); old.append(t[i]); edge.extend(e)
                    new.append(g)
            for name_ in list(attr):
                a = doc['accessors'][attr[name_]]; r = rows(attr[name_]); w = len(r[0]); pad = b'\0' * (-w % 4)
                data = b''.join(r[i] + pad for i in old); extra = {q: a[q] for q in ('normalized', 'min', 'max') if q in a}
                attr[name_] = add(data, componentType=a['componentType'], type=a['type'], count=len(old), **extra)
                if pad: doc['bufferViews'][-1]['byteStride'] = w + len(pad)
            sets = [array.array('f') for _ in range(4)]
            for n_, i in enumerate(old):
                x, y, z = pos[i]; e = edge[n_ * 3:n_ * 3 + 3]
                sets[0].extend(e[:2]); sets[1].extend((e[2], open_[i] / 255)); sets[2].extend((paint[i] / 255, y + off[1])); sets[3].extend((x + off[0], z + off[2]))
            for i, s in enumerate(sets): attr['TEXCOORD_%d' % (i + 2)] = add(s.tobytes(), componentType=5126, type='VEC2', count=len(old))
            p['indices'] = add(new.tobytes(), componentType=5125, type='SCALAR', count=len(new))
    # what nothing points at any more goes away
    used = {}; out = bytearray(); keep = {i for m in doc['meshes'] for p in m['primitives'] for i in [*p['attributes'].values(), p['indices']]}
    views = {doc['accessors'][i]['bufferView'] for i in keep} | {i['bufferView'] for i in doc.get('images', []) if 'bufferView' in i}
    if doc.get('animations') or doc.get('skins'): raise SystemExit(name + ': moving bones are not expected in a vehicle')
    for i in sorted(views):
        v = doc['bufferViews'][i]; out.extend(b'\0' * (-len(out) % 4)); s = v.get('byteOffset', 0); used[i] = len(used); data = blob[s:s + v['byteLength']]; v['byteOffset'] = len(out); out.extend(data)
    doc['bufferViews'] = [doc['bufferViews'][i] for i in sorted(views)]; order = {i: k for k, i in enumerate(sorted(keep))}; doc['accessors'] = [doc['accessors'][i] for i in sorted(keep)]
    for a in doc['accessors']: a['bufferView'] = used[a['bufferView']]
    for i in doc.get('images', []):
        if 'bufferView' in i: i['bufferView'] = used[i['bufferView']]
    for m in doc['meshes']:
        for p in m['primitives']: p['attributes'] = {q: order[i] for q, i in p['attributes'].items()}; p['indices'] = order[p['indices']]
    out.extend(b'\0' * (-len(out) % 4)); doc['buffers'] = [{'byteLength': len(out)}]; head = json.dumps(doc, separators=(',', ':')).encode(); head += b' ' * (-len(head) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(head) + 8 + len(out))); f.write(struct.pack('<II', len(head), 0x4E4F534A) + head); f.write(struct.pack('<II', len(out), 0x004E4942) + out)


for f in sys.argv[1:]: cover(f)
