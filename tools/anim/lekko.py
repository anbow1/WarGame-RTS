#!/usr/bin/env python3
"""The browser version's soldiers, public/models/rts/inf_{pl,us,ru}.glb (and with --ultra,
inf_{pl,us,ru}_ultra.glb), out of the PC program's (godot/people, ludzie.py).

  python3 tools/anim/lekko.py [--ultra] [pl us ru]

The same three men an army and the same movements, lighter: the middle level of detail in one mesh with the
rifle ("a", "b", "c"), one man with the launcher ("at"), one for far away ("lod"), small numbers instead of
large ones, pictures half the size without roughness. With --ultra the file also carries the full-detail
meshes ("full_a", "full_b", "full_c", "full_at") and keeps the source picture size at higher WEBP quality.
"""
import io
import json
import os
import struct
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(HERE)); sys.path.insert(0, HERE)
from chwyt import Glb  # noqa: E402

SKLAD = {'a': ('a1', 'rifle1'), 'b': ('b1', 'rifle1'), 'c': ('c1', 'rifle1'), 'at': ('b1', 'tube1'), 'lod': ('a2',)}
SKLAD_ULTRA = {**SKLAD, 'full_a': ('a', 'rifle'), 'full_b': ('b', 'rifle'), 'full_c': ('c', 'rifle'), 'full_at': ('b', 'tube')}
OBRAZEK = (2048, 1024)
OBRAZEK_JAKOSC = (('kolor', 86), ('wypuklosc', 72))
OBRAZEK_JAKOSC_ULTRA = (('kolor', 90), ('wypuklosc', 85))
MAX_PUNKTOW = 65536


def mniej(T, V, eps):
    """indices of the keys that the straight line between their neighbours would miss"""
    zost = {0, len(T) - 1}; stos = [(0, len(T) - 1)]
    while stos:
        p, k = stos.pop()
        if k - p < 2: continue
        u = ((T[p + 1:k] - T[p]) / (T[k] - T[p]))[:, None]; e = np.abs(V[p] + (V[k] - V[p]) * u - V[p + 1:k]).max(1); i = int(e.argmax())
        if e[i] > eps: zost.add(p + 1 + i); stos += [(p, p + 1 + i), (p + 1 + i, k)]
    return sorted(zost)


def lekko(armia, ultra=False):
    g = Glb(os.path.join(ROOT, 'godot', 'people', armia + '.glb')); j = g.j; b = bytearray(); widoki, acc = [], []; juz = {}
    def dodaj(x, typ, ct, cel=None, **wiecej):
        d = x.tobytes(); k = (d, typ, ct)
        if k in juz: return juz[k]
        b.extend(b'\0' * (-len(b) % 4)); v = dict(buffer=0, byteOffset=len(b), byteLength=len(d)); b.extend(d)
        if cel: v['target'] = cel
        if cel == 34962: v['byteStride'] = x.nbytes // len(x)
        widoki.append(v); acc.append(dict(bufferView=len(widoki) - 1, componentType=ct, count=x.size if typ == 'SCALAR' else len(x), type=typ, **wiecej)); juz[k] = len(acc) - 1; return juz[k]
    # men with their weapons in one mesh
    sklad = SKLAD_ULTRA if ultra else SKLAD
    po = {m['name']: m['primitives'][0] for m in j['meshes']}; siatki = []
    for n, z in sklad.items():
        c = [[g.acc(po[q]['attributes'][a]) for a in ('POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0')] + [g.acc(po[q]['indices']).astype(int).reshape(-1)] for q in z]; o = np.cumsum([0] + [len(x[0]) for x in c]); ix = np.concatenate([x[5] + o[i] for i, x in enumerate(c)])
        P, N, U, J, W = (np.concatenate([x[i] for x in c]) for i in range(5)); W = np.round(W * (255 if W.max() <= 1 else 1)); N4 = np.c_[np.round(np.clip(N, -1, 1) * 127), np.zeros(len(N))]; P = P.astype('<f4')
        assert len(P) < MAX_PUNKTOW, f'{armia}/{n}: {len(P)} points does not fit in u16'
        at = dict(POSITION=dodaj(P, 'VEC3', 5126, 34962, min=P.min(0).tolist(), max=P.max(0).tolist()), NORMAL=None, TEXCOORD_0=dodaj(np.round(np.clip(U, 0, 1) * 65535).astype('<u2'), 'VEC2', 5123, 34962, normalized=True),
                  JOINTS_0=dodaj(J.astype('u1'), 'VEC4', 5121, 34962), WEIGHTS_0=dodaj(W.astype('u1'), 'VEC4', 5121, 34962, normalized=True)); at['NORMAL'] = dodaj(N4.astype('i1'), 'VEC3', 5120, 34962, normalized=True)
        siatki.append(dict(name=n, primitives=[dict(attributes=at, indices=dodaj(ix.astype('<u2'), 'SCALAR', 5123, 34963), material=0)])); print('  ', n, len(ix) // 3, 'triangles', len(P), 'points')
    stare = [i for i, n in enumerate(j['nodes']) if 'mesh' in n]
    assert len(stare) >= len(siatki), f'{armia}: {len(stare)} mesh nodes, need {len(siatki)}'
    skora = j['nodes'][stare[0]]['skin']; ojciec = next(n for n in j['nodes'] if stare[0] in n.get('children', [])); ojciec['children'] = [c for c in ojciec['children'] if c not in stare]
    for i in stare: j['nodes'][i] = dict(name='-')
    for i, m in zip(stare, siatki): j['nodes'][i] = dict(name=m['name'], mesh=siatki.index(m), skin=skora); ojciec['children'].append(i)
    j['meshes'] = siatki; j['skins'][skora]['inverseBindMatrices'] = dodaj(g.acc(j['skins'][skora]['inverseBindMatrices']).astype('<f4'), 'MAT4', 5126)
    # movements
    przed = len(b)
    for a in j['animations']:
        s2 = []
        for c in a['channels']:
            s = a['samplers'][c['sampler']]; T, V = g.acc(s['input']).reshape(-1).astype('<f4'), g.acc(s['output']); obrot = c['target']['path'] == 'rotation'
            if c['target']['path'] == 'scale': continue
            z = mniej(T, V, 0.003 if obrot else 0.0015)
            if len(z) == 2 and np.abs(V[0] - V[-1]).max() < 1e-4: z = [0]
            t = T[z]; wy = dodaj(np.round(V[z] * 32767).astype('<i2'), 'VEC4', 5122, normalized=True) if obrot else dodaj(V[z].astype('<f4'), 'VEC3', 5126); s2.append((c['target'], dict(input=dodaj(t, 'SCALAR', 5126, min=[float(t[0])], max=[float(t[-1])]), output=wy, interpolation='LINEAR')))
        a['samplers'] = [s for _, s in s2]; a['channels'] = [dict(sampler=i, target=t) for i, (t, _) in enumerate(s2)]
    print('  ', len(j['animations']), 'movements', (len(b) - przed) // 1024, 'kB')
    # pictures
    obrazy = []
    jakosc = OBRAZEK_JAKOSC_ULTRA if ultra else OBRAZEK_JAKOSC
    for i, (n, q) in enumerate(jakosc):
        v = j['bufferViews'][j['images'][i]['bufferView']]; im = Image.open(io.BytesIO(bytes(g.b[v['byteOffset']:v['byteOffset'] + v['byteLength']]))).convert('RGBA'); im = Image.fromarray(np.asarray(im)[..., :3])
        if not ultra: im = im.resize(OBRAZEK, Image.LANCZOS)
        f = io.BytesIO(); im.save(f, 'WEBP', quality=q, method=6); d = f.getvalue()
        b.extend(b'\0' * (-len(b) % 4)); widoki.append(dict(buffer=0, byteOffset=len(b), byteLength=len(d))); b.extend(d); obrazy.append(dict(bufferView=len(widoki) - 1, mimeType='image/webp', name=n)); print('  ', n, im.size, len(d) // 1024, 'kB')
    j.update(images=obrazy, bufferViews=widoki, accessors=acc, extensionsUsed=['EXT_texture_webp', 'KHR_mesh_quantization'], extensionsRequired=['EXT_texture_webp', 'KHR_mesh_quantization'])
    b.extend(b'\0' * (-len(b) % 4)); j['buffers'] = [dict(byteLength=len(b))]; h = json.dumps(j, separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4); suffix = '_ultra' if ultra else ''; out = os.path.join(ROOT, 'public', 'models', 'rts', f'inf_{armia}{suffix}.glb')
    with open(out, 'wb') as f: f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(h) + len(b)) + struct.pack('<I4s', len(h), b'JSON') + h + struct.pack('<I4s', len(b), b'BIN\0') + b)
    print(out, os.path.getsize(out) // 1024, 'kB')


if __name__ == '__main__':
    args = sys.argv[1:]
    ultra = '--ultra' in args
    armies = [a for a in args if a != '--ultra'] or ['pl', 'us', 'ru']
    for a in armies: print(a, '(ultra)' if ultra else ''); lekko(a, ultra=ultra)
