"""Keeps only the named models of a .glb set, each standing at the origin.
   python3 tools/godot/domy.py in.glb out.glb name [name...]"""
import json, struct, sys

src, dst, names = sys.argv[1], sys.argv[2], sys.argv[3:]
raw = open(src, 'rb').read()
n = struct.unpack('<I', raw[12:16])[0]
doc = json.loads(raw[20:20 + n])
blob = raw[20 + n + 8:]


def renumber(kind, used):
    """Drops the unused entries of a list; returns old number -> new number."""
    order = sorted(used)
    if kind in doc:
        doc[kind] = [doc[kind][i] for i in order]
        if not doc[kind]:
            del doc[kind]
    return {old: new for new, old in enumerate(order)}


nodes = doc['nodes']
roots = [i for i, x in enumerate(nodes) if x.get('name') in names]
missing = set(names) - {nodes[i]['name'] for i in roots}
if missing:
    sys.exit(f'{src}: brak {sorted(missing)}')
for i in roots:
    for k in ('translation', 'rotation', 'scale', 'matrix'):
        nodes[i].pop(k, None)
keep, todo = set(), list(roots)
while todo:
    i = todo.pop()
    keep.add(i)
    todo += nodes[i].get('children', [])
new = renumber('nodes', keep)
for x in doc['nodes']:
    if 'children' in x:
        x['children'] = [new[c] for c in x['children']]
doc['scenes'] = [{'nodes': [new[i] for i in roots]}]
doc['scene'] = 0
doc.pop('animations', None)

new = renumber('meshes', {x['mesh'] for x in doc['nodes'] if 'mesh' in x})
for x in doc['nodes']:
    if 'mesh' in x:
        x['mesh'] = new[x['mesh']]
prims = [p for m in doc['meshes'] for p in m['primitives']]
new = renumber('materials', {p['material'] for p in prims if 'material' in p})
for p in prims:
    if 'material' in p:
        p['material'] = new[p['material']]


def pictures(o):
    """Every {index: texture} inside the materials."""
    if isinstance(o, dict):
        for k, v in o.items():
            if k.endswith('Texture') and isinstance(v, dict) and 'index' in v:
                yield v
            yield from pictures(v)
    elif isinstance(o, list):
        for v in o:
            yield from pictures(v)


refs = list(pictures(doc.get('materials', [])))
new = renumber('textures', {t['index'] for t in refs})
for t in refs:
    t['index'] = new[t['index']]
holders = [h for t in doc.get('textures', []) for h in [t, *t.get('extensions', {}).values()] if 'source' in h]
new = renumber('images', {h['source'] for h in holders})
for h in holders:
    h['source'] = new[h['source']]
new = renumber('accessors', {a for p in prims for a in [*p['attributes'].values(), *([p['indices']] if 'indices' in p else [])]})
for p in prims:
    p['attributes'] = {k: new[a] for k, a in p['attributes'].items()}
    if 'indices' in p:
        p['indices'] = new[p['indices']]
views = [*doc['accessors'], *[i for i in doc.get('images', []) if 'bufferView' in i]]
new = renumber('bufferViews', {v['bufferView'] for v in views})
for v in views:
    v['bufferView'] = new[v['bufferView']]
out = bytearray()
for v in doc['bufferViews']:
    at = v.get('byteOffset', 0)
    out += b'\0' * (-len(out) % 4)
    v['byteOffset'] = len(out)
    out += blob[at:at + v['byteLength']]
out += b'\0' * (-len(out) % 4)
doc['buffers'] = [{'byteLength': len(out)}]
head = json.dumps(doc, separators=(',', ':')).encode()
head += b' ' * (-len(head) % 4)
with open(dst, 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(head) + 8 + len(out)))
    f.write(struct.pack('<II', len(head), 0x4E4F534A) + head)
    f.write(struct.pack('<II', len(out), 0x004E4942) + out)
