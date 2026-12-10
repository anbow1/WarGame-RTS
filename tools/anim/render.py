"""Debug renderer (painter's algorithm, PIL): colours triangles by the _ANIM kind of their first vertex.
wheel=red, ramp=blue, left/right track=green, static=grey.   python -I render.py <out_dir> <model> [<model> ...]
Reads the hull mesh straight from public/models/rts/<model>.glb, so it shows what is really stored in the file."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from animlib import *
from PIL import Image, ImageDraw

COL = {0: (150, 155, 150), 1: (230, 40, 40), 2: (50, 90, 255), 3: (40, 200, 70), 4: (40, 200, 70)}
W, H = 640, 400


def read_kind(g, mi):
    ks = []
    for p in g.j['meshes'][mi]['primitives']:
        a = p['attributes'].get('_ANIM')
        n = g.j['accessors'][p['attributes']['POSITION']]['count']
        ks.append(G.read_accessor(g, a)[:, 0] if a is not None else np.zeros(n))
    return np.concatenate(ks)


def view(pos, tri, kind, eye_dir, out_size=(W, H), title=''):
    """Orthographic z-buffer render, flat shaded; colour = kind of the triangle's vertices."""
    d = np.array(eye_dir, float); d /= np.linalg.norm(d)         # direction from object to camera
    up = np.array([0, 1.0, 0]); r = np.cross(up, d); r /= np.linalg.norm(r); u = np.cross(d, r)
    sx, sy, sz = pos @ r, pos @ u, pos @ d
    sx = sx - (sx.max() + sx.min()) / 2; sy = sy - (sy.max() + sy.min()) / 2
    scale = min(out_size[0] / (sx.max() - sx.min()), out_size[1] / (sy.max() - sy.min())) * 0.92
    X = out_size[0] / 2 + sx * scale; Y = out_size[1] / 2 - sy * scale
    a, b, cc = pos[tri[:, 0]], pos[tri[:, 1]], pos[tri[:, 2]]
    n = np.cross(b - a, cc - a); n /= (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)
    light = np.array([0.4, 0.8, 0.5]); light /= np.linalg.norm(light)
    sh = 0.45 + 0.55 * np.abs(n @ light)
    kt = np.maximum.reduce([kind[tri[:, 0]], kind[tri[:, 1]], kind[tri[:, 2]]]).astype(int)
    w, h = out_size
    zb = np.full((h, w), -1e9); fb = np.zeros((h, w, 3), np.uint8); fb[:] = (225, 232, 238)
    for i in range(len(tri)):
        t = tri[i]
        x0, x1, x2 = X[t]; y0, y1, y2 = Y[t]
        xmin = max(int(np.floor(min(x0, x1, x2))), 0); xmax = min(int(np.ceil(max(x0, x1, x2))), w - 1)
        ymin = max(int(np.floor(min(y0, y1, y2))), 0); ymax = min(int(np.ceil(max(y0, y1, y2))), h - 1)
        if xmin > xmax or ymin > ymax: continue
        den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(den) < 1e-9: continue
        gx, gy = np.meshgrid(np.arange(xmin, xmax + 1) + 0.5, np.arange(ymin, ymax + 1) + 0.5)
        l0 = ((y1 - y2) * (gx - x2) + (x2 - x1) * (gy - y2)) / den
        l1 = ((y2 - y0) * (gx - x2) + (x0 - x2) * (gy - y2)) / den
        l2 = 1 - l0 - l1
        m = (l0 >= -1e-6) & (l1 >= -1e-6) & (l2 >= -1e-6)
        if not m.any(): continue
        z = l0 * sz[t[0]] + l1 * sz[t[1]] + l2 * sz[t[2]]
        sub = zb[ymin:ymax + 1, xmin:xmax + 1]
        m &= z > sub
        sub[m] = z[m]
        fb[ymin:ymax + 1, xmin:xmax + 1][m] = [int(v * sh[i]) for v in COL[kt[i]]]
    img = Image.fromarray(fb); ImageDraw.Draw(img).text((6, 4), title, fill=(0, 0, 0))
    return img


def render_model(name, outdir):
    g = load(name); mi = hull_index(g, name)
    pos, tri, vp, rng = mesh_data(g, mi); kind = read_kind(g, mi)
    a = view(pos, tri, kind, (1, 0.05, 0), title=f'{name} side (+X, nose = right)')
    b = view(pos, tri, kind, (0.9, 0.55, 0.9), title='3/4 rear (+X +Z)')
    c = view(pos, tri, kind, (-0.9, 0.55, 0.9), title='3/4 rear (-X +Z)')
    s = Image.new('RGB', (W * 3, H)); s.paste(a, (0, 0)); s.paste(b, (W, 0)); s.paste(c, (2 * W, 0))
    s.save(os.path.join(outdir, name + '.png'))


if __name__ == '__main__':
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    from multiprocessing import Pool
    names = sys.argv[2:]
    with Pool(8) as p:
        p.starmap(render_model, [(n, out) for n in names])
    print('rendered', len(names))
