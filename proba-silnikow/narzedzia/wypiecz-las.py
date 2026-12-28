#!/usr/bin/env python3
"""Bakes light game trees from the Poly Haven originals (2-7 million triangles each).

Twigs are grouped into clusters; every cluster is photographed onto two crossed cards.
Output per tree: three detail levels, trunk with branches, and pictures of the whole tree from 16 sides.
  python3 wypiecz-las.py <folder with downloaded models> <output folder> [tree ...]
Needs: numpy scipy pillow moderngl meshoptimizer.
"""
import ctypes as ct, json, os, sys, time
import numpy as np, moderngl, meshoptimizer.simplifier as mo
from PIL import Image
from scipy.cluster.vq import kmeans2
from scipy.ndimage import gaussian_filter
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

WE, WY = sys.argv[1], sys.argv[2]
# source, node number, height in the game, width factor, mean leaf colour (sRGB) or None, clusters per level
DRZEWA = {
    'swierk_a': dict(k='fir_tree_01', nr=0, wys=17.0, szer=1.15, kolor=(80, 92, 50), kl=(560, 110, 26)),
    'swierk_b': dict(k='fir_tree_01', nr=1, wys=15.0, szer=1.15, kolor=(80, 92, 50), kl=(420, 90, 22)),
    'sosna_a': dict(k='pine_tree_01', nr=0, wys=18.0, szer=1.0, kolor=(84, 98, 62), kl=(480, 100, 24)),
    'sosna_b': dict(k='pine_tree_01', nr=2, wys=16.5, szer=1.05, kolor=(84, 98, 62), kl=(480, 100, 24)),
    'lisc_a': dict(k='tree_small_02', nr=0, wys=11.5, szer=1.2, kolor=(92, 112, 52), kl=(420, 90, 22)),
    'lisc_b': dict(k='jacaranda_tree', nr=0, wys=12.5, szer=0.62, kolor=(96, 112, 54), kl=(560, 110, 26)),
    'mlody': dict(k='fir_sapling_medium', nr=1, wys=6.0, szer=1.15, kolor=(82, 96, 52), kl=(200, 48, 12), bok=2048),
    'krzak_a': dict(k='island_tree_01', nr=0, wys=3.4, szer=1.0, kolor=(92, 110, 50), kl=(170, 44, 12), bok=2048),
    'krzak_b': dict(k='island_tree_02', nr=0, wys=2.8, szer=1.0, kolor=(98, 112, 56), kl=(150, 40, 12), bok=2048),
}
LISCIE = ('twig', 'twigs', 'leaves')
CT = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}; NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


Z, FP, UP = ct.c_size_t, ct.POINTER(ct.c_float), ct.POINTER(ct.c_uint)  # the package does not declare these itself
mo.lib.meshopt_simplifyWithAttributes.argtypes = [UP, UP, Z, FP, Z, Z, FP, Z, FP, Z, ct.POINTER(ct.c_ubyte), Z, ct.c_float, ct.c_uint, FP]
mo.lib.meshopt_simplifyWithAttributes.restype = mo.lib.meshopt_simplify.restype = mo.lib.meshopt_simplifySloppy.restype = Z
mo.lib.meshopt_simplify.argtypes = [UP, UP, Z, FP, Z, Z, Z, ct.c_float, ct.c_uint, FP]
mo.lib.meshopt_simplifySloppy.argtypes = [UP, UP, Z, FP, Z, Z, Z, ct.c_float, FP]


class Gltf:
    def __init__(s, k):
        s.d = os.path.join(WE, k, ''); s.j = json.load(open(s.d + k + '.gltf')); s.b = [np.memmap(s.d + b['uri'], 'u1', 'r') for b in s.j['buffers']]

    def acc(s, i):
        a = s.j['accessors'][i]; v = s.j['bufferViews'][a['bufferView']]; t = np.dtype(CT[a['componentType']]); n = NC[a['type']]
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0); assert v.get('byteStride', t.itemsize * n) == t.itemsize * n
        return np.frombuffer(s.b[v['buffer']][o:o + a['count'] * t.itemsize * n].tobytes(), t).reshape(-1, n)

    def czesci(s, nr):
        n = [n for n in s.j['nodes'] if 'mesh' in n][nr]
        for p in s.j['meshes'][n['mesh']]['primitives']:
            a = p['attributes']; P = s.acc(a['POSITION']).astype('f4')
            yield s.j['materials'][p['material']], P, s.acc(a['NORMAL']).astype('f4'), s.acc(a['TEXCOORD_0']).astype('f4') if 'TEXCOORD_0' in a else np.zeros((len(P), 2), 'f4'), s.acc(p['indices']).reshape(-1, 3).astype('i4')

    def obraz(s, m, co='baseColorTexture'):
        t = m['pbrMetallicRoughness'][co] if co == 'baseColorTexture' else m[co]
        return s.d + s.j['images'][s.j['textures'][t['index']]['source']]['uri']


def szary(p):
    a = np.asarray(Image.open(p))
    a = a[..., 3] if a.ndim == 3 and a.shape[2] == 4 and a[..., 3].std() > a[..., 0].std() else a[..., 0] if a.ndim == 3 else a
    return (a / (65535 if a.dtype != np.uint8 else 255)).astype('f4')


ctx = moderngl.create_standalone_context(backend='egl')
PR = ctx.program(vertex_shader='''#version 330
in vec3 p; in vec3 n; in vec2 u; in float a; uniform mat4 M; out vec3 vp; out vec3 vn; out vec2 vu; out float va;
void main(){ gl_Position=M*vec4(p,1); vp=p; vn=n; vu=u; va=a; }''', fragment_shader='''#version 330
in vec3 vp; in vec3 vn; in vec2 vu; in float va; uniform sampler2D T; uniform float prog; uniform vec3 srodek; uniform float puch; uniform vec3 wzm;
layout(location=0) out vec4 k; layout(location=1) out vec4 n;
void main(){ vec4 t=texture(T,vu); if(t.a<prog) discard;
 vec3 o=normalize(vp-srodek), m=normalize(vn); if(puch>0.0){ if(dot(m,o)<0.0) m=-m; m=normalize(m*(1.0-puch)+o*puch); }
 k=vec4(t.rgb*wzm,1); n=vec4(m*0.5+0.5,va); }''')


def tekstura(kol, alfa=None):
    a = np.full(kol.shape[:2] + (4,), 255, 'u1'); a[..., :3] = kol
    if alfa is not None: a[..., 3] = (alfa * 255).astype('u1')
    t = ctx.texture((a.shape[1], a.shape[0]), 4, a.tobytes()); t.build_mipmaps(); t.filter = (moderngl.LINEAR_MIPMAP_LINEAR, moderngl.LINEAR); return t


class Plotno:
    def __init__(s, n):
        s.n = n; s.f = ctx.framebuffer([ctx.texture((n, n), 4) for _ in range(2)], ctx.depth_renderbuffer((n, n)))

    def start(s, w, h):
        s.w, s.h = w, h; s.f.use(); s.f.viewport = (0, 0, w, h); s.f.clear(0, 0, 0, 0); ctx.enable(moderngl.DEPTH_TEST); ctx.disable(moderngl.CULL_FACE)

    def wez(s, ss):
        W, H = s.w // ss, s.h // ss
        r = [np.frombuffer(s.f.read((0, 0, s.w, s.h), 4, i), 'u1').reshape(s.h, s.w, 4)[::-1].astype('f4') / 255 for i in (0, 1)]
        sr = lambda x: x.reshape(H, ss, W, ss, -1).mean((1, 3)); a = (r[0][..., 3:] > 0.5).astype('f4'); A = sr(a); d = np.maximum(A, 1e-6)
        return np.concatenate([sr(r[0][..., :3] * a) / d, A], 2), np.concatenate([sr(r[1] * a) / d], 2)


def rzut(ex, ey, ez, c, w, h):
    m = np.eye(4); m[0, :3] = ex / w; m[1, :3] = ey / h; m[2, :3] = -ez / 60; m[:3, 3] = -m[:3, :3] @ c; return m.T.astype('f4').tobytes()


def dopelnij(o, a):
    """Spread colours into the empty pixels, so that smaller mip levels do not go dark."""
    if min(o.shape[:2]) <= 2: return np.where(a > 0, o, (o * a).sum((0, 1)) / max(a.sum(), 1e-6))
    H, W = o.shape[0] // 2, o.shape[1] // 2; f = lambda x: x[:H * 2, :W * 2].reshape(H, 2, W, 2, -1).mean((1, 3))
    A = f(a); m = dopelnij(f(o * a) / np.maximum(A, 1e-6), (A > 0).astype('f4')); g = np.repeat(np.repeat(m, 2, 0), 2, 1); g = np.pad(g, ((0, o.shape[0] - H * 2), (0, o.shape[1] - W * 2), (0, 0)), 'edge')
    return np.where(a > 0, o, g)


def pokrycie(a, prog=0.42):
    """Scale alpha so that cutting at the threshold keeps as much leaf as there really is."""
    cel = a.mean(); lo, hi = 0.2, 8.0
    for _ in range(14):
        s = (lo * hi) ** 0.5
        if (a * s > prog).mean() < cel: lo = s
        else: hi = s
    return np.clip(a * lo, 0, 1)


def zapisz(p, a, q=88): Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype('u1')).save(p, quality=q, method=4, **({'exact': True, 'alpha_quality': 90} if a.shape[2] == 4 else {}))


def cien(P, g=40):
    """How much sky reaches each place in the crown: density on a grid, summed along a few directions."""
    lo, hi = P.min(0), P.max(0); s = (hi - lo).max() / (g - 8); q = ((P - lo) / s + 4).astype('i4'); D = np.zeros((g, g, g), 'f4'); np.add.at(D, tuple(q.T), 1.0); D /= np.percentile(D[D > 0], 80); D = gaussian_filter(np.minimum(D, 1.5), 0.6)
    S = np.zeros_like(D); W = 0
    for e, n in ((90, 1), (50, 6), (15, 6)):
        for i in range(n):
            f = i * 2 * np.pi / n; d = np.array([np.cos(np.radians(e)) * np.cos(f), np.sin(np.radians(e)), np.cos(np.radians(e)) * np.sin(f)]); suma = np.zeros_like(D)
            for k in range(1, 14):
                o = np.round(d * k).astype(int); X = np.zeros_like(D); sl = lambda v: (slice(max(0, -v), g - max(0, v)), slice(max(0, v), g + min(0, v))); a, b, c = (sl(v) for v in o); X[a[0], b[0], c[0]] = D[a[1], b[1], c[1]]; suma += X
            w = 0.35 + np.sin(np.radians(e)); S += w * np.exp(-suma * s * 0.75); W += w
    S = gaussian_filter(S / W, 0.8); return lambda p: np.clip(S[tuple(np.clip((p - lo) / s + 4, 0, g - 1).astype('i4').T)], 0.05, 1)


def uprosc(P, N, U, i, ile, blad=0.05):
    # weld first: many originals keep separate corners, which blocks simplification
    _, a, b = np.unique(np.concatenate([np.round(P * 5000), np.round(U * 2000)], 1).astype('i8'), axis=0, return_index=True, return_inverse=True); b = b.ravel(); S = np.stack([np.bincount(b, N[:, x], len(a)) for x in range(3)], 1); P, U, N, i = P[a], U[a], (S / np.maximum(np.linalg.norm(S, axis=1, keepdims=True), 1e-9)).astype('f4'), b[i].astype('i4')
    if len(i) <= ile: return P, N, U, i
    o = np.zeros(i.size, 'u4'); at = np.concatenate([N, U], 1).astype('f4').copy(); n = mo.simplify_with_attributes(o, i.astype('u4').ravel().copy(), P.copy(), at, np.array([.2, .2, .2, .4, .4], 'f4'), target_index_count=ile * 3, target_error=blad)
    if n > ile * 4: # seams in the picture still block it: simplify by shape alone, the bark hides the difference
        _, a, b = np.unique(np.round(P * 5000).astype('i8'), axis=0, return_index=True, return_inverse=True); q = a[b.ravel()][i].astype('u4').ravel()
        d = np.zeros(i.size, 'u4'); w = lambda x, t: x.ctypes.data_as(t)
        n = mo.lib.meshopt_simplify(w(d, UP), w(q, UP), q.size, w(P, FP), len(P), 12, ile * 3, blad * 3, 0, None); o = d
        if n > ile * 4: n = mo.lib.meshopt_simplifySloppy(w(d, UP), w(q, UP), q.size, w(P, FP), len(P), 12, ile * 3, 1.0, None)
    j = o[:n].astype('i4'); u, k = np.unique(j, return_inverse=True); return P[u], N[u], U[u], k.reshape(-1, 3).astype('i4')


def skladowe(P, i):
    q = np.round(P * 20000).astype('i8'); _, v = np.unique(q @ np.array([1, 2 ** 21, 2 ** 42]), return_inverse=True); j = v[i]; M = int(v.max()) + 1
    c, l = connected_components(coo_matrix((np.ones(2 * len(j), 'u1'), (np.r_[j[:, 0], j[:, 1]], np.r_[j[:, 1], j[:, 2]])), shape=(M, M)), directed=False); return c, l[j[:, 0]]


def ukladaj(wym, bok):
    """Shelf packing of w x h boxes (metres) into a square; returns pixels per metre and places."""
    kol = np.argsort(-wym[:, 1]); d = (bok * bok / wym.prod(1).sum()) ** 0.5
    while True:
        m = np.zeros((len(wym), 4), int); x = y = rz = 0; ok = True
        for k in kol:
            w, h = max(8, int(wym[k, 0] * d)), max(8, int(wym[k, 1] * d))
            if x + w + 4 > bok: x = 0; y += rz + 4; rz = 0
            if y + h + 4 > bok or w + 4 > bok: ok = False; break
            m[k] = x + 2, y + 2, w, h; x += w + 4; rz = max(rz, h)
        if ok: return d, m
        d *= 0.98


PL = Plotno(4096)


def zrob(nazwa):
    c = DRZEWA[nazwa]; g = Gltf(c['k']); t0 = time.time(); cz = list(g.czesci(c['nr'])); L = next(x for x in cz if x[0]['name'].endswith(LISCIE)); reszta = [x for x in cz if x is not L]
    m, P, N, U, I = L; lisc = g.obraz(m); al = os.path.join(g.d, 'textures', m['name'] + '_ALFA.png')
    kol = np.asarray(Image.open(lisc).convert('RGB')); alfa = szary(al) if os.path.exists(al) else None
    if alfa is not None: kol = (dopelnij(kol.astype('f4') / 255, (alfa > 0.5).astype('f4')[..., None]) * 255).astype('u1')
    hi = max(x[1][:, 1].max() for x in cz); sk = np.array([c['wys'] / hi * c['szer'], c['wys'] / hi, c['wys'] / hi * c['szer']], 'f4')
    ao = cien((P * sk)[::3]); srodek = np.array([0, np.percentile(P[:, 1] * sk[1], 25), 0])
    for x in range(len(cz)):
        mm, p, n, u, i = cz[x]; n = n / sk; cz[x] = (mm, p * sk, n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9), u, i)
    m, P, N, U, I = next(x for x in cz if x[0]['name'].endswith(LISCIE)); reszta = [x for x in cz if not x[0]['name'].endswith(LISCIE)]
    n_sk, sk_t = skladowe(P, I); ile = np.bincount(sk_t, minlength=n_sk); T = P[I].mean(1); C = np.stack([np.bincount(sk_t, T[:, a], n_sk) for a in range(3)], 1) / ile[:, None]
    PR['puch'].value = 0.5; PR['srodek'].value = tuple(srodek); PR['T'].value = 0; tk = tekstura(kol, alfa); prog = -1.0 if alfa is None else 0.4
    vbo = ctx.buffer(np.concatenate([P, N, U, ao(P)[:, None]], 1).astype('f4').tobytes()); fmt = (vbo, '3f 3f 2f 1f', 'p', 'n', 'u', 'a')
    # leaf brightness: measure one picture of the tree, then scale to the wanted mean colour
    PR['wzm'].value = (1, 1, 1); PR['prog'].value = prog; tk.use(0); cale = ctx.vertex_array(PR, [fmt], ctx.buffer(I.astype('u4').tobytes()))
    PL.start(1024, 1024); PR['M'].write(rzut(np.array([1., 0, 0]), np.array([0, 1., 0]), np.array([0, 0, 1.]), np.array([0, c['wys'] / 2, 0]), 11, 11)); cale.render(); k, _ = PL.wez(1); sred = k[k[..., 3] > 0.5][:, :3].mean(0) * 255
    wzm = np.array(c['kolor']) / sred; PR['wzm'].value = tuple(wzm); opis = dict(wys=c['wys'], poziomy=[], pnie=[]); print(nazwa, 'gałązek', n_sk, 'kolor', sred.round(), 'razy', wzm.round(2), round(time.time() - t0, 1), flush=True)
    rng = np.random.default_rng(7); wagi = ile / ile.sum()
    if os.environ.get('TYLKO_PNIE'): opis['poziomy'] = json.load(open(f'{WY}/{nazwa}.json'))['poziomy']
    for lod, K in enumerate(() if os.environ.get('TYLKO_PNIE') else c['kl']):
        bok = c.get('bok', 4096) >> lod; ss = 3; pr = C[rng.choice(n_sk, min(n_sk, 60000), p=wagi)]; Q, _ = kmeans2(pr, K, iter=12, minit='++', seed=3); et = cKDTree(Q).query(C)[1]; te = et[sk_t]; kt = np.argsort(te, kind='stable'); gr = np.searchsorted(te[kt], np.arange(K + 1)); J = I[kt]
        vao = ctx.vertex_array(PR, [fmt], ctx.buffer(J.astype('u4').tobytes())); karty = []
        for q in range(K):
            if gr[q + 1] - gr[q] < 30: continue
            v = P[J[gr[q]:gr[q + 1]].ravel()[::max(1, (gr[q + 1] - gr[q]) // 4000)]]; s = v.mean(0); w, e = np.linalg.eigh(np.cov((v - s).T)); e = e.T[::-1]
            for ex, ey, ez, typ in ((e[0], e[1], e[2], 0), (e[0], e[2], e[1], 1)):
                a, b = (v - s) @ ex, (v - s) @ ey; a0, a1, b0, b1 = np.percentile(a, 0.3), np.percentile(a, 99.7), np.percentile(b, 0.3), np.percentile(b, 99.7); z = (v - s) @ ez
                karty.append(dict(q=q, ex=ex, ey=ey, ez=np.cross(ex, ey), s=s + ex * (a0 + a1) / 2 + ey * (b0 + b1) / 2, w=max(a1 - a0, .05) / 2, h=max(b1 - b0, .05) / 2, typ=typ, v=v))
        d, miejsca = ukladaj(np.array([[x['w'] * 2, x['h'] * 2] for x in karty]), bok); K1 = np.zeros((bok, bok, 4), 'f4'); K2 = np.zeros((bok, bok, 4), 'f4'); V = []; F = []; tk.use(0); PR['prog'].value = prog
        for x, (px, py, w, h) in zip(karty, miejsca):
            PL.start(w * ss, h * ss); PR['M'].write(rzut(x['ex'], x['ey'], x['ez'], x['s'], x['w'], x['h'])); vao.render(first=int(gr[x['q']]) * 3, vertices=int(gr[x['q'] + 1] - gr[x['q']]) * 3)
            k, n = PL.wez(ss); k[..., 3] = pokrycie(k[..., 3]); K1[py:py + h, px:px + w] = k; K2[py:py + h, px:px + w] = n * (k[..., 3:] > 0)
            # card: a 3x3 grid bent to the mean height of the twigs (the crossed one stays flat)
            r = 3 if x['typ'] == 0 and lod < 2 else 2; l = np.linspace(-1, 1, r); wz = (x['v'] - x['s']); a, b, z = wz @ x['ex'] / x['w'], wz @ x['ey'] / x['h'], wz @ x['ez']; o = len(V)
            for jy in range(r):
                for jx in range(r):
                    wg = np.exp(-((a - l[jx]) ** 2 + (b - l[jy]) ** 2) * 3); hz = (z * wg).sum() / (wg.sum() + 1e-3 * len(z)) if r == 3 else 0
                    p = x['s'] + x['ex'] * x['w'] * l[jx] + x['ey'] * x['h'] * l[jy] + x['ez'] * hz; V.append([*p, (px + (l[jx] + 1) / 2 * w) / bok, (py + (1 - l[jy]) / 2 * h) / bok])
            for jy in range(r - 1):
                for jx in range(r - 1): f = o + jy * r + jx; F += [[f, f + 1, f + r + 1], [f, f + r + 1, f + r]]
        ma = (K1[..., 3:] > 0).astype('f4'); K1[..., :3] = dopelnij(K1[..., :3], ma); K2 = dopelnij(K2, ma)
        zapisz(f'{WY}/{nazwa}_l{lod}_k.webp', K1, 86); K2 = K2.reshape(bok // 2, 2, bok // 2, 2, 4).mean((1, 3)); zapisz(f'{WY}/{nazwa}_l{lod}_n.webp', K2)
        V = np.array(V, '<f4'); F = np.array(F, '<i4'); V.tofile(f'{WY}/{nazwa}_l{lod}_v.f32'); F.tofile(f'{WY}/{nazwa}_l{lod}_i.f32'); opis['poziomy'].append(dict(wierz=len(V), troj=len(F)))
        print('  poziom', lod, 'kart', len(karty), 'trójkątów', len(F), 'px/m', round(d), round(time.time() - t0, 1), flush=True)
    # trunk and branches: simplified real geometry with the original bark
    gal = []
    for mm, p, n, u, i in reszta:
        rodz = 'pien' if 'trunk' in mm['name'] or mm['name'] == c['k'] else 'galaz'
        if 'dead' in mm['name']: rodz = 'suche'
        A = np.minimum(1, ao(p) * 1.15); obr = Image.open(g.obraz(mm)).convert('RGB'); obr.save(f'{WY}/{nazwa}_{rodz}_k.webp', quality=88); Image.open(g.obraz(mm, 'normalTexture')).convert('RGB').save(f'{WY}/{nazwa}_{rodz}_n.webp', quality=90)
        gal.append((tekstura(np.asarray(obr)), ctx.vertex_array(PR, [(ctx.buffer(np.concatenate([p, n, u, A[:, None]], 1).astype('f4').tobytes()), '3f 3f 2f 1f', 'p', 'n', 'u', 'a')], ctx.buffer(i.astype('u4').tobytes())))); sr = n_g = None
        for lod in range(3):
            il = {'pien': (3500, 420, 90), 'galaz': (6000, 900, 0), 'suche': (1500, 0, 0)}[rodz][lod]
            if il == 0: continue
            j = i
            if rodz != 'pien':
                if sr is None: n_g, sr = skladowe(p, i); R = np.linalg.norm(p[i].max(1) - p[i].min(1), axis=1); poc = np.array([np.linalg.norm(np.ptp(p[i[sr == q]].reshape(-1, 3), axis=0)) for q in range(n_g)]) if n_g < 2000 else np.bincount(sr)
                zost = np.argsort(-poc)[:il // 8]; j = i[np.isin(sr, zost)]
            a = uprosc(p.astype('f4'), n.astype('f4'), u.astype('f4'), j, il, (0.01, 0.05, 0.1)[lod]); vv = np.concatenate([a[0], a[1], a[2], np.minimum(1, ao(a[0]) * 1.15)[:, None]], 1).astype('<f4'); nm = f'{nazwa}_{rodz}_l{lod}'; vv.tofile(f'{WY}/{nm}_v.f32'); a[3].astype('<i4').tofile(f'{WY}/{nm}_i.f32'); opis['pnie'].append(dict(plik=nm, rodz=rodz, lod=lod, troj=len(a[3])))
    # the whole tree from 8 sides and 2 heights
    B = 256; X = np.zeros((B * 4, B * 8, 4), 'f4'); Y = np.zeros_like(X); wsz = np.concatenate([x[1][::7] for x in cz]); r = float(np.percentile(np.linalg.norm(wsz[:, [0, 2]], axis=1), 99.9)); hh = c['wys'] / 2 * 1.02
    for e, el in enumerate((8, 42)):
        for s in range(8):
            f = s * np.pi / 4; E = np.radians(el); ez = np.array([np.sin(f) * np.cos(E), np.sin(E), np.cos(f) * np.cos(E)]); ex = np.array([np.cos(f), 0, -np.sin(f)]); ey = np.cross(ez, ex); h = hh * np.cos(E) + r * np.sin(E); PL.start(B * 3, B * 6); PR['M'].write(rzut(ex, ey, ez, np.array([0, c['wys'] / 2, 0]), r, h))
            PR['prog'].value = prog; PR['puch'].value = 0.5; PR['wzm'].value = tuple(wzm); tk.use(0); cale.render(); PR['prog'].value = -1.0; PR['puch'].value = 0; PR['wzm'].value = (1, 1, 1)
            for t, v in gal: t.use(0); v.render()
            k, n = PL.wez(3); k[..., 3] = pokrycie(k[..., 3]); X[e * B * 2:(e + 1) * B * 2, s * B:(s + 1) * B] = k; Y[e * B * 2:(e + 1) * B * 2, s * B:(s + 1) * B] = n * (k[..., 3:] > 0)
    ma = (X[..., 3:] > 0).astype('f4'); X[..., :3] = dopelnij(X[..., :3], ma); Y = dopelnij(Y, ma); zapisz(f'{WY}/{nazwa}_dal_k.webp', X, 90); zapisz(f'{WY}/{nazwa}_dal_n.webp', Y); opis['dal'] = dict(r=r, elew=[8, 42], h=[float(hh * np.cos(np.radians(q)) + r * np.sin(np.radians(q))) for q in (8, 42)])
    json.dump(opis, open(f'{WY}/{nazwa}.json', 'w')); print('  gotowe', opis['pnie'], round(time.time() - t0, 1), flush=True)


os.makedirs(WY, exist_ok=True)
for n in sys.argv[3:] or DRZEWA:
    if n in DRZEWA: zrob(n)
