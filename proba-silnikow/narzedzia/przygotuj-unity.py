#!/usr/bin/env python3
"""Turns the shared trial data and the game's models into files for the Unity project.

Everything goes into unity/Assets/Resources/dane/swiat.bytes (read by Dane.cs) plus plain textures and sounds,
so Unity needs no extra import packages. The game's space is right-handed, Unity's left-handed: z changes sign,
and with it the winding of triangles, the rotations and the matrices.
Needs: numpy, Pillow."""
import io, json, os, shutil, struct, sys
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); PUB = os.path.join(ROOT, '..', 'public'); DANE = os.path.join(ROOT, 'dane')
RES = os.path.join(ROOT, 'unity', 'Assets', 'Resources')
KLUCZ = {'k2': 'mbt_k2', 't90m': 'mbt_east', 't72b3m': 'mbt_east', 'bmp3': 'ifv_bmp3', 'borsuk': 'ifv_borsuk', 'msta': 'art_msta', 'krab': 'art_krab'}
DWIE_RECE = {'idle', 'walk', 'run', 'sprint', 'crouch_run', 'crouch_idle', 'turn'}
HZ = 30
for d in ('dane', 'tex', 'dzwiek'): os.makedirs(os.path.join(RES, d), exist_ok=True)


class Pisz:
    def __init__(self): self.b = io.BytesIO()
    def i(self, *v): self.b.write(struct.pack('<%di' % len(v), *[int(x) for x in v]))
    def f(self, *v): self.b.write(struct.pack('<%df' % len(v), *[float(x) for x in v]))
    def s(self, t): t = t.encode(); assert len(t) < 128; self.b.write(bytes([len(t)]) + t)
    def fa(self, a): self.b.write(np.asarray(a, '<f4').tobytes())
    def ia(self, a): self.b.write(np.asarray(a, '<i4').tobytes())


class Glb:
    TYP = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}; ILE = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
    def __init__(self, p):
        b = open(p, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; self.j = json.loads(b[20:20 + n]); self.bin = b[28 + n:]
    def widok(self, k): v = self.j['bufferViews'][k]; o = v.get('byteOffset', 0); return self.bin[o:o + v['byteLength']], v.get('byteStride')
    def acc(self, k):
        a = self.j['accessors'][k]; t = np.dtype(self.TYP[a['componentType']]); n = self.ILE[a['type']]; b, s = self.widok(a['bufferView']); o = a.get('byteOffset', 0); c = a['count']
        s = s or t.itemsize * n
        x = np.lib.stride_tricks.as_strided(np.frombuffer(b, 'u1')[o:], (c, t.itemsize * n), (s, 1)).copy().view(t).reshape(c, n)
        if a.get('normalized'): x = x / np.iinfo(t).max
        return x.astype('f8') if t.kind == 'f' or a.get('normalized') else x.astype('i8')


w = Pisz(); materialy, siatki, tekstury = [], [], {}


def tekstura(g, nazwa, idx):
    t = g.j['textures'][idx]; src = t.get('source', t.get('extensions', {}).get('EXT_texture_webp', {}).get('source')); k = (nazwa, src)
    if k not in tekstury:
        im = g.j['images'][src]; b, _ = g.widok(im['bufferView']); x = Image.open(io.BytesIO(b)); alfa = x.mode in ('RGBA', 'LA', 'P') and x.convert('RGBA').getextrema()[3][0] < 255
        n = '%s_%d' % (nazwa, src); x.convert('RGBA' if alfa else 'RGB').save(os.path.join(RES, 'tex', n + ('.png' if alfa else '.jpg')), quality=92); tekstury[k] = n
    return tekstury[k]


def material(g, nazwa, m, jasnosc=1.0):
    p = m.get('pbrMetallicRoughness', {}); k = p.get('baseColorFactor', [1, 1, 1, 1]); t = p.get('baseColorTexture')
    materialy.append((tekstura(g, nazwa, t['index']) if t else '', [k[0] * jasnosc, k[1] * jasnosc, k[2] * jasnosc, k[3]], 1 - p.get('roughnessFactor', 1), p.get('metallicFactor', 1), {'MASK': 1, 'BLEND': 2}.get(m.get('alphaMode'), 0)))
    return len(materialy) - 1


Z = np.array([1, 1, -1.0])


def siatka(g, nazwa, mesh, mat0, skora=False):
    poz, nor, uv, kol, jo, we, sub, baza = [], [], [], [], [], [], [], 0
    for p in g.j['meshes'][mesh]['primitives']:
        a = p['attributes']; v = g.acc(a['POSITION']); n = len(v); poz.append(v * Z); nor.append(g.acc(a['NORMAL']) * Z)
        uv.append(g.acc(a['TEXCOORD_0']) * [1, -1] + [0, 1] if 'TEXCOORD_0' in a else np.zeros((n, 2)))
        # the vertex colours of the vehicles are only marks for the old loader; those of the exported parts are real shading
        kol.append(g.acc(a['COLOR_0'])[:, :3] if 'COLOR_0' in a and nazwa.startswith('czesc_') else np.ones((n, 3)))
        if skora: jo.append(g.acc(a['JOINTS_0'])); we.append(g.acc(a['WEIGHTS_0']))
        i = g.acc(p['indices']).reshape(-1) if 'indices' in p else np.arange(n); sub.append((mat0 + p.get('material', 0), (i.reshape(-1, 3)[:, ::-1] + baza).reshape(-1))); baza += n
    siatki.append((nazwa, np.concatenate(poz), np.concatenate(nor), np.concatenate(uv), np.concatenate(kol), sub, (np.concatenate(jo), np.concatenate(we)) if skora else None)); return len(siatki) - 1


# ---- parts of the village, trees
g = Glb(os.path.join(DANE, 'czesci.glb')); m0 = len(materialy)
for m in g.j['materials']: material(g, 'czesc', m)
czesci = {n['name']: siatka(g, 'czesc_' + n['name'], n['mesh'], m0) for n in g.j['nodes'] if 'mesh' in n}
uklad = json.load(open(os.path.join(DANE, 'uklad.json'))); grupy = []
S = np.diag([1, 1, -1, 1.0])
for n, u in uklad.items():
    if u['grupa'].startswith('drzewo') or n not in czesci: continue
    m = np.array(u['m']).reshape(-1, 4, 4).transpose(0, 2, 1); m = S @ m @ S; c = np.array(u['c']).reshape(-1, 3) if u['c'] else np.ones((len(m), 3))
    grupy.append((u['grupa'], czesci[n], np.concatenate([m[:, :3, :].reshape(-1, 12), c], 1)))
drzewa = []
for r in ('swierk1', 'swierk2', 'brzoza'):
    d = np.fromfile(os.path.join(DANE, 'drzewa_%s.f32' % r), '<f4').reshape(-1, 9).copy(); d[:, 2] *= -1; d[:, 3] *= -1
    cz = {k: next((i for n, i in czesci.items() if n.startswith('drzewo_%s_%s' % (r, k))), -1) for k in ('full_korona', 'full_pien', 'lite_korona', 'lite_pien', 'daleko')}
    drzewa.append((r, list(cz.values()), d))

# ---- vehicles
pojazdy = {}
for plik in sorted(set(KLUCZ.values())):
    g = Glb(os.path.join(PUB, 'models/rts', plik + '.glb')); s = json.load(open(os.path.join(PUB, 'models/rts', plik + '.json'))); m0 = len(materialy); k = min(2.6, max(1.0, 0.15 / max(0.02, s.get('albedo', 0.12))))
    for m in g.j['materials']: material(g, plik, m, k)
    pojazdy[plik] = ([siatka(g, plik + '_' + n, next(q['mesh'] for q in g.j['nodes'] if q.get('name') == n), m0) for n in ('hull', 'turret', 'gun')], [np.array(s[q]) * Z for q in ('turretPivot', 'gunPivot', 'muzzle')])


# ---- soldiers: clips sampled at 30 Hz, with the rifle laid through both palms (src/rts/render/rifleHold.ts)
def qm(q):
    x, y, z, v = q; return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * v), 2 * (x * z + y * v)], [2 * (x * y + z * v), 1 - 2 * (x * x + z * z), 2 * (y * z - x * v)], [2 * (x * z - y * v), 2 * (y * z + x * v), 1 - 2 * (x * x + y * y)]])
def mq(m):
    t = np.trace(m)
    if t > 0: s = np.sqrt(t + 1) * 2; q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4]
    else:
        i = int(np.argmax(np.diag(m))); j, k = (i + 1) % 3, (i + 2) % 3; s = np.sqrt(max(1e-12, 1 + m[i, i] - m[j, j] - m[k, k])) * 2; q = [0, 0, 0, (m[k, j] - m[j, k]) / s]; q[i] = s / 4; q[j] = (m[j, i] + m[i, j]) / s; q[k] = (m[k, i] + m[i, k]) / s
    q = np.array(q); return q / np.linalg.norm(q)
def trs(t, q, s): m = np.eye(4); m[:3, :3] = qm(q) * s; m[:3, 3] = t; return m
def obrot(a, b):
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b); c = np.cross(a, b); d = a @ b; k = np.array([[0, -c[2], c[1]], [c[2], 0, -c[0]], [-c[1], c[0], 0]]); return np.eye(3) + k + k @ k / (1 + d)


def zolnierz(plik):
    g = Glb(os.path.join(PUB, 'models/rts', plik + '.glb')); N = g.j['nodes']; skin = g.j['skins'][0]; J = skin['joints']; nr = {n: i for i, n in enumerate(J)}
    m0 = len(materialy)
    for m in g.j['materials']: material(g, plik, m, 1.7)
    si = siatka(g, plik, next(n['mesh'] for n in N if 'mesh' in n and n['name'].startswith('soldier')), m0, True)
    rodzic = {c: i for i, n in enumerate(N) for c in n.get('children', [])}; ibm = g.acc(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
    zero = {i: (np.array(N[i].get('translation', [0, 0, 0.])), np.array(N[i].get('rotation', [0, 0, 0, 1.])), np.array(N[i].get('scale', [1, 1, 1.]))) for i in range(len(N))}
    korzen = np.eye(4); k = rodzic.get(next(j for j in J if rodzic.get(j) not in nr))
    while k is not None: korzen = trs(*zero[k]) @ korzen; k = rodzic.get(k)
    kolej = []
    def dodaj(j): kolej.append(j); [dodaj(c) for c in N[j].get('children', []) if c in nr]
    [dodaj(j) for j in J if rodzic.get(j) not in nr]
    b = lambda s: next(j for j in J if N[j]['name'].endswith(s)); rf, pr, le = b('Rifle'), b('RightHand'), b('LeftHand')
    def klip(n):
        a = next(a for a in g.j['animations'] if a['name'] == n); tor = {}; dl = 0
        for c in a['channels']:
            s = a['samplers'][c['sampler']]; t = g.acc(s['input']).reshape(-1); dl = max(dl, t[-1]); tor[(c['target']['node'], c['target']['path'])] = (t, g.acc(s['output']), s.get('interpolation', 'LINEAR'))
        return tor, dl
    def poza(tor, t):
        p = {}
        for j in J:
            x = list(zero[j])
            for q, path in enumerate(('translation', 'rotation', 'scale')):
                if (j, path) not in tor: continue
                T, V, tryb = tor[(j, path)]; i = int(np.clip(np.searchsorted(T, t, 'right') - 1, 0, len(T) - 1)); k = min(i + 1, len(T) - 1); u = 0 if k == i or tryb == 'STEP' else np.clip((t - T[i]) / (T[k] - T[i]), 0, 1); A, B = V[i], V[k]
                if path == 'rotation' and A @ B < 0: B = -B
                v = A + (B - A) * u; x[q] = v / np.linalg.norm(v) if path == 'rotation' else v
            p[j] = x
        return p
    def swiat(p):
        m = {}
        for j in kolej: m[j] = (m[rodzic[j]] if rodzic.get(j) in nr else korzen) @ trs(*p[j])
        return m
    def dlon(m, j): a = m[j][:3, 3]; d = a - m[rodzic[j]][:3, 3]; return a + d / np.linalg.norm(d) * 0.08
    tor, dl = klip('aim'); m = swiat(poza(tor, dl * 0.4)); inv = np.linalg.inv(m[rf]); uch = (inv @ [*dlon(m, pr), 1])[:3]; loz = (inv @ [*dlon(m, le), 1])[:3]
    klipy = []
    for n in bitwa['clips']:
        tor, dl = klip(n); ile = int(dl * HZ) + 1; dane = np.zeros((ile, len(J), 7))
        for i in range(ile):
            p = poza(tor, i / HZ)
            if n in DWIE_RECE:
                m = swiat(p); P, L = dlon(m, pr), dlon(m, le); G = (m[rf] @ [*uch, 1])[:3]; D = (m[rf] @ [*loz, 1])[:3] - G; r = obrot(D, L - P); M = np.eye(4); M[:3, :3] = r; M[:3, 3] = P - r @ G
                lok = np.linalg.inv(m[rodzic[rf]]) @ M @ m[rf]; s = np.linalg.norm(lok[:3, :3], axis=0); p[rf] = [lok[:3, 3], mq(lok[:3, :3] / s), s]
            for j in J: dane[i, nr[j], :3] = p[j][0] * Z; dane[i, nr[j], 3:] = p[j][1] * [-1, -1, 1, 1]
        klipy.append((n, dane))
    print(plik, 'kości', len(J), 'klipy', [(n, len(d)) for n, d in klipy])
    return si, [nr.get(rodzic.get(j), -1) for j in J], [zero[j][2] for j in J], S @ korzen @ S, S @ ibm @ S, klipy


bitwa = json.load(open(os.path.join(DANE, 'bitwa.json'))); ludzie = [zolnierz('inf_pl'), zolnierz('inf_ru')]; mapa = json.load(open(os.path.join(DANE, 'mapa.json')))

# ---- writing
w.i(0x4B5A); w.f(mapa['srodek'][0], -mapa['srodek'][1], mapa['pol'], mapa['sun'][0], mapa['sun'][1], -mapa['sun'][2])
h = np.fromfile(os.path.join(DANE, 'wysokosci.f32'), '<f4').reshape(1025, 1025)[::-1]; w.fa(h)  # row 0 = the lowest Unity z
w.i(len(materialy))
for t, k, gl, me, tr in materialy: w.s(t); w.f(*k, gl, me); w.i(tr)
w.i(len(siatki))
for n, p, no, uv, k, sub, sk in siatki:
    w.s(n); w.i(len(p)); w.fa(p); w.fa(no); w.fa(uv); w.fa(k); w.i(len(sub))
    for m, i in sub: w.i(m, len(i)); w.ia(i)
    w.i(1 if sk else 0)
    if sk: w.ia(sk[0]); w.fa(sk[1])
w.i(len(grupy))
for n, s, d in grupy: w.s(n); w.i(s, len(d)); w.fa(d)
w.i(len(drzewa))
for n, cz, d in drzewa: w.s(n); w.i(*cz); w.i(len(d)); w.fa(d)
w.i(len(pojazdy))
for n, (s, p) in pojazdy.items(): w.s(n); w.i(*s); [w.f(*q) for q in p]
w.i(len(ludzie))
for si, ro, sk, ko, ib, kl in ludzie:
    w.i(si, len(ro)); w.ia(ro); w.fa(sk); w.fa(ko); w.fa(ib); w.i(len(kl))
    for n, d in kl: w.s(n); w.i(len(d)); w.fa(d)
U = bitwa['units']; F = bitwa['frames']; w.i(bitwa['hz'], len(U))
for u in U: w.i(u['id'], u['side'], 1 if u['inf'] else 0, u['men'] if u['inf'] else 0); w.s(u['key']); w.s(KLUCZ.get(u['key'], ''))
w.i(len(F))
for q in F:
    for u, p in zip(U, q):
        w.f(p[0], p[1], -p[2], np.pi - p[3], -p[4], p[5], p[6])
        for m in range(u['men'] if u['inf'] else 0): o = 7 + m * 4; w.f(p[o], p[o + 1], p[o + 2], p[o + 3])
E_ = bitwa['events']; w.i(len(E_))
for e in E_:
    w.f(e['at'], e.get('x', 0), e.get('y', 0), -e.get('z', 0), e.get('tx', 0), e.get('ty', 0), -e.get('tz', 0), e.get('size', 0), e.get('delay', 0)); w.i(e.get('unitId', -1), 1 if e.get('big') else 0); w.s(e['t']); w.s(e.get('kind') or '')
open(os.path.join(RES, 'dane', 'swiat.bytes'), 'wb').write(w.b.getvalue()); print('swiat.bytes', w.b.tell() // 1024, 'KB, siatek', len(siatki), 'materiałów', len(materialy))

for f in ('kolor_calosc', 'ziemia_0', 'ziemia_1', 'ziemia_2', 'ziemia_3'): shutil.copy(os.path.join(DANE, f + '.jpg'), os.path.join(RES, 'tex'))
for f in ('meadow', 'mud'):
    for k in ('col', 'nrm'): shutil.copy(os.path.join(PUB, 'textures/ground', '%s_%s.jpg' % (f, k)), os.path.join(RES, 'tex'))
Image.open(os.path.join(PUB, 'textures/decals/crater.webp')).convert('RGBA').save(os.path.join(RES, 'tex/lej.png'))
for s in 'cannon1 cannon2 cannon3 blast1 blast2 blast3 gun1 gun2 mg1 mg2 mg3 rifle1 rifle2 rifle3 howitzer1 rocket1 wreck1 birds'.split(): shutil.copy(os.path.join(PUB, 'sounds', s + '.mp3'), os.path.join(RES, 'dzwiek'))
