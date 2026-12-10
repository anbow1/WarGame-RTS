"""Adds the custom per-vertex attribute _ANIM (VEC4 FLOAT) to the hull mesh of each vehicle GLB and writes
the "anim" block into the sidecar json.  Textures, materials and "albedo" are left untouched.

  python -I tools/anim/tag.py [--dry] <model> [<model> ...]      (from the repo root)

_ANIM per vertex (VEC4 UNSIGNED_BYTE): x = kind, y = group index (kinds 1,2; values in sidecar anim.groups = [hubY, hubZ, radius] or [hingeY, hingeZ, maxAngle])
OLD float layout, for reference: x = kind (0 static, 1 wheel, 2 ramp/door, 3 left track, 4 right track)
  kind 1: y,z = hub centre (mesh space, axis = local X), w = radius (m)
  kind 2: y,z = hinge line point (axis local X), w = max open angle (rad, + = swings down/back)
  kind 3/4: y=z=w=0
Re-running is idempotent: an existing _ANIM is replaced.
"""
import sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
from animlib import *
from config import CFG

ATTR = '_ANIM'


def compute(name):
    g = load(name); mi = hull_index(g, name)
    pos, tri, vp, rng = mesh_data(g, mi)
    lab = islands(pos, tri)
    cfg = CFG.get(name, {})
    A = np.zeros((len(pos), 4), np.float32)
    ws = detect_wheels(pos, tri, lab, name in TRACKED)
    ws = [w for w in ws if not any(abs(w['hub'][0] - e[0]) < 0.05 and abs(w['hub'][1] - e[1]) < 0.05 and (e[2] is None or np.sign(e[2]) == np.sign(w['cx'])) for e in cfg.get('drop_wheels', []))]
    for w in ws:
        m = np.isin(lab, list(w['labels']))
        A[m] = (1, w['hub'][0], w['hub'][1], w['r'])
    ramp = False
    if 'ramp' in cfg:
        m, hinge, ang = cfg['ramp'](pos, tri, lab)
        m &= A[:, 0] == 0
        A[m] = (2, hinge[0], hinge[1], ang)
        ramp = bool(m.any())
        print('  ramp', name, 'verts', int(m.sum()), 'hinge(y,z)', np.round(hinge, 3), 'angle', round(ang, 3))
    tracks = False
    if cfg.get('tracks'):
        L, R = detect_tracks(pos, tri, lab) if cfg['tracks'] is True else cfg['tracks'](pos, tri, lab)
        ytop = max([w['hub'][0] + w['r'] for w in ws] or [9]) + 0.1     # belt = lower part only, rails above stay static
        for ids, k in ((L, 3), (R, 4)):
            m = np.isin(lab, ids) & (A[:, 0] == 0) & (pos[:, 1] <= ytop)
            A[m] = (k, 0, 0, 0); tracks = tracks or bool(m.any())
    return g, mi, pos, A, rng, ws, ramp, tracks


def write(name, dry=False):
    g, mi, pos, A, rng, ws, ramp, tracks = compute(name)
    path = os.path.join(RTS, name + '.glb')
    before = os.path.getsize(path)
    # compact encoding: VEC4 UNSIGNED_BYTE (kind, group, 0, 0); group values go to the sidecar
    groups, B = [], np.zeros((len(A), 4), np.uint8)
    B[:, 0] = A[:, 0].astype(np.uint8)
    for k in (1, 2):
        rows = np.round(A[A[:, 0] == k][:, 1:], 4)
        for r in dict.fromkeys(map(tuple, rows)):
            m = (A[:, 0] == k) & np.all(np.round(A[:, 1:], 4) == r, axis=1)
            B[m, 1] = len(groups); groups.append([round(float(v), 4) for v in r])
    assert len(groups) <= 64
    if not dry:
        for pi, p in enumerate(g.j['meshes'][mi]['primitives']):
            lo, hi = rng[pi]
            data = np.ascontiguousarray(B[lo:hi], np.uint8).tobytes()
            if ATTR in p['attributes']:           # re-run: overwrite in place
                g.blobs[g.j['accessors'][p['attributes'][ATTR]]['bufferView']] = data
            else:
                bv = G.add_buffer_view(g, data, 34962)
                g.j['accessors'].append({'bufferView': bv, 'componentType': 5121, 'count': hi - lo, 'type': 'VEC4'})
                p['attributes'][ATTR] = len(g.j['accessors']) - 1
        g.save(path)
        sc = os.path.join(RTS, name + '.json')
        side = json.load(open(sc)) if os.path.exists(sc) else {}
        side['anim'] = {'wheels': len(ws), 'ramp': ramp, 'tracks': tracks, 'axis': 'x', 'groups': groups}
        json.dump(side, open(sc, 'w'), indent=1)
    rs = sorted({round(w['r'], 3) for w in ws})
    return dict(name=name, wheels=len(ws), radii=rs, ramp=ramp, tracks=tracks, before=before, after=os.path.getsize(path) if not dry else before)


if __name__ == '__main__':
    args = sys.argv[1:]; dry = '--dry' in args; args = [a for a in args if a != '--dry']
    for n in args:
        print(json.dumps(write(n, dry), default=float))
