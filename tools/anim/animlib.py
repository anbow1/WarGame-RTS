"""Shared helpers: load a vehicle GLB (uncompressed), compute welded triangle islands per mesh."""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'paint'))
import numpy as np
import glbtool as G
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

RTS = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'models', 'rts')


def load(name):
    return G.Glb.load(os.path.join(RTS, name + '.glb'))


def mesh_data(g, mi):
    """Returns pos (N,3), tri (M,3) global indices, vert_prim (N,), prim_ranges for mesh mi."""
    pos, tris, vp, off, rng = [], [], [], 0, []
    for pi, p in enumerate(g.j['meshes'][mi]['primitives']):
        P = G.read_accessor(g, p['attributes']['POSITION']).astype(np.float64)
        idx = G.read_accessor(g, p['indices'])[:, 0].astype(np.int64) if 'indices' in p else np.arange(len(P))
        pos.append(P); tris.append(idx.reshape(-1, 3) + off); vp.append(np.full(len(P), pi))
        rng.append((off, off + len(P))); off += len(P)
    return np.concatenate(pos), np.concatenate(tris), np.concatenate(vp), rng


def islands(pos, tri, q=1e-3):
    """Island label per vertex, welding vertices by quantised position (UV/normal seams)."""
    key = np.round(pos / q).astype(np.int64)
    _, inv = np.unique(key, axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    n = inv.max() + 1
    a = inv[tri[:, 0]]; b = inv[tri[:, 1]]; c = inv[tri[:, 2]]
    r = np.concatenate([a, b, c]); cc = np.concatenate([b, c, a])
    m = coo_matrix((np.ones(len(r)), (r, cc)), shape=(n, n))
    k, lab = connected_components(m, directed=False)
    return lab[inv]


def island_stats(pos, tri, lab):
    out = []
    tl = lab[tri[:, 0]]
    for l in np.unique(lab):
        vm = lab == l
        P = pos[vm]
        out.append(dict(id=int(l), nv=int(vm.sum()), nt=int((tl == l).sum()), lo=P.min(0), hi=P.max(0)))
    return out


# ---------------------------------------------------------------------------------------------
HULL_MESH = {'cargo_truck': 'body'}
TRACKED = {'mbt_west', 'mbt_east', 'mbt_k2', 'mbt_t72', 'ifv_west', 'ifv_east', 'ifv_bmp3', 'ifv_borsuk', 'art_krab', 'art_msta', 'art_paladin', 'art_chosta'}


def hull_index(g, name):
    want = HULL_MESH.get(name, 'hull')
    for nd in g.j['nodes']:
        if nd.get('name') == want:
            return nd['mesh']
    raise KeyError(name)


def detect_wheels(pos, tri, lab, tracked, min_nt=20):
    """Returns list of dict(hub=(cy,cz), r, labels=set, x=(lo,hi)). Axis = local X."""
    st = {s['id']: s for s in island_stats(pos, tri, lab)}
    def info(s):
        d = s['hi'] - s['lo']; c = (s['hi'] + s['lo']) / 2
        return d, c
    cands = []
    for l, s in st.items():
        d, c = info(s)
        D = max(d[1], d[2])
        if s['nt'] < min_nt or D < 0.4 or D > 1.6: continue
        if abs(d[1] - d[2]) > 0.15 * D or d[0] > D: continue
        if abs(c[0]) < 0.4: continue
        if c[1] - D / 2 > 0.7 or c[1] > (1.3 if tracked else 1.0): continue
        cands.append((D, s['nt'], l))
    cands.sort(reverse=True)
    wheels = []
    for D, nt, l in cands:
        d, c = info(st[l])
        for w in wheels:
            if (np.sign(c[0]) == np.sign(w['cx']) and abs(c[1] - w['hub'][0]) < 0.15 * w['r'] and abs(c[2] - w['hub'][1]) < 0.15 * w['r']
                    and D <= 2 * w['r'] * 1.05):
                w['labels'].add(l); break
        else:
            wheels.append(dict(hub=(float(c[1]), float(c[2])), r=float(np.mean([d[1], d[2]]) / 2), labels={l}, cx=float(c[0]),
                               x=(float(st[l]['lo'][0]), float(st[l]['hi'][0]))))
    # satellites: any island coaxial with a wheel (hubcaps, bolts)
    for l, s in st.items():
        d, c = info(s)
        for w in wheels:
            if l in w['labels']: continue
            D = max(d[1], d[2])
            if (np.sign(c[0]) == np.sign(w['cx']) and abs(c[1] - w['hub'][0]) < 0.12 * w['r'] and abs(c[2] - w['hub'][1]) < 0.12 * w['r']
                    and D <= 2 * w['r'] * 1.05 and s['lo'][0] > w['x'][0] - 0.35 and s['hi'][0] < w['x'][1] + 0.35 and d[0] < D):
                w['labels'].add(l); break
    return wheels


def detect_tracks(pos, tri, lab):
    """Large long thin islands on each side. Returns (left_labels, right_labels)."""
    L = pos[:, 2].max() - pos[:, 2].min()
    out = ([], [])
    for s in island_stats(pos, tri, lab):
        d = s['hi'] - s['lo']; c = (s['hi'] + s['lo']) / 2
        if d[2] > 0.5 * L and d[0] < 0.8 and abs(c[0]) > 0.6 and s['lo'][1] < 0.2 and s['nt'] >= 50:
            out[0 if c[0] < 0 else 1].append(s['id'])
    return out
