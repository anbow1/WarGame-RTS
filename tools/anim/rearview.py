import sys, os; sys.path.insert(0, '.')
from render import *
out = sys.argv[1]
for n in sys.argv[2:]:
    g = load(n); mi = hull_index(g, n); pos, tri, vp, rng = mesh_data(g, mi); k = read_kind(g, mi)
    z = pos[:, 2].max()
    # keep only triangles in the rear 1.5 m so the view is not dominated by the front
    keep = (pos[tri, 2].max(1) > z - 1.2)
    t2 = tri[keep]
    a = view(pos, t2, k, (0, 0.05, 1), (700, 450), n + ' rear'); b = view(pos, t2, k, (0.7, 0.4, 1), (700, 450), 'rear 3/4')
    s = Image.new('RGB', (1400, 450)); s.paste(a, (0, 0)); s.paste(b, (700, 0)); s.save(os.path.join(out, n + '_rear.png'))
