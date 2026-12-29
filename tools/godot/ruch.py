"""Gives the Godot version what it needs to turn wheels, belts and ramps: its importer drops the
   custom `_ANIM` attribute (src/rts/render/vehicleAnim.ts), so kind and group go into the second UV set.
   python3 tools/godot/ruch.py model.glb [model.glb...]   (in place)"""
import json, struct, sys

for path in sys.argv[1:]:
    raw = open(path, 'rb').read()
    n = struct.unpack('<I', raw[12:16])[0]
    doc = json.loads(raw[20:20 + n])
    blob = bytearray(raw[20 + n + 8:])
    blob = blob[:doc['buffers'][0]['byteLength']]
    done, changed = {}, False
    for m in doc.get('meshes', []):
        for p in m['primitives']:
            at = p['attributes']
            # further UV sets are not used by any of the materials, and must not be taken for kinds
            for k in [k for k in at if k.startswith('TEXCOORD_') and k != 'TEXCOORD_0']:
                del at[k]
                changed = True
            if '_ANIM' not in at:
                continue
            old = at.pop('_ANIM')
            if old not in done:
                a = doc['accessors'][old]
                v = doc['bufferViews'][a['bufferView']]
                kind, size = {5121: ('4B', 4), 5126: ('4f', 16)}[a['componentType']]
                start = v.get('byteOffset', 0) + a.get('byteOffset', 0)
                step = v.get('byteStride', size)
                blob += b'\0' * (-len(blob) % 4)
                doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': a['count'] * 8})
                for i in range(a['count']):
                    x, y, *_ = struct.unpack_from('<' + kind, blob, start + i * step)
                    blob += struct.pack('<2f', round(x), round(y))
                doc['accessors'].append({'bufferView': len(doc['bufferViews']) - 1, 'componentType': 5126, 'count': a['count'], 'type': 'VEC2'})
                done[old] = len(doc['accessors']) - 1
            at['TEXCOORD_1'] = done[old]
    if not done and not changed:
        continue
    blob += b'\0' * (-len(blob) % 4)
    doc['buffers'] = [{'byteLength': len(blob)}]
    head = json.dumps(doc, separators=(',', ':')).encode()
    head += b' ' * (-len(head) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(head) + 8 + len(blob)))
        f.write(struct.pack('<II', len(head), 0x4E4F534A) + head)
        f.write(struct.pack('<II', len(blob), 0x004E4942) + blob)
