import sys; sys.path.insert(0, '.')
from animlib import *
name = sys.argv[1]; zmin = float(sys.argv[2]); mnt = int(sys.argv[3]) if len(sys.argv)>3 else 10
g = load(name); mi = hull_index(g, name)
pos, tri, vp, rng = mesh_data(g, mi); lab = islands(pos, tri)
print(name, 'bbox', pos.min(0).round(2), pos.max(0).round(2))
for s in sorted(island_stats(pos, tri, lab), key=lambda s: -s['hi'][2]):
    if s['hi'][2] < zmin or s['nt'] < mnt: continue
    print(f"  id={s['id']:5d} nt={s['nt']:5d} x[{s['lo'][0]:6.2f},{s['hi'][0]:6.2f}] y[{s['lo'][1]:5.2f},{s['hi'][1]:5.2f}] z[{s['lo'][2]:6.2f},{s['hi'][2]:6.2f}]")
