#!/usr/bin/env python3
"""Forest floor and meadow from Poly Haven: ferns, stumps, logs, boulders (simplified) and grass tufts (photographed onto cards).
  python3 wypiecz-runo.py <folder with downloaded models> <folder with ground photos> <output folder>
"""
import importlib.util, json, os, sys
import numpy as np
from PIL import Image
WE, ZI, WY = sys.argv[1:4]
sys.argv = [sys.argv[0], WE, WY, '-']
sp = importlib.util.spec_from_file_location('wl', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'wypiecz-las.py')); w = importlib.util.module_from_spec(sp); sp.loader.exec_module(w)

# name: source, nodes, triangles near / far, scale
RZECZY = {'paproc': ('fern_02', (0, 1, 2, 3), (520, 160), 1.5), 'pniak': ('tree_stump_01', (0,), (1600, 260), 1.0), 'kloda': ('dead_tree_trunk', (0,), (2600, 420), 1.0), 'glaz': ('boulder_01', (0,), (1800, 260), 1.0), 'siewka': ('shrub_02', (0, 1, 2, 3), (1500, 420), 1.0)}
opis = {}
for nz, (k, nry, il, sk) in RZECZY.items():
    g = w.Gltf(k); opis[nz] = []
    for nr in nry:
        cz = list(g.czesci(nr)); m, P, N, U, I = cz[0]; P = P - np.array([np.median(P[:, 0]), max(P[:, 1].min(), 0), np.median(P[:, 2])], 'f4'); P = P * sk
        for lod in range(2):
            p, n, u, i = w.uprosc(P, N, U, I, il[lod], (0.02, 0.2)[lod]); a = np.clip(0.45 + 0.55 * p[:, 1] / max(p[:, 1].max() * 0.5, 0.05), 0, 1); v = np.concatenate([p, n, u, a[:, None]], 1).astype('<f4')
            f = f'{nz}_{nr}_l{lod}'; v.tofile(f'{WY}/{f}_v.f32'); i.astype('<i4').tofile(f'{WY}/{f}_i.f32')
            print(f, 'trójkątów', len(i), 'z', len(I), 'wymiar', np.ptp(p, axis=0).round(2))
        opis[nz].append(nr)
    kol = np.asarray(Image.open(g.obraz(m)).convert('RGB')).astype('f4') / 255; al = f'{g.d}textures/{m["name"]}_ALFA.png'
    if os.path.exists(al): A = w.szary(al)[..., None]; kol = np.concatenate([w.dopelnij(kol, (A > 0.2).astype('f4')), A], 2)
    w.zapisz(f'{WY}/{nz}_k.webp', kol, 90); Image.open(g.obraz(m, 'normalTexture')).convert('RGB').save(f'{WY}/{nz}_n.webp', quality=90)
# grass: five tufts seen from the side, 512x256 each, in one picture
T = [('grass_medium_01', x) for x in ('large_a', 'large_b', 'large_c', 'mid_a')] + [('grass_medium_02', x) for x in ('_b', '_d', '_e', '_c')]; B = 512; X = np.zeros((B * 2, B * 4, 4), 'f4'); opis['trawa'] = []
for q, (k, nn) in enumerate(T):
    g = w.Gltf(k); wz = [n for n in g.j['nodes'] if 'mesh' in n]; nr = next(i for i, n in enumerate(wz) if nn in n['name']); m, P, N, U, I = list(g.czesci(nr))[0]; kol = np.asarray(Image.open(g.obraz(m)).convert('RGB')); al = w.szary(f'{g.d}textures/{m["name"]}_ALFA.png')
    lo, hi = np.percentile(P, 0.5, 0), np.percentile(P, 99.8, 0); r = max(hi[0] - lo[0], hi[1] - 0.0) / 2 * 1.02; w.PL.start(B * 3, B * 3); w.PR['M'].write(w.rzut(np.array([1., 0, 0]), np.array([0, 1., 0]), np.array([0, 0, 1.]), np.array([(lo[0] + hi[0]) / 2, r, 0]), r, r)); w.PR['puch'].value = 0; w.PR['prog'].value = 0.4; w.PR['wzm'].value = (1, 1, 1); w.PR['srodek'].value = (0, 0, 0); w.PR['T'].value = 0
    w.tekstura(kol, al).use(0); w.ctx.vertex_array(w.PR, [(w.ctx.buffer(np.concatenate([P, N, U, np.ones((len(P), 1))], 1).astype('f4').tobytes()), '3f 3f 2f 1f', 'p', 'n', 'u', 'a')], w.ctx.buffer(I.astype('u4').tobytes())).render()
    o, _ = w.PL.wez(3); li = (o[..., :3] ** 2.2) @ np.array([.3, .6, .1]); o[..., :3] *= np.minimum((0.115 / li[o[..., 3] > 0.5].mean()) ** (1 / 2.2), 2.5) # every tuft equally bright, the field gives the colour
    o[..., 3] = w.pokrycie(o[..., 3]); X[q // 4 * B:q // 4 * B + B, q % 4 * B:q % 4 * B + B] = o; opis['trawa'].append(round(float(r * 2), 3))
A = (X[..., 3:] > 0).astype('f4'); X[..., :3] = w.dopelnij(X[..., :3], A); s = (X[..., :3] * A).sum((0, 1)) / A.sum(); opis['trawa_kolor'] = [float(x) for x in s]; w.zapisz(f'{WY}/trawa_k.webp', X, 90)
for n in ('forrest_ground_01', 'forrest_ground_03'):
    for a, b in (('Diffuse', 'k'), ('nor_gl', 'n')): Image.open(f'{ZI}/{n}_{a}.jpg').convert('RGB').save(f'{WY}/{n}_{b}.webp', quality=88)
json.dump(opis, open(f'{WY}/runo.json', 'w')); print(opis)
