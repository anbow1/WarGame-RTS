#!/usr/bin/env python3
"""Rewrites a .glb whose corners are packed into small integers (KHR_mesh_quantization, which Godot
cannot read) with ordinary floats.   rozpakuj.py in.glb out.glb"""
import json, struct, sys
from array import array

KIND = {5120: ('b', 127), 5121: ('B', 255), 5122: ('h', 32767), 5123: ('H', 65535), 5126: ('f', 1)}
SIZE = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
src = open(sys.argv[1], 'rb').read()
n = struct.unpack('<I', src[12:16])[0]
doc = json.loads(src[20:20 + n])
data = bytearray(src[28 + n:])
done = set()
for mesh in doc['meshes']:
    for prim in mesh['primitives']:
        for i in prim['attributes'].values():
            acc = doc['accessors'][i]
            if i in done or acc['componentType'] == 5126:
                continue
            done.add(i)
            code, top = KIND[acc['componentType']]
            view = doc['bufferViews'][acc['bufferView']]
            count = SIZE[acc['type']]
            width = struct.calcsize(code) * count
            step = view.get('byteStride') or width
            start = view.get('byteOffset', 0) + acc.get('byteOffset', 0)
            out = array('f')
            for k in range(acc['count']):
                v = struct.unpack_from('<' + code * count, data, start + k * step)
                out.extend(max(q / top, -1.0) if acc.get('normalized') else float(q) for q in v)
            while len(data) % 4:
                data.append(0)
            doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(data), 'byteLength': len(out) * 4, 'target': 34962})
            data += out.tobytes()
            acc.update(bufferView=len(doc['bufferViews']) - 1, byteOffset=0, componentType=5126)
            acc.pop('normalized', None)
            if 'min' in acc:
                acc['min'] = [min(out[c::count]) for c in range(count)]
                acc['max'] = [max(out[c::count]) for c in range(count)]
for key in ('extensionsUsed', 'extensionsRequired'):
    if key in doc:
        doc[key] = [e for e in doc[key] if e != 'KHR_mesh_quantization']
        if not doc[key]:
            del doc[key]
while len(data) % 4:
    data.append(0)
doc['buffers'][0]['byteLength'] = len(data)
head = json.dumps(doc, separators=(',', ':')).encode()
head += b' ' * (-len(head) % 4)
with open(sys.argv[2], 'wb') as f:
    f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(data)))
    f.write(struct.pack('<I4s', len(head), b'JSON') + head + struct.pack('<I4s', len(data), b'BIN\0') + data)
