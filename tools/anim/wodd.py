import sys; sys.path.insert(0, '.')
from animlib import *
for n in sys.argv[1:]:
    g = load(n); mi = hull_index(g, n)
    pos, tri, vp, rng = mesh_data(g, mi); lab = islands(pos, tri)
    st = {s['id']: s for s in island_stats(pos, tri, lab)}
    for w in detect_wheels(pos, tri, lab, n in TRACKED):
        for l in w['labels']:
            s = st[l]; c = (s['lo'] + s['hi']) / 2; d = s['hi'] - s['lo']
            if abs(c[0]) < 0.8 or c[1] > 1.1 or abs(c[1]-w['hub'][0])>0.1 or abs(c[2]-w['hub'][1])>0.1:
                print(n, 'odd', l, 'nt', s['nt'], 'c', c.round(2), 'd', d.round(2), 'hub', np.round(w['hub'],2), 'r', round(w['r'],2))
