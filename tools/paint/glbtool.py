"""Minimal GLB reader/writer for repainting: swap image bytes and material colours, keep everything else.

    import glbtool as G
    g = G.Glb.load(path)
    img = g.image_bytes(i)               # raw bytes of image i (jpeg / png / ktx2)
    g.set_image(i, jpeg_bytes, 'image/jpeg')   # also drops KHR_texture_basisu from textures that used it
    g.save(path)
Run with `python -I` (no site dirs needed beyond PIL / numpy).
"""
import json
import struct


class Glb:
    def __init__(self, j, blobs):
        self.j = j
        self.blobs = blobs  # one bytes per bufferView

    @staticmethod
    def load(path):
        d = open(path, 'rb').read()
        assert d[:4] == b'glTF'
        jl = struct.unpack('<I', d[12:16])[0]
        j = json.loads(d[20:20 + jl])
        off = 20 + jl
        bl = struct.unpack('<I', d[off:off + 4])[0]
        binc = d[off + 8:off + 8 + bl]
        blobs = [binc[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']] for v in j['bufferViews']]
        return Glb(j, blobs)

    def image_bytes(self, i):
        return self.blobs[self.j['images'][i]['bufferView']]

    def set_image(self, i, data, mime):
        im = self.j['images'][i]
        self.blobs[im['bufferView']] = data
        old = im.get('mimeType')
        im['mimeType'] = mime
        if old == 'image/ktx2' and mime != 'image/ktx2':
            for t in self.j.get('textures', []):
                ext = t.get('extensions', {}).get('KHR_texture_basisu')
                if ext and ext['source'] == i:
                    t['source'] = i
                    del t['extensions']['KHR_texture_basisu']
                    if not t['extensions']:
                        del t['extensions']
            if not any('KHR_texture_basisu' in t.get('extensions', {}) for t in self.j.get('textures', [])):
                for k in ('extensionsUsed', 'extensionsRequired'):
                    if k in self.j and 'KHR_texture_basisu' in self.j[k]:
                        self.j[k].remove('KHR_texture_basisu')
                        if not self.j[k]:
                            del self.j[k]

    def save(self, path):
        out = bytearray()
        for v, b in zip(self.j['bufferViews'], self.blobs):
            while len(out) % 4:
                out.append(0)
            v['byteOffset'] = len(out)
            v['byteLength'] = len(b)
            out += b
        while len(out) % 4:
            out.append(0)
        self.j['buffers'] = [{'byteLength': len(out)}]
        js = json.dumps(self.j, separators=(',', ':')).encode()
        while len(js) % 4:
            js += b' '
        total = 12 + 8 + len(js) + 8 + len(out)
        with open(path, 'wb') as f:
            f.write(b'glTF' + struct.pack('<II', 2, total))
            f.write(struct.pack('<I', len(js)) + b'JSON' + js)
            f.write(struct.pack('<I', len(out)) + b'BIN\x00' + bytes(out))


# ---- helpers added for the camo repaint ------------------------------------------------------

import numpy as np  # noqa: E402

_CT = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}
_NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def read_accessor(g, ai):
    a = g.j['accessors'][ai]
    v = g.j['bufferViews'][a['bufferView']]
    dt = np.dtype(_CT[a['componentType']])
    n = _NC[a['type']]
    raw = g.blobs[a['bufferView']]
    off = a.get('byteOffset', 0)
    stride = v.get('byteStride') or dt.itemsize * n
    out = np.empty((a['count'], n), dt)
    for c in range(n):
        out[:, c] = np.ndarray((a['count'],), dt, raw, off + c * dt.itemsize, (stride,))
    return out


def add_buffer_view(g, data, target=None):
    v = {'buffer': 0, 'byteOffset': 0, 'byteLength': len(data)}
    if target:
        v['target'] = target
    g.j['bufferViews'].append(v)
    g.blobs.append(bytes(data))
    return len(g.blobs) - 1


def add_image_texture(g, data, mime):
    """Appends an image + texture, returns the texture index."""
    bv = add_buffer_view(g, data)
    g.j.setdefault('images', []).append({'bufferView': bv, 'mimeType': mime})
    g.j.setdefault('textures', []).append({'source': len(g.j['images']) - 1})
    return len(g.j['textures']) - 1


def set_uv(g, prim, uv):
    """Replaces TEXCOORD_0 of a primitive with a fresh float accessor."""
    bv = add_buffer_view(g, np.ascontiguousarray(uv, np.float32).tobytes(), 34962)
    g.j['accessors'].append({'bufferView': bv, 'componentType': 5126, 'count': len(uv), 'type': 'VEC2'})
    prim['attributes']['TEXCOORD_0'] = len(g.j['accessors']) - 1
