#!/usr/bin/env python3
"""The soldiers of the PC program: godot/people/{pl,us,ru}.glb, put together from downloaded models.

  python3 tools/anim/ludzie.py <folder with the downloads> [pl us ru]

Every man is made of garments of the soldiers by doctortex (CC BY 4.0; all share one body, so the
garments of one fit another), his rifle and launcher are other downloaded models. This picks the parts
of three men an army, repaints the cloth (Polish "Pantera" instead of the British pattern, mud from the
ground up), closes the fingers round the weapon, takes the movements of the browser version's Russian
soldier (same skeleton, the file before chwyt.py), adds more of them from Mixamo (<downloads>/ruchy.npz,
made by ruchy.py) and makes three levels of detail.
In the file: nodes "a", "b", "c" (whole men), "rifle", "tube", each with its lesser "...1", and "a2",
"b2", "c2" for far away, with the rifle. One picture an army: colour with roughness in its alpha, normals.
Downloads: python3 tools/anim/ludzie.py --pobierz <folder>
"""
import io
import os
import re
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(HERE)); sys.path.insert(0, HERE)
from chwyt import CELUJE, HZ, NIESIE, SZTYWNO, Glb, Zolnierz, jedn, mq, na, obr, qm, raz, wokol  # noqa: E402

OBJAVERSE = 'https://huggingface.co/datasets/allenai/objaverse/resolve/main/'
# models by their Sketchfab number (all from the Objaverse collection)
LUDZIE = {'ru': 'e9aa211b', 'us': '3ef17e7c', 'uk': '38b98a02', 'ua': '94f74f6b', 'sn': 'e1201dde'}
RUCHY = ('10cf570', 'public/models/rts/inf_ru.glb')  # movements before the hands were corrected
SZER, WYS = 4096, 2048  # one picture an army


# ---- downloaded files
def swiat(g):
    N = g.j['nodes']; par = {c: i for i, n in enumerate(N) for c in n.get('children', [])}; W = {}
    def w(i):
        if i not in W:
            n = N[i]; m = np.eye(4)
            if 'matrix' in n: m = np.array(n['matrix'], float).reshape(4, 4).T
            else: m[:3, :3] = qm(n.get('rotation', [0, 0, 0, 1])) * np.array(n.get('scale', [1, 1, 1.])); m[:3, 3] = n.get('translation', [0, 0, 0])
            W[i] = w(par[i]) @ m if i in par else m
        return W[i]
    return w


def obraz(g, t, tryb='RGB'):
    j = g.j; im = j['images'][j['textures'][t]['source']]; v = j['bufferViews'][im['bufferView']]; o = v.get('byteOffset', 0)
    return Image.open(io.BytesIO(bytes(g.b[o:o + v['byteLength']]))).convert(tryb)


def podobienstwo(B, A):
    """scale, rotation and shift that lay points B on points A"""
    ca, cb = A.mean(0), B.mean(0); U, D, V = np.linalg.svd((B - cb).T @ (A - ca)); R = V.T @ U.T; s = D.sum() / ((B - cb) ** 2).sum(); return s, R, ca - s * R @ cb


class Szafa:
    """The garments of all the downloaded men, laid over the skeleton whose movements we have."""
    def __init__(self, folder, stawy):
        self.czesci, self.stawy, self.pliki = {}, {}, {}; wzor = None
        for k, plik in LUDZIE.items():
            g = Glb(os.path.join(folder, plik + '.glb')); j = g.j; J, P = {}, {}
            for n in j['nodes']:
                if 'mesh' not in n or 'skin' not in n: continue
                s = j['skins'][n['skin']]; ib = g.acc(s['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1); nazwy = [re.sub(r'_\d+$', '', j['nodes'][q]['name']).split(':')[-1] for q in s['joints']]
                for q, b in zip(nazwy, ib): J.setdefault(q, np.linalg.inv(b)[:3, 3])
                p = j['meshes'][n['mesh']]['primitives'][0]; a = p['attributes']
                P[j['meshes'][n['mesh']]['name'].split('_')[0]] = dict(v=g.acc(a['POSITION']), n=g.acc(a['NORMAL']), uv=g.acc(a['TEXCOORD_0']), jo=g.acc(a['JOINTS_0']).astype(int), we=g.acc(a['WEIGHTS_0']),
                                                                     ix=g.acc(p['indices']).astype(int).reshape(-1, 3), kosci=nazwy, mat=p['material'], kto=k)
            if wzor is None: c = [q for q in stawy if q in J]; s, R, t = podobienstwo(np.array([J[q] for q in c]), np.array([stawy[q] for q in c])); wzor = P
            else: # all have the same eyes in the same head
                s, R, t = podobienstwo(P['Eyes']['v'], wzor['Eyes']['v'])
            for p in P.values(): p['v'] = s * p['v'] @ R.T + t; p['n'] = p['n'] @ R.T
            J = {q: s * R @ x + t for q, x in J.items()}
            for q in [q for q in J if 'Hand' in q and q[-1] == '4']: J[q] = J[q[:-1] + '3'] * 1.75 - J[q[:-1] + '2'] * 0.75 # the finger tips hold nothing, so their place is not in the file
            self.czesci[k] = P; self.stawy[k] = J; self.pliki[k] = g

    def wez(self, kto, co):
        """A garment, its uv within its own quarter of the picture, and the pictures: colour, normals, gloss."""
        p = dict(self.czesci[kto][co]); g = self.pliki[kto]; m = g.j['materials'][p['mat']]; s = m['extensions']['KHR_materials_pbrSpecularGlossiness']
        ims = [obraz(g, s['diffuseTexture']['index']), obraz(g, m['normalTexture']['index']), obraz(g, s['specularGlossinessTexture']['index'], 'L')]
        if co not in ('Body', 'Eyes'):
            u = p['uv']; q = np.floor((u.min(0) + u.max(0)) / 2 * 2); p['uv'] = np.clip(u * 2 - q, 0.002, 0.998); x, y = (q * ims[0].width / 2).astype(int); w = ims[0].width // 2; ims = [i.resize((w * 2, w * 2)) if i.width != w * 2 else i for i in ims]; ims = [i.crop((x, y, x + w, y + w)) for i in ims]
        return p, *[np.asarray(i, float) / 255 for i in ims]


# ---- weapons: file, forward, up, length (m), parts left out, right hand, left hand (along, up; from the middle of its box)
BRON = {
    'grot': ('fa267c15', (0, 0, -1), 0.90, ('Glass',), (-0.195, -0.040), (0.115, 0.058)),
    'm4': ('b516a841', (0, 0, 1), 0.84, ('Object_4', 'Object_0', 'Object_2', 'Object_3'), (-0.153, -0.035), (0.110, 0.053)),
    'ak12': ('f78ad7ae', (1, 0.263, 0), 0.93, (), (-0.215, -0.035), (0.035, 0.055)),
    'rpg7': ('01c0fa7b', (1, 0, 0), 1.30, (), (0.180, -0.080), (0.300, 0.035)),
    'javelin': ('59d32797', (0, 0, 1), 1.20, (), (0.020, -0.165), (0.330, -0.165)),
    'cg84': (None, None, None, (), (0.340, -0.055), (0.480, -0.080)),
}
# the point of the launcher (along, up) that lies on the right shoulder
BARK = {'rpg7': (-0.05, 0.00), 'javelin': (-0.10, -0.165), 'cg84': (0.02, -0.03)}


def bron(folder, k):
    """The weapon's parts in its own frame (along, up, to the left), the right hand's place at the origin."""
    plik, fw, dl, bez, G, L = BRON[k]
    if plik is None: return karl(k)
    g = Glb(os.path.join(folder, plik + '.glb')); j = g.j; w = swiat(g); f = jedn(np.array(fw, float)); up = jedn(np.array([0, 1., 0]) - f * f[1]); F = np.c_[f, up, np.cross(up, f)]; out = []
    for i, n in enumerate(j['nodes']):
        if 'mesh' not in n or any(x in j['meshes'][n['mesh']].get('name', '') for x in bez): continue
        for p in j['meshes'][n['mesh']]['primitives']:
            a = p['attributes']; m = w(i); v = g.acc(a['POSITION']) @ m[:3, :3].T + m[:3, 3]; q = np.linalg.inv(m[:3, :3]).T; r = g.acc(a['NORMAL']) @ q.T; r /= np.linalg.norm(r, axis=1)[:, None] + 1e-9; ix = g.acc(p['indices']).astype(int).reshape(-1, 3)
            uv = g.acc(a['TEXCOORD_0']); uv = uv - np.floor(uv.min(0) + 1e-4) if uv.min() < -0.01 or uv.max() > 1.01 else uv
            out.append(dict(v=v @ F, n=r @ F, uv=np.clip(uv, 0.002, 0.998), ix=ix[:, ::-1] if np.linalg.det(m[:3, :3]) < 0 else ix, mat=p.get('material', 0)))
    A = np.concatenate([o['v'] for o in out]); s = dl / np.ptp(A[:, 0]); c = (A.min(0) + A.max(0)) / 2
    for o in out: o['v'] = (o['v'] - c) * s
    if k == 'm4': # a spare magazine and its rounds lie beside the rifle
        for o in out: o['ix'] = o['ix'][~(o['v'][o['ix']][..., 2] < -0.045).all(1)]
        out = [o for o in out if len(o['ix'])]
    A = np.concatenate([o['v'][np.unique(o['ix'])] for o in out]); w = A[A[:, 0] > A[:, 0].max() - 0.03][:, 2]; bok = (w.min() + w.max()) / 2 # the muzzle is in the middle
    for o in out: o['v'] = o['v'] - [*G, bok]
    pics = {}
    for m in {o['mat'] for o in out}:
        q = j['materials'][m]; b = q['pbrMetallicRoughness']; rough = np.asarray(obraz(g, b['metallicRoughnessTexture']['index']), float)[..., 1] / 255 if 'metallicRoughnessTexture' in b else None
        pics[m] = (np.asarray(obraz(g, b['baseColorTexture']['index']), float) / 255, np.asarray(obraz(g, q['normalTexture']['index']), float) / 255 if 'normalTexture' in q else None, rough)
    return out, pics, np.array([L[0] - G[0], L[1] - G[1], 0.0])


def karl(k):
    """The Carl Gustaf, as the soldier in the browser carries it."""
    p = tempfile.mktemp('.glb'); open(p, 'wb').write(subprocess.check_output(['git', 'show', '10cf570:public/models/rts/inf_pl.glb'], cwd=ROOT)); z = Zolnierz(p); os.unlink(p); G, L = BRON[k][4:]
    at = next(n for n in z.N if n['name'] == 'at'); kl = z.b('Launcher'); a = next(a for a in z.g.j['animations'] if a['name'] == 'fire_launcher'); M = z.swiat(z.tory(a), 1.0)[kl]; p, m, v = next(iter(z.czesc(at['mesh'], kl)))
    ix = z.g.acc(p['indices']).astype(int).reshape(-1, 3); ix = ix[m[ix].all(1)]; u, inv = np.unique(ix, return_inverse=True); v = v[u] @ M[:3, :3].T; n = z.g.acc(p['attributes']['NORMAL'])[u] @ z.ib[z.J.index(kl)][:3, :3].T @ M[:3, :3].T
    f = np.linalg.svd(v - v.mean(0))[2][0]; f *= np.sign(f[2]); f = jedn(f + np.cross([1., 0, 0], f) * -0.045 + np.array([-0.06, 0, 0])); up = jedn(np.array([0, 1., 0]) - f * f[1]); F = np.c_[f, up, np.cross(up, f)]; v = v @ F; c = (v.min(0) + v.max(0)) / 2
    return [dict(v=v - c - [*G, 0], n=jednn(n @ F), uv=z.g.acc(p['attributes']['TEXCOORD_0'])[u], ix=inv.reshape(-1, 3), mat=0)], {0: (np.asarray(obraz(z.g, 0), float) / 255, None, None)}, np.array([L[0] - G[0], L[1] - G[1], 0.0])


def jednn(n): return n / (np.linalg.norm(n, axis=1)[:, None] + 1e-9)


# ---- hands
# degrees at the three joints of every finger: the right hand round a pistol grip, the left one round a hand guard
PALCE = {'Right': dict(Index=(28, 42, 25), Middle=(58, 62, 35), Ring=(62, 66, 35), Pinky=(64, 68, 35), Thumb=(42, 18, 20)),
         'Left': dict(Index=(38, 44, 30), Middle=(42, 46, 32), Ring=(44, 48, 32), Pinky=(44, 50, 32), Thumb=(40, 10, 15))}


def dlonie(p, J):
    """Closes the fingers of a pair of gloves (in the T-pose). Returns the glove and where the held thing lies: side -> point."""
    v, n = p['v'].copy(), p['n'].copy(); vo, no = np.zeros_like(v), np.zeros_like(n); T = {}; chwyt = {}
    for s in ('Left', 'Right'):
        d = np.array([1., 0, 0]) if s == 'Left' else np.array([-1., 0, 0]); dol = np.array([0, -1., 0])
        for f, kat in PALCE[s].items():
            M = np.eye(4)
            for i in range(1, 5):
                k = f'{s}Hand{f}{i}'
                if k not in J: break
                if i < 4:
                    if f == 'Thumb': os_ = np.array([1., 0, 0]) if i == 1 else jedn(np.cross(jedn(J[f'{s}HandThumb{i + 1}'] - J[k]), d + 0.6 * dol))
                    else: os_ = jedn(np.cross(jedn(J[f'{s}Hand{f}4'] - J[f'{s}Hand{f}1']), dol))
                    R = np.eye(4); R[:3, :3] = wokol(os_, np.radians(kat[i - 1])); R[:3, 3] = J[k] - R[:3, :3] @ J[k]; M = M @ R
                T[k] = M
        # the circle through the bent middle finger and the palm
        P = [J[f'{s}Hand'] * 0.35 + J[f'{s}HandMiddle1'] * 0.65] + [raz(T[f'{s}HandMiddle{max(1, i - 1)}'], J[f'{s}HandMiddle{i}']) for i in (1, 2, 3, 4)]; Q = np.array(P)[:, :2]
        A = np.c_[2 * Q, np.ones(len(Q))]; x = np.linalg.lstsq(A, (Q ** 2).sum(1), rcond=None)[0]; chwyt[s] = np.array([x[0], x[1], J[f'{s}HandMiddle1'][2]]); print('   hand', s, 'radius', round(float(np.sqrt(x[2] + x[0] ** 2 + x[1] ** 2)), 3))
    for q in range(4):
        for i, k in enumerate(p['kosci']):
            m = p['jo'][:, q] == i
            if not m.any(): continue
            M = T.get(k, np.eye(4)); w = p['we'][m, q][:, None]; vo[m] += w * (v[m] @ M[:3, :3].T + M[:3, 3]); no[m] += w * (n[m] @ M[:3, :3].T)
    p = dict(p); s = p['we'].sum(1)[:, None]; p['v'], p['n'] = vo / s, jednn(no); return p, chwyt


# ---- paint
def szum(P, skala, ziarno):
    """smooth noise in space, 0..1"""
    r = np.random.default_rng(ziarno); T = r.random((32, 32, 32)); q = P * skala + r.random(3) * 32; i = np.floor(q).astype(int); f = q - i; f = f * f * (3 - 2 * f); o = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1): o = o + T[(i[..., 0] + a) % 32, (i[..., 1] + b) % 32, (i[..., 2] + c) % 32] * (f[..., 0] if a else 1 - f[..., 0]) * (f[..., 1] if b else 1 - f[..., 1]) * (f[..., 2] if c else 1 - f[..., 2])
    return o


def rgb(*c): return np.array(c, float) / 255


def pantera(P):
    """Polish wz. 93: light green ground, patches of dark green and brown lying along the body, black strokes."""
    zdarte = np.stack([szum(P, 16, 5), szum(P, 16, 6), szum(P, 16, 7)], -1) - 0.5; drobne = np.stack([szum(P, 70, 8), szum(P, 70, 9), szum(P, 70, 10)], -1) - 0.5; Q = P + zdarte * 0.07 + drobne * 0.012; S = Q * [1, 1.9, 1]
    pole = lambda z: 0.72 * szum(S, 8.5, z) + 0.28 * szum(S, 21, z + 50)
    c = np.broadcast_to(rgb(104, 106, 78), P.shape).copy(); c[pole(11) > 0.51] = rgb(64, 74, 50); c[pole(12) > 0.61] = rgb(84, 69, 51); c[pole(13) > 0.655] = rgb(44, 44, 39); return c


def rozwin(p, r):
    """For every texel of the garment's picture the place on the man it paints (the nearest one outside)."""
    P = np.zeros((r, r, 3)); jest = np.zeros((r, r), bool); uv = p['uv'] * r - 0.5
    for f in p['ix']:
        a, b, c = uv[f]; x0, y0 = np.floor(np.minimum(np.minimum(a, b), c)).astype(int).clip(0); x1, y1 = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int).clip(None, r - 1); d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-9: continue
        y, x = np.mgrid[y0:y1 + 1, x0:x1 + 1]; u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d; w = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d; t = 1 - u - w; m = (u > -0.05) & (w > -0.05) & (t > -0.05)
        P[y[m], x[m]] = u[m][:, None] * p['v'][f[0]] + w[m][:, None] * p['v'][f[1]] + t[m][:, None] * p['v'][f[2]]; jest[y[m], x[m]] = True
    i = ndimage.distance_transform_edt(~jest, return_distances=False, return_indices=True); return P[i[0], i[1]]


def faldy(n):
    """Light and dark of the folds, seams and pouches, read from the normal picture."""
    x, y, z = n[..., 0] * 2 - 1, n[..., 1] * 2 - 1, np.maximum(n[..., 2] * 2 - 1, 0.25); gx, gy = -x / z, y / z; h, w = z.shape; fx, fy = np.meshgrid(np.fft.fftfreq(w) * 2 * np.pi, np.fft.fftfreq(h) * 2 * np.pi); d = fx ** 2 + fy ** 2; d[0, 0] = 1
    H = np.real(np.fft.ifft2((-1j * fx * np.fft.fft2(gx) - 1j * fy * np.fft.fft2(gy)) / d)); o = 0
    for s, k in ((h / 200, 0.10), (h / 60, 0.05), (h / 20, 0.02)): o = o + np.clip((H - ndimage.gaussian_filter(H, s, mode='wrap')) * k * 512 / h, -0.22, 0.12)
    return np.clip(1 + o, 0.55, 1.18)[..., None]


def skala(a, r):
    if a.shape[0] == r: return a
    f = lambda c: np.asarray(Image.fromarray(c.astype(np.float32), 'F').resize((r, r), Image.BICUBIC), float)
    return np.clip(np.stack([f(a[..., i]) for i in range(a.shape[2])], -1) if a.ndim == 3 else f(a), 0, 1)


def jasno(c): return (c @ [0.3, 0.59, 0.11])[..., None]
def farba(c, kolor, m=None):
    """repaints, keeping what is lighter and darker"""
    l = jasno(c); s = l[m].mean() if m is not None else l.mean(); return np.clip(l / max(s, 0.02), 0.35, 1.8) * kolor
def rozmyj(m, s=0.7): return ndimage.gaussian_filter(m.astype(float), s)[..., None]
def latki(c, y, x, bok, r, ziarno=3):
    """a whole cloth of the pattern pieced together from the clean part of a picture"""
    g = np.random.default_rng(ziarno); o = np.zeros((r, r, 3)); k = 96; Y0, X0 = y; Y1, X1 = x
    for i in range(0, r, k):
        for j in range(0, r, k): a, b = g.integers(Y0, Y1 - k), g.integers(X0, X1 - k); q = c[a:a + k, b:b + k]; o[i:i + k, j:j + k] = (q[:, ::-1] if g.random() < 0.5 else q)[:r - i, :r - j]
    return o


OLIWKA, KOJOT = rgb(78, 80, 58), rgb(116, 96, 72)

# faces out in all weathers; the Russian cloth as it is after some washing, not mint
CERA, EMR = np.array([0.79, 0.78, 0.76]), np.array([0.78, 0.72, 0.65])


def ubrania(sz, armia):
    """name -> (garment, colour, normals, gloss) for one army"""
    w = sz.wez; U = {}; tan = lambda c: rozmyj((ndimage.uniform_filter(c[..., 0] - c[..., 2], 5) > 0.18) & (ndimage.uniform_filter(c[..., 0], 5) > 0.56))
    kratka = w('us', 'Bottoms')[1]; ru = w('ru', 'Tops')[1]; emr = latki(ru, (290, 20), (470, 370), 96, 512)
    def wzor(p, c, r=512): # the army's cloth for a garment
        if armia == 'pl': return pantera(rozwin(p, 1024))
        return kratka if armia == 'us' else emr
    def przemaluj(kto, co, gdzie, reszta=lambda c: c): # `gdzie`: how much of the pattern lies where, `reszta`: the rest of it
        p, c, n, g = w(kto, co); m = gdzie(c); z = wzor(p, c); r = max(len(z), len(c)); m, z, d = skala(m, r).reshape(r, r, 1), skala(z, r), skala(reszta(c), r); return p, z * m + d * (1 - m), n, g
    glowa = w('us', 'Body'); U['glowa'] = glowa; U['glowa_m'] = w('ua', 'Body'); U['oczy'] = w({'pl': 'us', 'us': 'uk', 'ru': 'ru'}[armia], 'Eyes')
    if armia == 'ru': U['gora'] = w('ru', 'Tops'); U['dol_a'] = w('ru', 'Bottoms')
    else:
        u = w('us', 'Tops'); t = tan(u[1])[..., 0]; sprz = rozmyj(ndimage.binary_dilation(u[3] > 0.06, iterations=2))[..., 0]; kolor = OLIWKA if armia == 'pl' else KOJOT
        U['gora'] = przemaluj('us', 'Tops', lambda c: np.clip(1 - t - sprz, 0, 1), lambda c: np.where(t[..., None] > 0.5, farba(c, kolor, t > 0.5), c)); U['dol_a'] = przemaluj('uk', 'Bottoms', lambda c: np.ones(c.shape[:2])) if armia == 'pl' else w('us', 'Bottoms')
    nakolannik = lambda c: 1 - rozmyj(ndimage.uniform_filter(c[..., 1] - c[..., 0], 7) > 0.012)[..., 0]
    U['dol_b'] = przemaluj('ua', 'Bottoms', nakolannik, lambda c: farba(c, {'pl': rgb(70, 74, 56), 'us': KOJOT * 0.9, 'ru': rgb(62, 70, 54)}[armia], nakolannik(c) < 0.5))
    # helmets: with goggles, and the later one with a mount on the forehead
    U['helm_a'] = w(armia, 'Hats') if armia != 'pl' else przemaluj('uk', 'Hats', lambda c: rozmyj(ndimage.maximum_filter(c[..., 0], 3) > 0.35)[..., 0])
    tasma = lambda c: (ndimage.uniform_filter(np.abs(jasno(c)[..., 0] - ndimage.uniform_filter(jasno(c)[..., 0], 9)), 9) < 0.02)
    U['helm_b'] = przemaluj('ua', 'Hats', lambda c: rozmyj(~tasma(c) & (ndimage.minimum_filter(jasno(c)[..., 0], 5) > 0.2))[..., 0], lambda c: np.where(jasno(c) > 0.25, farba(c, {'pl': OLIWKA, 'us': KOJOT, 'ru': rgb(76, 84, 62)}[armia], jasno(c)[..., 0] > 0.25), c))
    p, c, n, g = w('us', 'Gloves'); U['rece'] = (p, farba(c, {'pl': rgb(62, 64, 50), 'us': rgb(112, 92, 68), 'ru': rgb(52, 56, 48)}[armia]), n, g)
    p, c, n, g = w('ua', 'Masks'); U['maska'] = (p, farba(c, {'pl': rgb(74, 78, 58), 'us': rgb(116, 98, 74), 'ru': rgb(46, 50, 44)}[armia]), n, g)
    U['buty'] = w('us' if armia == 'us' else 'ru', 'Shoes'); U['okulary'] = w('sn', 'Eyewear'); return U


# ---- armies: the garments of the three men; where every picture goes: x, y, size
LUDKI = {
    'pl': dict(a=('helm_b', 'maska', 'dol_b'), b=('helm_b', 'okulary', 'dol_a'), c=('helm_a', 'dol_b'), rifle='grot', tube='cg84', tytul='Polish soldiers'),
    'us': dict(a=('helm_a', 'dol_a'), b=('helm_b', 'okulary', 'dol_b'), c=('helm_a', 'maska', 'dol_b'), rifle='m4', tube='javelin', tytul='US soldiers'),
    'ru': dict(a=('helm_a', 'maska', 'dol_a'), b=('helm_a', 'dol_b'), c=('helm_b', 'maska', 'dol_a'), rifle='ak12', tube='rpg7', tytul='Russian soldiers'),
}
MIEJSCE = {'glowa': (0, 0, 1024), 'gora': (1024, 0, 1024), 'dol_a': (2048, 0, 1024), 'dol_b': (3072, 0, 1024), 'helm_a': (0, 1024, 512), 'helm_b': (512, 1024, 512), 'rece': (0, 1536, 512), 'buty': (512, 1536, 512),
           'maska': (1024, 1024, 512), 'okulary': (1536, 1024, 512), 'b1': (1024, 1536, 512), 'b2': (1536, 1536, 512), 'rifle': (2048, 1024, 1024), 'tube': (3072, 1024, 1024)}
MIEJSCE['glowa_m'] = MIEJSCE['oczy'] = MIEJSCE['glowa']
ILE = {'glowa': (1500, 420, 60), 'glowa_m': (700, 260, 50), 'oczy': (300, 40, 0), 'gora': (2156, 760, 130), 'dol_a': (2200, 620, 110), 'dol_b': (2176, 620, 110), 'helm_a': (1820, 460, 60), 'helm_b': (2100, 460, 60), 'rece': (2000, 420, 50),
       'buty': (1300, 320, 50), 'maska': (700, 260, 40), 'okulary': (420, 90, 0), 'rifle': (5200, 1000, 70), 'tube': (5200, 1000, 0)}


def prosciej(p, ile):
    """the mesh with about `ile` triangles"""
    if len(p['ix']) > ile:
        with tempfile.TemporaryDirectory() as d:
            with open(d + '/a', 'wb') as f: f.write(np.array([len(p['v']), p['ix'].size, ile * 3], '<u4').tobytes() + p['v'].astype('<f4').tobytes() + np.c_[p['n'], p['uv']].astype('<f4').tobytes() + p['ix'].astype('<u4').tobytes())
            subprocess.check_call(['node', os.path.join(HERE, 'uprosc.mjs'), d + '/a', d + '/b']); ix = np.fromfile(d + '/b', '<u4').astype(int).reshape(-1, 3)
    else: ix = p['ix']
    u, i = np.unique(ix, return_inverse=True); return {**{k: p[k][u] for k in ('v', 'n', 'uv', 'jo', 'we')}, 'ix': i.reshape(-1, 3)}


def razem(ps):
    o = {k: np.concatenate([p[k] for p in ps]) for k in ('v', 'n', 'uv', 'jo', 'we')}; d = np.cumsum([0] + [len(p['v']) for p in ps]); o['ix'] = np.concatenate([p['ix'] + d[i] for i, p in enumerate(ps)]); return o


class Czlowiek(Zolnierz):
    """The skeleton with its movements; the hands and the weapons are ours."""
    def __init__(self, plik):
        super().__init__(plik); self.stare = self.ksztalt()  # where the old rifle was: its grip and axes in the bone's space

    def staw(self): return {self.N[j]['name'].split(':')[-1]: np.linalg.inv(self.ib[k])[:3, 3] for k, j in enumerate(self.J)}

    def lufa(self, o):
        """a weapon's frame -> the space of its bone"""
        G, _, F = self.stare; return G + o @ F.T

    def dodaj_ruchy(self, plik):
        """More movements: every bone turned from its T-pose as in the file, the hips as high for the man's size. Returns the names."""
        d = np.load(plik); g = self.g; m0 = {j: obr(np.linalg.inv(self.ib[k])) for k, j in enumerate(self.J)}; bi = self.b('Hips'); wys = np.linalg.inv(self.ib[self.J.index(bi)])[1, 3]; nazwy = [k[:-2] for k in d.files if k.endswith('/r')]
        def krok(n, R, H, ko, T): # one clip from the turns of the bones in the world
            a = dict(name=n, channels=[], samplers=[]); g.j['animations'].append(a); sw = {}
            for i, k in enumerate(ko):
                try: sw[self.b(k)] = R[:, i] @ m0[self.b(k)]
                except StopIteration: pass # a joint of the other man only
            for j, W in sw.items():
                o = self.rodzic.get(j); V = np.array([mq(x) for x in (np.swapaxes(sw[o], 1, 2) @ W if o in sw else W)]); self.dopisz(a, j, 'rotation', T, V)
            self.dopisz(a, bi, 'translation', T, H)
        for n in nazwy:
            R, H, ko = d[n + '/r'].astype(float), d[n + '/h'] * wys, list(d[n + '/k']); T = np.arange(len(R)) / 30; u = (T / T[-1])[:, None]
            if n.startswith(('walk', 'creep', 'run')): H = H - (H[-1] - H[0]) * [1, 0, 1] * u # he walks on the spot, the game moves him
            if 'turn' in n: # and turns him, a quarter evenly over the clip
                k = (np.pi / 2 if n.endswith('l') else -np.pi / 2) * -u[:, 0]; Y = np.array([wokol(np.array([0, 1.0, 0]), x) for x in k]); R = Y[:, None] @ R; H = np.einsum('tij,tj->ti', Y, H)
            krok(n, R, H, ko, T)
        # hit while lying: he sinks from his sights into the way the man shot in a crouch ends up
        tor = self.tory(next(a for a in g.j['animations'] if a['name'] == 'prone_idle')); m = self.swiat(tor, 0); ko = [self.N[j]['name'].split(':')[-1] for j in self.J if self.N[j]['name'] not in ('Rifle', 'Launcher')]
        st = {k: obr(m[self.b(k)]) @ m0[self.b(k)].T for k in ko}; e = list(d['die_crouch/k']); kon = {k: d['die_crouch/r'][-1, e.index(k)].astype(float) for k in ko}; T = np.arange(25) / 30; R = []
        for t in T:
            w = []
            for k in ko:
                x = np.clip(t / T[-1] * 1.6 - (0.0 if k in ('Head', 'Neck') else 0.35), 0, 1); x = x * x * (3 - 2 * x); p, q = mq(st[k]), mq(kon[k]); q = q if p @ q > 0 else -q; w.append(qm(jedn(p + (q - p) * x)))
            R.append(w)
        h0 = m[bi][:3, 3]; krok('die_prone', np.array(R), h0 + ([h0[0], d['die_crouch/h'][-1, 1] * wys, h0[2]] - h0) * (T / T[-1])[:, None], ko, T); return nazwy + ['die_prone']

    def dopisz(self, a, j, path, T, V):
        a['samplers'].append({}); a['channels'].append(dict(sampler=len(a['samplers']) - 1, target=dict(node=j, path=path))); self.kanal(a, j, path, T, V)

    def popraw_ruchy(self, chwyt, Lr, Lt, bark, nowe=()):
        """As in chwyt.py, for rifles and launchers. chwyt: side -> held point in the T-pose; Lr, Lt: the left hand's place on the rifle and the launcher."""
        G, _, F = self.stare; f, up, lewo = F.T; L = self.lufa(Lr); rf, tb = self.b('Rifle'), self.b('Launcher'); D = {}
        for s in ('Right', 'Left'):
            h = self.b(s + 'Hand'); ib = self.ib[self.J.index(h)]; n = obr(np.linalg.inv(ib)).T @ [0, -1.0, 0]; d = np.array([0, 1.0, 0]); n = jedn(n - d * (n @ d)); D[s] = (h, raz(ib, chwyt[s]), d, n, np.cross(d, n), self.b(s + 'Arm'), self.b(s + 'ForeArm'))
        pr, Cp = D['Right'][:2]; le, Cl, dl, nl, bl = D['Left'][:5]
        nw = jedn(up - 0.35 * lewo); dw = f * np.cos(np.radians(55)) - lewo * np.sin(np.radians(55)); dw = jedn(dw - nw * (dw @ nw)); reka = np.c_[dw, nw, np.cross(dw, nw)] @ np.c_[dl, nl, bl].T
        T0 = None; opis = {}; sztywno = SZTYWNO | {n for n in nowe if n.startswith('die') or n == 'reload_2'}; niesie = NIESIE | set(nowe) - sztywno
        for a in sorted(self.g.j['animations'], key=lambda a: a['name'] != 'aim'):
            n = a['name']; tor = self.tory(a); dlug = max(v[0][-1] for v in tor.values()); ile = max(2, int(np.ceil(dlug * HZ)) + 1); T = np.linspace(0, dlug, ile); kl = {}; stale = None; brak = 0
            def zegnij(s, m, H, cel): # brings the hand of side s, turned by H, to the point `cel` (two bones)
                nonlocal brak
                h, _, _, _, _, ra, pl = D[s]; S, E, W = m[ra][:3, 3], m[pl][:3, 3], m[h][:3, 3]; x, y = np.linalg.norm(E - S), np.linalg.norm(W - E); v = cel - S; o = np.linalg.norm(v); z = min(o, (x + y) * 0.995); brak = max(brak, o - z); v = v / o
                c = (x * x + z * z - y * y) / (2 * x * z); bok = E - S; bok = jedn(bok - v * (bok @ v)); E2 = S + v * x * c + bok * x * np.sqrt(max(0, 1 - c * c)); W2 = S + v * z; A = na(E - S, E2 - S) @ obr(m[ra]); B = na(W - E, W2 - E2) @ obr(m[pl])
                q = B.T @ H @ (obr(m[pl]).T @ obr(m[h])).T; os_ = B.T @ jedn(W2 - E2); t = np.trace(q) - 1; kat = np.arctan2(np.array([q[2, 1] - q[1, 2], q[0, 2] - q[2, 0], q[1, 0] - q[0, 1]]) @ os_, t if abs(t) > 1e-6 else 1e-6); B = B @ wokol(os_, kat * 0.5)
                for j, r in ((ra, obr(m[self.rodzic[ra]]).T @ A), (pl, A.T @ B), (h, B.T @ H)): kl.setdefault((j, 'rotation'), []).append(mq(r))
                M = np.eye(4); M[:3, :3] = H; M[:3, 3] = W2; return M
            for t in T:
                m = self.swiat(tor, t); R = m[rf]; Mp = m[pr]
                if n in nowe: R = np.eye(4); R[:3, :3] = obr(Mp) @ chwyt_p.T @ F.T # no rifle in the file: it lies in the hand as when he aims
                P = raz(Mp, Cp); Ro = obr(R); nowy = np.eye(4); tuba = None
                if n in niesie or n in sztywno and n in nowe and stale is None: Ro = na(Ro @ (L - G), raz(m[le], Cl) - P) @ Ro
                if n in niesie | CELUJE | sztywno:
                    nowy[:3, :3] = Ro; nowy[:3, 3] = P - Ro @ G
                    if n in sztywno:
                        if stale is None: stale = np.linalg.inv(Mp) @ nowy
                        nowy = Mp @ stale
                        if n in nowe and n.startswith('die'): # near the ground it slips out of the hand and lies flat
                            x = np.clip((0.55 - raz(nowy, G)[1]) / 0.4, 0, 1); x = x * x * (3 - 2 * x); f0 = nowy[:3, :3] @ f; f0 = jedn(f0 * [1, 0, 1]); l0 = np.array([0, 1.0 if (nowy[:3, :3] @ lewo)[1] > 0 else -1.0, 0]); Fl = np.c_[f0, np.cross(l0, f0), l0] @ F.T
                            p, q = mq(nowy[:3, :3]), mq(Fl); q = q if p @ q > 0 else -q; g = raz(nowy, G); g[1] += (0.035 - g[1]) * x; nowy = np.eye(4); nowy[:3, :3] = qm(jedn(p + (q - p) * x)); nowy[:3, 3] = g - nowy[:3, :3] @ G
                else: nowy = R.copy(); nowy[:3, 3] = raz(R, self.zsun)
                if n == 'aim' and T0 is None: T0 = True; self.zsun = raz(np.linalg.inv(R), nowy[:3, 3]); chwyt_p = (Ro @ F).T @ obr(Mp)
                if n in niesie | CELUJE: H = nowy[:3, :3] @ reka; zegnij('Left', m, H, raz(nowy, L) - H @ Cl)
                if n == 'fire_launcher': # the tube lies on the shoulder, both hands reach for it
                    fw = jedn(np.array([0.0, 0.05, 1.0])); u = jedn(np.array([0, 1.0, 0]) - fw * fw[1]); Fw = np.c_[fw, u, np.cross(u, fw)]; tuba = np.eye(4); tuba[:3, :3] = Fw @ F.T
                    miejsce = m[self.b('RightArm')][:3, 3] + [0.035, 0.075, 0.0]; tuba[:3, 3] = miejsce - Fw @ bark - tuba[:3, :3] @ G; H = Fw @ chwyt_p; Mp = zegnij('Right', m, H, raz(tuba, G) - H @ Cp); H = tuba[:3, :3] @ reka; zegnij('Left', m, H, raz(tuba, self.lufa(Lt)) - H @ Cl)
                for j, M in ((rf, nowy), (tb, nowy if tuba is None else tuba)): q = np.linalg.inv(Mp) @ M; kl.setdefault((j, 'translation'), []).append(q[:3, 3]); kl.setdefault((j, 'rotation'), []).append(mq(obr(q)))
            for (j, path), V in kl.items():
                if not any(c['target'].get('node') == j and c['target']['path'] == path for c in a['channels']): a['samplers'].append({}); a['channels'].append(dict(sampler=len(a['samplers']) - 1, target=dict(node=j, path=path)))
                self.kanal(a, j, path, T, np.array(V))
            if brak > 0.01: opis[n] = round(float(brak), 3)
        print('   arms too short by', opis or 'nothing')


def zloz(folder, armia, out):
    print(armia); A = LUDKI[armia]; p = tempfile.mktemp('.glb'); open(p, 'wb').write(subprocess.check_output(['git', 'show', ':'.join(RUCHY)], cwd=ROOT)); z = Czlowiek(p); os.unlink(p); J = [z.N[j]['name'].split(':')[-1] for j in z.J]; sz = Szafa(folder, z.staw()); U = ubrania(sz, armia)
    kolor, norm = np.zeros((WYS, SZER, 4)), np.zeros((WYS, SZER, 3)); norm[:] = (0.5, 0.5, 1); kolor[..., 3] = 0.9; siatki = {}
    def poloz(k, c, n, chrop): x, y, r = MIEJSCE[k]; kolor[y:y + r, x:x + r, :3] = skala(c, r); kolor[y:y + r, x:x + r, 3] = np.clip(skala(chrop, r), 0.12, 1); norm[y:y + r, x:x + r] = skala(n, r) if n is not None else (0.5, 0.5, 1)
    def wstaw(k, uv): x, y, r = MIEJSCE[k]; return (np.array([x, y]) + uv * r) / [SZER, WYS]
    for k, (q, c, n, g) in U.items():
        if k == 'rece': q, chwyt = dlonie(q, sz.stawy['us'])
        if k in ('glowa', 'glowa_m'): v = q['v']; q = dict(q); q['ix'] = q['ix'][((v[:, 1] > 1.40) & (np.abs(v[:, 0]) < 0.13))[q['ix']].all(1)]
        jo = np.array([J.index(k2) if k2 in J else J.index('Head' if 'HeadTop' in k2 else k2.split('Hand')[0] + 'Hand' if 'Hand' in k2 else k2.split('Toe')[0] + 'ToeBase' if 'Toe' in k2 else 'Hips') for k2 in q['kosci']])[q['jo']]; we = np.zeros((len(jo), len(J)))
        for i in range(4): np.add.at(we, (np.arange(len(jo)), jo[:, i]), q['we'][:, i])
        jo = np.argsort(-we, 1)[:, :4]; we = np.take_along_axis(we, jo, 1); q = {**q, 'jo': jo, 'we': we / we.sum(1)[:, None]}
        if k not in ('glowa_m', 'oczy'): # the head and eyes share one picture, painted once
            if k != 'glowa': c = c * skala(faldy(n)[..., 0], len(c))[..., None] if len(c) != len(n) else c * faldy(n)
            c = (c * 0.72 + jasno(c) * 0.28) * CERA if k == 'glowa' else c * EMR if armia == 'ru' and k in ('gora', 'dol_a', 'dol_b', 'helm_a', 'helm_b') else c
            if k in ('dol_a', 'dol_b', 'buty', 'rece'): # dust and mud from the ground up
                P = rozwin(q, len(c)); s = szum(P, 14, 21) * 0.6 + szum(P, 45, 22) * 0.4; m = np.clip((0.62 - P[..., 1]) / 0.62, 0, 1) ** 1.3 * np.clip((s - 0.32) * 2.6, 0, 1) if k != 'rece' else np.clip((s - 0.55) * 1.5, 0, 0.4); c = c + (rgb(112, 96, 72) * (0.75 + 0.5 * jasno(c)) - c) * (m * 0.55)[..., None]
            chrop = {'glowa': 0.62, 'okulary': 0.3, 'buty': 0.72}.get(k, 0.93) - np.clip(g * 1.6, 0, 0.55); poloz(k, c, n, chrop)
            if k == 'glowa' and U['oczy'][0]['kto'] != 'us': e = U['oczy'][1]; r = 1024; kolor[int(r * .7):r, int(r * .5):int(r * .6), :3] = e[int(r * .7):r, int(r * .5):int(r * .6)]
        siatki[k] = {**q, 'uv': wstaw(k, q['uv'])}
    # weapons
    L = {}
    for k in ('rifle', 'tube'):
        o, pics, L[k] = bron(folder, A[k]); wielkie = max(pics, key=lambda m: sum(len(q['ix']) for q in o if q['mat'] == m)); wolne = [q for q in ('b1', 'b2') if q not in L]
        gdzie = {m: k if m == wielkie else wolne.pop(0) for m in sorted(pics, key=lambda m: m != wielkie)}; L.update({q: 1 for q in gdzie.values() if q != k})
        for m, (c, n, r) in pics.items(): poloz(gdzie[m], c * 0.8 * (faldy(n) if n is not None and len(n) == len(c) else 1), n, r if r is not None else np.full(c.shape[:2], 0.7))
        ko = J.index('Rifle' if k == 'rifle' else 'Launcher'); q = razem([{**q, 'uv': wstaw(gdzie[q['mat']], q['uv']), 'jo': np.tile([ko, 0, 0, 0], (len(q['v']), 1)), 'we': np.tile([1., 0, 0, 0], (len(q['v']), 1))} for q in o])
        B = np.linalg.inv(z.ib[ko]); q['v'] = z.lufa(q['v']) @ B[:3, :3].T + B[:3, 3]; q['n'] = jednn(q['n'] @ z.stare[2].T @ B[:3, :3].T); siatki[k] = q
    nowe = z.dodaj_ruchy(os.path.join(folder, 'ruchy.npz')); z.popraw_ruchy(chwyt, L['rifle'], L['tube'], np.array([BARK[A['tube']][0] - BRON[A['tube']][4][0], BARK[A['tube']][1] - BRON[A['tube']][4][1], 0]), nowe)
    # levels of detail
    gotowe = {}
    for s in 'abc':
        cz = [x for x in A[s]] + ['gora', 'rece', 'buty'] + (['glowa_m'] if 'maska' in A[s] else ['glowa']) + ['oczy']
        for l in range(3): gotowe[s + ('', '1', '2')[l]] = razem([prosciej(siatki[k], ILE[k][l]) for k in cz + (['rifle'] if l == 2 else []) if ILE[k][l]])
    for k in ('rifle', 'tube'):
        for l in range(2): gotowe[k + ('', '1')[l]] = prosciej(siatki[k], ILE[k][l])
    print('  ', {k: len(q['ix']) for k, q in gotowe.items()}); zapisz(z.g, gotowe, kolor, norm, armia, out)


def zapisz(g, gotowe, kolor, norm, armia, out):
    j = g.j; stare = [i for i, n in enumerate(j['nodes']) if 'mesh' in n]; skora = j['nodes'][stare[0]]['skin']; ojciec = next(n for n in j['nodes'] if stare[0] in n.get('children', []))
    ojciec['children'] = [c for c in ojciec['children'] if c not in stare]
    for i in stare: j['nodes'][i] = dict(name='-')
    j['meshes'] = []; nowe = list(stare)
    def dodaj(x, typ, ct, cel, norm_=False):
        g.b += b'\0' * (-len(g.b) % 4); j['bufferViews'].append(dict(buffer=0, byteOffset=len(g.b), byteLength=x.nbytes, target=cel)); g.b += x.tobytes(); a = dict(bufferView=len(j['bufferViews']) - 1, componentType=ct, count=len(x) if typ != 'SCALAR' else x.size, type=typ)
        if norm_: a['normalized'] = True
        if typ == 'VEC3': a.update(min=x.min(0).tolist(), max=x.max(0).tolist())
        j['accessors'].append(a); return len(j['accessors']) - 1
    for k, q in gotowe.items():
        we = np.round(q['we'] * 255); we[:, 0] += 255 - we.sum(1); at = dict(POSITION=dodaj(q['v'].astype('<f4'), 'VEC3', 5126, 34962), NORMAL=dodaj(q['n'].astype('<f4'), 'VEC3', 5126, 34962), TEXCOORD_0=dodaj(q['uv'].astype('<f4'), 'VEC2', 5126, 34962),
                                                                            JOINTS_0=dodaj(q['jo'].astype('u1'), 'VEC4', 5121, 34962), WEIGHTS_0=dodaj(we.astype('u1'), 'VEC4', 5121, 34962, True))
        j['meshes'].append(dict(name=k, primitives=[dict(attributes=at, indices=dodaj(q['ix'].astype('<u4').reshape(-1), 'SCALAR', 5125, 34963), material=0)])); nd = dict(name=k, mesh=len(j['meshes']) - 1, skin=skora)
        if nowe: i = nowe.pop(); j['nodes'][i] = nd
        else: i = len(j['nodes']); j['nodes'].append(nd)
        ojciec['children'].append(i)
    j['images'] = []; j['textures'] = []; j.pop('samplers', None)
    for nazwa, x in (('kolor', kolor), ('wypuklosc', norm)):
        im = Image.fromarray((np.clip(x, 0, 1) * 255 + 0.5).astype('u1'), 'RGBA' if x.shape[2] == 4 else 'RGB'); f = io.BytesIO(); im.save(f, 'WEBP', quality=88, method=6, exact=True); d = f.getvalue(); g.b += b'\0' * (-len(g.b) % 4); j['bufferViews'].append(dict(buffer=0, byteOffset=len(g.b), byteLength=len(d))); g.b += d
        j['images'].append(dict(bufferView=len(j['bufferViews']) - 1, mimeType='image/webp', name=nazwa)); j['textures'].append(dict(extensions=dict(EXT_texture_webp=dict(source=len(j['images']) - 1)))); print('  ', nazwa, len(d) // 1024, 'kB')
    j['materials'] = [dict(name='men', pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicFactor=0, roughnessFactor=0.9), normalTexture=dict(index=1))]; j['extensionsUsed'] = ['EXT_texture_webp']; j['extensionsRequired'] = ['EXT_texture_webp']
    j['asset']['extras'] = dict(title=LUDKI[armia]['tytul'], author='doctortex, see public/models/rts/CREDITS.md', license='CC-BY-4.0', motion='Adobe Mixamo (mixamo.com) animations, retargeted', chwyt=1); g.sprzataj(); os.makedirs(out, exist_ok=True); g.zapisz(os.path.join(out, armia + '.glb')); print('  ', os.path.getsize(os.path.join(out, armia + '.glb')) // 1024, 'kB')


def pobierz(folder):
    import gzip, json, urllib.request
    os.makedirs(folder, exist_ok=True); spis = json.loads(gzip.decompress(urllib.request.urlopen(OBJAVERSE + 'object-paths.json.gz').read()))
    for k in [*LUDZIE.values(), *(b[0] for b in BRON.values() if b[0])]:
        for u, s in spis.items():
            if u.startswith(k): urllib.request.urlretrieve(OBJAVERSE + s, os.path.join(folder, k + '.glb')); print(u, s); break


if __name__ == '__main__':
    if sys.argv[1] == '--pobierz': pobierz(sys.argv[2])
    else:
        for a in sys.argv[2:] or LUDKI: zloz(sys.argv[1], a, os.path.join(ROOT, 'godot', 'people'))
