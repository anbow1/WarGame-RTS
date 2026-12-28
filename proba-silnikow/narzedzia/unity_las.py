"""The forest for Unity: dane/las (the same pictures, shapes and places as in Godot) -> Resources/dane/las.bytes and Resources/tex/las_*.
Distances, wind and cells are those of godot/las.gd. z changes sign, pictures count from the bottom."""
import hashlib, json, os
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image
import miejsca

LAS = os.path.join(miejsca.DANE, 'las'); LISC, PIEN, RUNO, DAL = range(4)
IGLASTE = ('swierk_a', 'swierk_b', 'sosna_a', 'sosna_b'); LISCIASTE = ('lisc_a', 'lisc_b'); KRZAKI = ('krzak_a', 'krzak_b')
# name: distances of the three levels, wind, light through the leaves
DRZEWA = {**{n: ([80, 260, 620], 0.3, 0.3) for n in IGLASTE}, **{n: ([80, 260, 620], 0.35, 0.55) for n in LISCIASTE}, 'mlody': ([35, 120, 260], 0.8, 0.35), **{n: ([35, 110, 240], 1.0, 0.55) for n in KRZAKI}}
RZECZY = {**{'paproc_%d' % i: ([22, 95], RUNO) for i in range(4)}, **{'siewka_%d' % i: ([30, 130], RUNO) for i in range(4)}, 'pniak_0': ([35, 220], PIEN), 'kloda_0': ([35, 220], PIEN), 'glaz_0': ([35, 400], PIEN)}
WSZ = 1e9


def zapisz(Pisz, res, srodek):
    tex, zad, mat, siatki = {}, [], [], []

    def tekstura(plik, klamra, normalna):
        b = open(os.path.join(LAS, plik + '.webp'), 'rb').read(); k = hashlib.md5(b).digest()
        if k not in tex: # branches and dead twigs share a picture
            tex[k] = 'las_%s_%s%s' % ('c' if klamra else 'r', plik[:-2], '_nrm' if normalna else '_k'); zad.append((plik, tex[k]))
        return tex[k]

    def material(k, rodz, od, do, wiatr=0, przeswit=0, r=0, h=(0, 0), wys=0, n=None):
        kl = rodz != PIEN; mat.append((tekstura(k + '_k', kl, False), tekstura(k + '_n', kl, True), rodz, [wiatr, przeswit, od, do, r, *h, wys])); return len(mat) - 1

    def ksztalt(plik, ile):
        v = np.fromfile(os.path.join(LAS, plik + '_v.f32'), '<f4').reshape(-1, ile); i = np.fromfile(os.path.join(LAS, plik + '_i.f32'), '<i4').reshape(-1, 3)[:, ::-1]; n = len(v)
        no, uv, ao = (v[:, 3:6], v[:, 6:8], v[:, 8]) if ile == 9 else (np.tile([0, 1, 0], (n, 1)), v[:, 3:5], np.ones(n))
        return v[:, :3] * [1, 1, -1], no * [1, 1, -1], uv * [1, -1] + [0, 1], ao, i

    def siatka(cz): # cz: [(material, shape)]
        b = np.cumsum([0] + [len(s[0]) for _, s in cz]); siatki.append(([np.concatenate([s[q] for _, s in cz]) for q in range(4)], [(m, (s[4] + o).reshape(-1)) for (m, s), o in zip(cz, b)])); return len(siatki) - 1

    gat = {}
    for n, (zas, wiatr, prz) in DRZEWA.items():
        o = json.load(open(os.path.join(LAS, n + '.json'))); poz = []
        for l in range(3):
            od = zas[l - 1] if l else 0
            cz = [(material('%s_l%d' % (n, l), LISC, od, zas[l], wiatr, prz), ksztalt('%s_l%d' % (n, l), 5))] + [(material('%s_%s' % (n, p['rodz']), PIEN, od, zas[l], wiatr), ksztalt(p['plik'], 9)) for p in o['pnie'] if p['lod'] == l]
            poz.append((siatka(cz), od, zas[l], 128 if l == 2 else 64, 1))
        d = o['dal']; kw = (np.array([[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0.]]), np.tile([0, 1, 0], (4, 1)), np.zeros((4, 2)), np.ones(4), np.array([[0, 2, 1], [0, 3, 2]]))
        poz.append((siatka([(material(n + '_dal', DAL, zas[2], WSZ, 0, 0.35, d['r'], d['h'], o['wys']), kw)]), zas[2], WSZ, 256, 1)); gat[n] = (poz, max(d['r'] * 1.5, o['wys'] * 1.05))
    for n, (zas, rodz) in RZECZY.items():
        poz = []; r = 0; pl = n[:-2]
        for l in range(2):
            od = zas[0] if l else 0; s = ksztalt('%s_l%d' % (n, l), 9); r = max(r, np.linalg.norm(s[0], axis=1).max())
            poz.append((siatka([(material(pl, rodz, od, zas[l], 1 if rodz == RUNO else 0, 0.4 if rodz == RUNO else 0), s)]), od, zas[l], 64, 0 if pl == 'paproc' else 1))
        gat[n] = (poz, r)

    w = Pisz(); w.i(0x4C41, len(mat))
    for k, no, rodz, p in mat: w.s(k); w.s(no); w.i(rodz); w.f(*p)
    w.i(len(siatki))
    for (p, no, uv, ao), sub in siatki:
        w.i(len(p)); w.fa(p); w.fa(no); w.fa(uv); w.fa(ao); w.i(len(sub))
        for m, i in sub: w.i(m, len(i)); w.ia(i)
    sta, maska = miejsca.wczytaj(); assert set(sta) == set(gat); w.i(len(gat)); poczatek = 0; ile_k = 0; egz = []
    for n, (poz, prom) in gat.items():
        P, B, K = sta[n]; x, z = P[:, 0], -P[:, 2]; bl = np.maximum(np.abs(x - srodek[0]), np.abs(z + srodek[1])) < 1024; f = lambda b: (np.floor(x / b).astype(int), np.floor(z / b).astype(int))
        if n in RZECZY: assert bl.all()
        # nested cells: every cell of every size is one unbroken run in the list
        kol = np.lexsort((*f(64), *f(128), *f(256), *[np.where(bl, 0, q) for q in f(1024)], ~bl)); P, B, K, bl = P[kol] * [1, 1, -1], B[kol] * [[1, 1, -1], [1, 1, -1], [-1, -1, 1]], K[kol], bl[kol]; x, z = P[:, 0], P[:, 2]; nb = int(bl.sum())
        e = np.zeros((len(P), 16), '<f4'); e[:, [0, 1, 2, 4, 5, 6, 8, 9, 10]] = B.reshape(-1, 9); e[:, [3, 7, 11]] = P; e[:, 12:15] = K; e[:, 15] = 1; egz.append(e); sk = np.linalg.norm(B, axis=1).max(1)
        w.i(len(poz))
        for s, od, do, bok, cien in poz:
            kom = []
            for a, b, q in [(0, nb, bok)] + ([(nb, len(P), 1024)] if do == WSZ and nb < len(P) else []):
                k = np.stack([np.floor(x[a:b] / q), np.floor(z[a:b] / q)], 1); g = np.flatnonzero(np.any(k[1:] != k[:-1], 1)) + 1; g = [0, *g, len(k)]; assert len(np.unique(k, axis=0)) == len(g) - 1
                for i, j in zip(g[:-1], g[1:]):
                    c = P[a + i:a + j]; r = prom * sk[a + i:a + j].max() + 1.5; m0, m1 = c.min(0) - r, c.max(0) + r; kom.append((poczatek + a + i, j - i, 0 if q == 1024 else cien, (m0 + m1) / 2, (m1 - m0) / 2))
            w.i(s, len(kom)); w.f(od, do); ile_k += len(kom)
            for st, il, c, sr, pr in kom: w.i(st, il, c); w.f(*sr, *pr)
        poczatek += len(P)
    w.i(poczatek); w.fa(np.concatenate(egz)); w.b.write(maska[::-1].tobytes()); open(os.path.join(res, 'dane', 'las.bytes'), 'wb').write(w.b.getvalue())

    def obraz(z):
        x = Image.open(os.path.join(LAS, z[0] + '.webp')); jpg = x.mode == 'RGB' and not z[1].endswith('_nrm'); x.save(os.path.join(res, 'tex', z[1] + ('.jpg' if jpg else '.png')), **({'quality': 95} if jpg else {'compress_level': 1}))
    for k in ('01', '03'):
        for q in 'kn': tekstura('forrest_ground_%s_%s' % (k, q), False, q == 'n')
    tekstura('trawa_k', True, False)
    with ThreadPoolExecutor(4) as ex: list(ex.map(obraz, zad))
    print('las.bytes', w.b.tell() // 1024, 'KB, roślin', poczatek, 'komórek', ile_k, 'materiałów', len(mat), 'obrazów', len(zad))
