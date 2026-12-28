#!/usr/bin/env python3
"""Seats the rifle in the soldiers' hands, in the model files themselves.

  python3 tools/anim/chwyt.py in.glb out.glb

The downloaded soldiers have straight fingers, the right palm lies ahead of the pistol grip and the
left one hangs under the hand guard. This bends the fingers, moves the rifle so that the pistol grip
lies in the right hand and brings the left hand to the hand guard (two-bone IK), clip by clip.
The game, Godot and Unity read the same files, so nothing has to be corrected while they load them.
A file is corrected once only (asset.extras.chwyt); start from the file in git to do it again.
"""
import json
import struct
import sys

import numpy as np

# measured on the rifles (metres), in the frame of ksztalt(): along the rifle, towards the magazine
# grip = middle of the pistol grip, loze = middle of the hand guard, spad = slope of the barrel
KARABIN = {
    'soldier_pl': dict(grip=(-0.250, 0.055), loze=(0.035, 0.000), spad=0.056),
    'soldier_ru': dict(grip=(-0.180, 0.045), loze=(0.115, -0.020), spad=0.083),
    'soldier_us': dict(grip=(-0.185, 0.105), loze=(0.140, 0.005), spad=0.055),
}
NIESIE = {'idle', 'walk', 'run', 'sprint', 'crouch_run', 'crouch_idle', 'turn'}  # the barrel is turned towards the left hand
CELUJE = {'aim', 'fire', 'fire_move', 'run_fire', 'fire_kneel', 'fire_prone', 'prone_idle', 'crawl', 'stand_to_crouch', 'stand_to_kneel',
          'kneel_to_stand', 'kneel_to_prone', 'prone_to_kneel', 'prone_to_crouch'}  # the barrel keeps its direction
SZTYWNO = {'reload'}  # the left hand lets go: the rifle stays in the right one as in the first frame
KNYKCIE = 0.105  # wrist to the root of the fingers
R_PRAWA, R_LEWA = 0.034, 0.043  # radius of the bent fingers
HZ = 30

TYP = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
ILE = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


class Glb:
    def __init__(self, p):
        b = open(p, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]
        self.j = json.loads(b[20:20 + n]); self.b = bytearray(b[28 + n:])

    def _gdzie(self, i):
        a = self.j['accessors'][i]; v = self.j['bufferViews'][a['bufferView']]; t = np.dtype(TYP[a['componentType']]); c = ILE[a['type']]
        return v.get('byteOffset', 0) + a.get('byteOffset', 0), v.get('byteStride') or t.itemsize * c, t, c, a['count']

    def acc(self, i):
        o, k, t, c, n = self._gdzie(i)
        return np.array([np.frombuffer(self.b, t, c, o + q * k) for q in range(n)], float)

    def nadpisz(self, i, x):
        o, k, t, c, n = self._gdzie(i); x = np.asarray(x, t)
        for q in range(n): self.b[o + q * k:o + q * k + t.itemsize * c] = x[q].tobytes()
        if 'min' in self.j['accessors'][i]: self.j['accessors'][i].update(min=x.min(0).tolist(), max=x.max(0).tolist())

    def nowy(self, x, typ):
        x = np.asarray(x, '<f4'); self.b += b'\0' * (-len(self.b) % 4)
        self.j['bufferViews'].append(dict(buffer=0, byteOffset=len(self.b), byteLength=x.nbytes)); self.b += x.tobytes()
        a = dict(bufferView=len(self.j['bufferViews']) - 1, componentType=5126, count=len(x), type=typ)
        if typ == 'SCALAR': a.update(min=[float(x.min())], max=[float(x.max())])
        self.j['accessors'].append(a); return len(self.j['accessors']) - 1

    def sprzataj(self):
        """Drops the accessors no longer used (the replaced keys)."""
        j = self.j; uz = set()
        for m in j['meshes']:
            for p in m['primitives']: uz |= set(p['attributes'].values()) | ({p['indices']} if 'indices' in p else set())
        for s in j['skins']: uz.add(s['inverseBindMatrices'])
        for a in j['animations']:
            for s in a['samplers']: uz |= {s['input'], s['output']}
        nr, acc, buf, bv = {}, [], bytearray(), []
        for i in sorted(uz):
            a = dict(j['accessors'][i]); x = self.acc(i); t = np.dtype(TYP[a['componentType']]); d = x.astype(t).tobytes()
            if a['bufferView'] is not None and t.itemsize * ILE[a['type']] % 4: # keep every vertex attribute on 4 bytes
                k = t.itemsize * ILE[a['type']]
                if a['type'] != 'SCALAR': raise SystemExit('unexpected layout')
            buf += b'\0' * (-len(buf) % 4); v = dict(buffer=0, byteOffset=len(buf), byteLength=len(d)); buf += d
            q = j['bufferViews'][a['bufferView']].get('target')
            if q: v['target'] = q
            a.pop('byteOffset', None); a['bufferView'] = len(bv); bv.append(v); nr[i] = len(acc); acc.append(a)
        for im in j.get('images', []):
            v = j['bufferViews'][im['bufferView']]; o = v.get('byteOffset', 0); d = self.b[o:o + v['byteLength']]; buf += b'\0' * (-len(buf) % 4)
            im['bufferView'] = len(bv); bv.append(dict(buffer=0, byteOffset=len(buf), byteLength=len(d))); buf += d
        for m in j['meshes']:
            for p in m['primitives']:
                p['attributes'] = {k: nr[v] for k, v in p['attributes'].items()}
                if 'indices' in p: p['indices'] = nr[p['indices']]
        for s in j['skins']: s['inverseBindMatrices'] = nr[s['inverseBindMatrices']]
        for a in j['animations']:
            for s in a['samplers']: s['input'], s['output'] = nr[s['input']], nr[s['output']]
        j['accessors'], j['bufferViews'], self.b = acc, bv, buf

    def zapisz(self, p):
        self.b += b'\0' * (-len(self.b) % 4); self.j['buffers'] = [dict(byteLength=len(self.b))]
        s = json.dumps(self.j, separators=(',', ':'), ensure_ascii=False).encode(); s += b' ' * (-len(s) % 4)
        with open(p, 'wb') as f:
            f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(s) + len(self.b)) + struct.pack('<I4s', len(s), b'JSON') + s + struct.pack('<I4s', len(self.b), b'BIN\0') + self.b)


def jedn(v): return v / np.linalg.norm(v)
def qm(q):
    x, y, z, w = jedn(np.asarray(q, float))
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
def mq(m):
    k = np.array([[m[0, 0] - m[1, 1] - m[2, 2], 0, 0, 0], [m[0, 1] + m[1, 0], m[1, 1] - m[0, 0] - m[2, 2], 0, 0], [m[0, 2] + m[2, 0], m[1, 2] + m[2, 1], m[2, 2] - m[0, 0] - m[1, 1], 0],
                  [m[2, 1] - m[1, 2], m[0, 2] - m[2, 0], m[1, 0] - m[0, 1], np.trace(m)]]) / 3
    return np.linalg.eigh(k)[1][:, -1]
def trs(t, q, s): m = np.eye(4); m[:3, :3] = qm(q) * s; m[:3, 3] = t; return m
def obr(m): return m[:3, :3] / np.linalg.norm(m[:3, :3], axis=0)
def wokol(os_, a):
    x, y, z = jedn(os_); k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]]); return np.eye(3) + np.sin(a) * k + (1 - np.cos(a)) * k @ k
def na(a, b):
    a, b = jedn(a), jedn(b); c = np.cross(a, b); k = np.array([[0, -c[2], c[1]], [c[2], 0, -c[0]], [-c[1], c[0], 0]]); return np.eye(3) + k + k @ k / (1 + a @ b)
def raz(m, p): return (m @ [*p, 1])[:3]


class Zolnierz:
    def __init__(self, p):
        g = self.g = Glb(p); N = self.N = g.j['nodes']; s = g.j['skins'][0]; self.J = J = s['joints']
        if g.j['asset'].get('extras', {}).get('chwyt'): raise SystemExit(p + ': already corrected')
        self.ib = g.acc(s['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1); self.rodzic = {c: i for i, n in enumerate(N) for c in n.get('children', [])}
        self.b = lambda n: next(j for j in J if N[j]['name'].split(':')[-1] == n)
        self.zero = {i: (np.array(n.get('translation', [0, 0, 0.])), np.array(n.get('rotation', [0, 0, 0, 1.])), np.array(n.get('scale', [1, 1, 1.]))) for i, n in enumerate(N)}
        self.siatka = next(n for n in N if n.get('name', '').startswith('soldier')); self.nazwa = self.siatka['name']

    def czesc(self, mesh, kosc):
        """vertices held by the bone, per primitive: (primitive, mask, positions in the bone's space)"""
        k = self.J.index(kosc)
        for p in self.g.j['meshes'][mesh]['primitives']:
            a = p['attributes']; jo, we, v = self.g.acc(a['JOINTS_0']), self.g.acc(a['WEIGHTS_0']), self.g.acc(a['POSITION']); m = jo[np.arange(len(jo)), we.argmax(1)] == k
            yield p, m, (np.c_[v, np.ones(len(v))] @ self.ib[k].T)[:, :3]

    def ksztalt(self):
        """The rifle in its bone's space: pistol grip, hand guard, axes forward / up / left."""
        k = KARABIN[self.nazwa]; q = np.concatenate([v[np.unique(i := self.g.acc(p['indices']).astype(int).reshape(-1, 3)[m[self.g.acc(p['indices']).astype(int).reshape(-1, 3)].all(1)])]
                                                     for p, m, v in self.czesc(self.siatka['mesh'], self.b('Rifle')) if m.any()])
        c = q.mean(0); w = np.linalg.svd(q - c)[2]; e1 = w[0] * np.sign(w[0][1]); e2 = np.cross(w[2], e1)
        if ((q - c) @ e2).max() < -((q - c) @ e2).min(): e2 = -e2
        f = jedn(e1 + e2 * k['spad']); up = jedn(-e2 + e1 * k['spad'])
        P = lambda x: c + e1 * x[0] + e2 * x[1]
        return P(k['grip']), P(k['loze']), np.c_[f, up, np.cross(up, f)]

    def dlon(self, s):
        """The hand's own axes: along the fingers, out of the palm (down in the T-pose), and the middle of its width."""
        j = self.b(s); B = np.linalg.inv(self.ib[self.J.index(j)]); n = obr(B).T @ [0, -1.0, 0]; d = np.array([0, 1.0, 0]); n = jedn(n - d * (n @ d)); b = np.cross(d, n)
        v = np.concatenate([v[m] for _, m, v in self.czesc(self.siatka['mesh'], j) if m.any()]); f = v[v[:, 1] > KNYKCIE + 0.03]
        return j, d, n, b, float(np.median(f @ b)), float(np.median(v[(v[:, 1] > 0.06) & (v[:, 1] < KNYKCIE + 0.02)] @ n))

    def palce(self, s, r):
        """Bends the straight fingers round a cylinder of radius r; its middle is where the held thing goes."""
        j, d, n, b, sr, gr = self.dlon(s); k = self.J.index(j); B = np.linalg.inv(self.ib[k])
        for nd in self.N:
            if 'mesh' not in nd or nd['name'] == 'at': continue
            for p, m, v in self.czesc(nd['mesh'], j):
                m = m & (v @ d > KNYKCIE)
                if not m.any(): continue
                x = v[m]; o = self.g.acc(p['attributes']['NORMAL']); y = o[m] @ self.ib[k][:3, :3].T; s_, h = x @ d - KNYKCIE, x @ n - gr; a = s_ / r; c, z = np.cos(a), np.sin(a)
                nowe = np.outer(KNYKCIE + (r - h) * z, d) + np.outer(gr + r - (r - h) * c, n) + np.outer(x @ b, b)
                yn = np.outer((y @ d) * c - (y @ n) * z, d) + np.outer((y @ d) * z + (y @ n) * c, n) + np.outer(y @ b, b)
                V = self.g.acc(p['attributes']['POSITION']); V[m] = (np.c_[nowe, np.ones(len(nowe))] @ B.T)[:, :3]; self.g.nadpisz(p['attributes']['POSITION'], V)
                yn = yn @ B[:3, :3].T; o[m] = yn / np.linalg.norm(yn, axis=1)[:, None]; self.g.nadpisz(p['attributes']['NORMAL'], o)
        return j, KNYKCIE * d + (gr + r) * n + sr * b, d, n, b

    # ---- clips
    def tory(self, a):
        t = {}
        for c in a['channels']:
            s = a['samplers'][c['sampler']]; t[(c['target']['node'], c['target']['path'])] = (self.g.acc(s['input']).reshape(-1), self.g.acc(s['output']), s.get('interpolation', 'LINEAR'))
        return t

    def swiat(self, tor, t):
        p = {}
        for j in range(len(self.N)):
            x = list(self.zero[j])
            for q, path in enumerate(('translation', 'rotation', 'scale')):
                if (j, path) not in tor: continue
                T, V, tryb = tor[(j, path)]; i = int(np.clip(np.searchsorted(T, t, 'right') - 1, 0, len(T) - 1)); k = min(i + 1, len(T) - 1); A, B = V[i], V[k]
                u = 0 if k == i or tryb == 'STEP' else float(np.clip((t - T[i]) / (T[k] - T[i]), 0, 1))
                if path == 'rotation' and A @ B < 0: B = -B
                x[q] = A + (B - A) * u
            p[j] = trs(*x)
        m = {}
        def w(j):
            if j not in m: m[j] = w(self.rodzic[j]) @ p[j] if j in self.rodzic else p[j]
            return m[j]
        for j in range(len(self.N)): w(j)
        return m

    def popraw(self):
        G, L, F = self.ksztalt(); pr, Cp, *_ = self.palce('RightHand', R_PRAWA); le, Cl, dl, nl, bl = self.palce('LeftHand', R_LEWA)
        rf, ra, pl = self.b('Rifle'), self.b('LeftArm'), self.b('LeftForeArm')
        f, up, lewo = F.T
        # the left hand lies under the guard, fingers across it to the right and forward, palm up
        nw = jedn(up - 0.35 * lewo); dw = f * np.cos(np.radians(55)) - lewo * np.sin(np.radians(55)); dw = jedn(dw - nw * (dw @ nw))
        reka = np.c_[dw, nw, np.cross(dw, nw)] @ np.c_[dl, nl, bl].T
        opis = {}
        for a in self.g.j['animations']:
            n = a['name']; tor = self.tory(a); dlug = max(v[0][-1] for v in tor.values()); ile = max(2, int(np.ceil(dlug * HZ)) + 1); T = np.linspace(0, dlug, ile); kl = {k: [] for k in ('rt', 'rq', 'a', 'f', 'h')}; stale = None; brak = 0; skok = []
            for t in T:
                m = self.swiat(tor, t); R = m[rf]; P = raz(m[pr], Cp); Ro = obr(R)
                if n in NIESIE: Ro = na(Ro @ (L - G), raz(m[le], Cl) - P) @ Ro
                if n in NIESIE | CELUJE | SZTYWNO:
                    nowy = np.eye(4); nowy[:3, :3] = Ro; nowy[:3, 3] = P - Ro @ G
                    if n in SZTYWNO:
                        if stale is None: stale = np.linalg.inv(m[pr]) @ nowy
                        nowy = m[pr] @ stale
                else:  # throwing, launcher, dying: the rifle only slides along itself as far as it does when aiming
                    nowy = R.copy(); nowy[:3, 3] = raz(R, self.zsun)
                if n == 'aim' and t == T[0]: self.zsun = raz(np.linalg.inv(R), nowy[:3, 3])
                lok = np.linalg.inv(m[pr]) @ nowy; kl['rt'].append(lok[:3, 3]); kl['rq'].append(mq(obr(lok)))
                if n not in NIESIE | CELUJE: continue
                S, E, W = m[ra][:3, 3], m[pl][:3, 3], m[le][:3, 3]; H = nowy[:3, :3] @ reka; cel = raz(nowy, L) - H @ Cl
                x, y = np.linalg.norm(E - S), np.linalg.norm(W - E); v = cel - S; o = np.linalg.norm(v); z = min(o, (x + y) * 0.995); brak = max(brak, o - z); skok.append(np.linalg.norm(cel - W)); v = v / o
                c = (x * x + z * z - y * y) / (2 * x * z); bok = E - S; bok = jedn(bok - v * (bok @ v)); E2 = S + v * x * c + bok * x * np.sqrt(max(0, 1 - c * c)); W2 = S + v * z
                A = na(E - S, E2 - S) @ obr(m[ra]); B = na(W - E, W2 - E2) @ obr(m[pl])
                # half of the hand's twist goes to the forearm, so the wrist is not wrung
                q = B.T @ H @ (obr(m[pl]).T @ obr(m[le])).T; os_ = B.T @ jedn(W2 - E2); kat = np.arctan2(np.array([q[2, 1] - q[1, 2], q[0, 2] - q[2, 0], q[1, 0] - q[0, 1]]) @ os_, np.trace(q) - 1 if abs(np.trace(q) - 1) > 1e-6 else 1e-6)
                B = B @ wokol(os_, kat * 0.5)
                kl['a'].append(mq(obr(m[self.rodzic[ra]]).T @ A)); kl['f'].append(mq(A.T @ B)); kl['h'].append(mq(B.T @ H))
            for (k, j, path) in (('rt', rf, 'translation'), ('rq', rf, 'rotation'), ('a', ra, 'rotation'), ('f', pl, 'rotation'), ('h', le, 'rotation')):
                if kl[k]: self.kanal(a, j, path, T, np.array(kl[k]))
            opis[n] = (round(brak, 3), round(float(np.mean(skok)), 3) if skok else None)
        self.g.j['asset'].setdefault('extras', {})['chwyt'] = 1; self.g.sprzataj(); return opis

    def kanal(self, a, j, path, T, V):
        if path == 'rotation':
            for i in range(1, len(V)):
                if V[i] @ V[i - 1] < 0: V[i] = -V[i]
        # keeps only the keys that the straight line between their neighbours would miss
        eps = 0.0008 if path == 'translation' else 0.0015; zost = {0, len(T) - 1}; stos = [(0, len(T) - 1)]
        while stos:
            p, k = stos.pop()
            if k - p < 2: continue
            u = ((T[p + 1:k] - T[p]) / (T[k] - T[p]))[:, None]; e = np.abs(V[p] + (V[k] - V[p]) * u - V[p + 1:k]).max(1); i = int(e.argmax())
            if e[i] > eps: zost.add(p + 1 + i); stos += [(p, p + 1 + i), (p + 1 + i, k)]
        z = sorted(zost); s = dict(input=self.g.nowy(T[z], 'SCALAR'), output=self.g.nowy(V[z], 'VEC3' if path == 'translation' else 'VEC4'), interpolation='LINEAR')
        c = next(c for c in a['channels'] if c['target'].get('node') == j and c['target']['path'] == path); a['samplers'][c['sampler']] = s


if __name__ == '__main__':
    z = Zolnierz(sys.argv[1]); o = z.popraw(); z.g.zapisz(sys.argv[2])
    print(sys.argv[2], z.nazwa, 'left hand short by', {k: v[0] for k, v in o.items() if v[0] > 0.005} or 'nothing', '| moved', {k: v[1] for k, v in o.items() if v[1]})
