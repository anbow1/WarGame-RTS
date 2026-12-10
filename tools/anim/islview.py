"""Debug: colour islands near the rear (zmax > zmin) distinctly and label them with ids.  islview.py model zmin out.png [minnt]"""
import sys, colorsys
sys.path.insert(0, '.')
from animlib import *
from PIL import Image, ImageDraw
name, zmin, out = sys.argv[1], float(sys.argv[2]), sys.argv[3]
mnt = int(sys.argv[4]) if len(sys.argv) > 4 else 30
g = load(name); mi = hull_index(g, name)
pos, tri, vp, rng = mesh_data(g, mi); lab = islands(pos, tri)
st = {s['id']: s for s in island_stats(pos, tri, lab)}
sel = [i for i, s in st.items() if s['hi'][2] > zmin and s['nt'] >= mnt and s['lo'][2] > zmin - 1.2]
colors = {i: tuple(int(255 * v) for v in colorsys.hsv_to_rgb((k * 0.381) % 1, 0.85, 0.95)) for k, i in enumerate(sel)}
# clip geometry to rear part for readability
keep = pos[:, 2] > zmin - 1.5
W, H = 900, 600
def render(d, ox):
    d = np.array(d, float); d /= np.linalg.norm(d)
    up = np.array([0, 1.0, 0]); r = np.cross(up, d); r /= np.linalg.norm(r); u = np.cross(d, r)
    sx, sy, sz = pos @ r, pos @ u, pos @ d
    m = keep & (pos[:, 2] > zmin - 0.8)
    sx0 = sx[m]; sy0 = sy[m]
    cx = (sx0.max() + sx0.min()) / 2; cy = (sy0.max() + sy0.min()) / 2
    scale = min(W / (sx0.max() - sx0.min()), H / (sy0.max() - sy0.min())) * 0.9
    img = Image.new('RGB', (W, H), (225, 232, 238)); dr = ImageDraw.Draw(img)
    tl = lab[tri[:, 0]]
    depth = (sz[tri[:, 0]] + sz[tri[:, 1]] + sz[tri[:, 2]]) / 3
    a, b, c = pos[tri[:, 0]], pos[tri[:, 1]], pos[tri[:, 2]]
    n = np.cross(b - a, c - a); n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    sh = 0.5 + 0.5 * np.abs(n @ np.array([0.4, 0.8, 0.5]) / 1.0)
    for i in np.argsort(depth):
        if pos[tri[i, 0], 2] < zmin - 1.5: continue
        col = colors.get(tl[i], (170, 170, 170))
        col = tuple(int(v * sh[i]) for v in col)
        dr.polygon([(W / 2 + (sx[t] - cx) * scale, H / 2 - (sy[t] - cy) * scale) for t in tri[i]], fill=col)
    for i in sel:
        P = pos[lab == i]; cc = P.mean(0)
        dr.text((W / 2 + (cc @ r - cx) * scale, H / 2 - (cc @ u - cy) * scale), str(i), fill=(0, 0, 0))
    return img
im = Image.new('RGB', (W * 2, H)); im.paste(render((0.5, 0.45, 1), 0), (0, 0)); im.paste(render((-0.5, 0.45, 1), 0), (W, 0)); im.save(out)
