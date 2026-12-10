import sys; sys.path.insert(0, '.')
from animlib import *
name = sys.argv[1]; mn = int(sys.argv[2]) if len(sys.argv) > 2 else 20
g = load(name)
for mi, m in enumerate(g.j['meshes']):
    pos, tri, vp, rng = mesh_data(g, mi)
    lab = islands(pos, tri)
    st = island_stats(pos, tri, lab)
    print(f'== {name} mesh{mi} verts={len(pos)} islands={len(st)} bbox {pos.min(0).round(2)} {pos.max(0).round(2)}')
    for s in sorted(st, key=lambda s: -s['nt']):
        if s['nt'] < mn: continue
        d = s['hi'] - s['lo']; c = (s['hi'] + s['lo']) / 2
        print(f"  nt={s['nt']:5d} c=({c[0]:6.2f},{c[1]:5.2f},{c[2]:6.2f}) d=({d[0]:5.2f},{d[1]:5.2f},{d[2]:5.2f})")
