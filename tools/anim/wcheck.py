import sys; sys.path.insert(0, '.')
from animlib import *
names = sys.argv[1:]
for n in names:
    g = load(n); mi = hull_index(g, n)
    pos, tri, vp, rng = mesh_data(g, mi); lab = islands(pos, tri)
    ws = detect_wheels(pos, tri, lab, n in TRACKED)
    tl = detect_tracks(pos, tri, lab)
    print('###', n, len(ws), 'wheels; track islands', tl)
    for w in sorted(ws, key=lambda w: (w['cx'] > 0, w['hub'][1])):
        print(f"  side={'R' if w['cx']>0 else 'L'} hub=({w['hub'][0]:.2f},{w['hub'][1]:.2f}) r={w['r']:.3f} n_isl={len(w['labels'])} x=({w['x'][0]:.2f},{w['x'][1]:.2f})")
