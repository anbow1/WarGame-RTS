import sys; sys.path.insert(0, '.')
from animlib import *
name = sys.argv[1]
g = load(name)
print('###', name, g.j['nodes'])
for mi, m in enumerate(g.j['meshes']):
    pos, tri, vp, rng = mesh_data(g, mi)
    lab = islands(pos, tri)
    st = island_stats(pos, tri, lab)
    print(f'== mesh{mi} verts={len(pos)} isl={len(st)} bbox {pos.min(0).round(2)} {pos.max(0).round(2)}')
    for s in sorted(st, key=lambda s: (round((s['hi']+s['lo'])[0]/2,1), (s['hi']+s['lo'])[2])):
        d = s['hi'] - s['lo']; c = (s['hi'] + s['lo']) / 2
        D = max(d[1], d[2])
        if s['nt'] < 20 or D < 0.25 or D > 1.8: continue
        if abs(d[1]-d[2]) / D > 0.15 or d[0] > 1.0 * D: continue
        print(f"  nt={s['nt']:5d} x[{s['lo'][0]:6.2f},{s['hi'][0]:6.2f}] c_yz=({c[1]:5.2f},{c[2]:6.2f}) dy={d[1]:4.2f} dz={d[2]:4.2f} ymin={s['lo'][1]:5.2f}")
