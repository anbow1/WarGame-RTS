"""Repaints vehicle GLBs so all three sides share one paint scheme and brightness family.

    python -I tools/paint/repaint.py <step> [<step> ...]     (steps: see STEPS; `all` runs every one)

Sources are the committed files (`git show HEAD:...`); a file that is not committed yet (mortar_stryker.glb)
is repainted in place, which is safe because its camo replaces the body material outright.
Textures that were KTX2 become JPEG (no KTX2 encoder here); GLTFLoader reads both. Overall brightness is NOT
set here: tools/paint/calibrate.py writes the measured per-file `albedo` into the sidecar afterwards.
Run from the repo root with PIL + numpy installed.
"""
import io
import os
import subprocess
import sys

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import glbtool as G  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
MODELS = os.path.join(ROOT, 'public', 'models', 'rts')


def srgb_to_lin(a):
    a = a / 255.0
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def lin_to_srgb(a):
    a = np.clip(a, 0, 1)
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * np.power(a, 1 / 2.4) - 0.055) * 255.0


def open_glb(name):
    path = os.path.join(MODELS, name)
    try:
        data = subprocess.run(['git', 'show', f'HEAD:public/models/rts/{name}'], cwd=ROOT, check=True, capture_output=True).stdout
        tmp = path + '.src'
        open(tmp, 'wb').write(data)
        try:
            return G.Glb.load(tmp)
        finally:
            os.remove(tmp)
    except subprocess.CalledProcessError:
        return G.Glb.load(path)


# KTX2 images cannot be read here: `node tools/paint/dump.mjs <glb> <dir>` decodes them (needs `npx vite --port 5199`)
# and PAINT_TEX points at that folder (files <glb name>_<n>_map.png)
PAINT_TEX = os.environ.get('PAINT_TEX', os.path.join(ROOT, 'tools', 'paint', 'tex'))


def img_of(g, i, ktx2_png=None):
    data = g.image_bytes(i)
    if b'KTX ' in data[:8]:
        return Image.open(os.path.join(PAINT_TEX, ktx2_png)).convert('RGB')
    return Image.open(io.BytesIO(data)).convert('RGB')


def jpeg(im, q=88):
    b = io.BytesIO()
    im.save(b, 'JPEG', quality=q, optimize=True)
    return b.getvalue()


def put(g, i, im, q=88):
    g.set_image(i, jpeg(im, q), 'image/jpeg')


def to_lin(im):
    return srgb_to_lin(np.asarray(im, np.float64))


def from_lin(a):
    return Image.fromarray(np.rint(lin_to_srgb(a)).astype(np.uint8), 'RGB')


def scale_lin(im, f):
    return from_lin(to_lin(im) * np.asarray(f, np.float64))


def nonblack_mean(im):
    a = to_lin(im).reshape(-1, 3)
    m = (a @ [0.2126, 0.7152, 0.0722]) > 0.003
    return a[m].mean(0)


def save(g, name):
    g.save(os.path.join(MODELS, name))
    print('wrote', name, os.path.getsize(os.path.join(MODELS, name)))


# ---- steps -------------------------------------------------------------------------------------

# non-black per-channel linear mean of the Abrams (mbt_west) body map, decoded from its KTX2: the NATO reference
ABRAMS_BODY = np.array([0.0329, 0.0366, 0.0281])


def bradley():
    """M2A4 Bradley: its atlases are far darker than the Abrams one. Match their per-channel mean to the Abrams body map."""
    g = open_glb('ifv_west.glb')
    for i in (0, 2):  # hull atlases; image 1 (alpha-masked small map) stays KTX2
        im = img_of(g, i, f'ifv_west_{i}_map.png')
        put(g, i, scale_lin(im, ABRAMS_BODY / nonblack_mean(im)), 90)
    save(g, 'ifv_west.glb')


def t90():
    """T-90M / T-72B3M: pale grey camo atlas becomes Russian green (tint in linear light, black stays black)."""
    g = open_glb('mbt_east.glb')
    put(g, 1, scale_lin(img_of(g, 1), [0.55, 0.78, 0.33]), 90)
    save(g, 'mbt_east.glb')


def bmp():
    """BMP-2M: sand-dominated camo -> pull tan hues towards olive green, keep the tonal blotches."""
    g = open_glb('ifv_east.glb')
    for i in (1, 3, 5):  # turret map, ATGM map, hull/wheel map (tracks stay as they are)
        hsv = np.asarray(img_of(g, i).convert('HSV'), np.float64)
        h = hsv[..., 0] * 360 / 255.0
        w = np.clip(1 - np.abs(h - 48) / 30.0, 0, 1) * 0.85  # tan/sand band around 48 deg
        h = h + w * (88 - h)
        hsv[..., 0] = h * 255 / 360.0
        hsv[..., 2] = hsv[..., 2] * (1 - 0.35 * w)  # sand is much lighter than the greens
        out = Image.fromarray(np.rint(hsv).astype(np.uint8), 'HSV').convert('RGB')
        put(g, i, scale_lin(out, 0.78), 90)  # the whole map was brighter than the other Russian vehicles
    save(g, 'ifv_east.glb')


def paladin():
    """M109A7: brown-tan cast -> NATO green."""
    g = open_glb('art_paladin.glb')
    put(g, 1, scale_lin(img_of(g, 1), [0.96, 1.2, 0.94]), 90)
    save(g, 'art_paladin.glb')


def narew():
    """Narew: baked far darker than the other Polish camo maps; lift it."""
    g = open_glb('aa_narew.glb')
    put(g, 0, scale_lin(img_of(g, 0), 1.8), 90)
    save(g, 'aa_narew.glb')


def mi28():
    """Mi-28: near-black body map -> dark Russian grey-green."""
    g = open_glb('heli_bulat.glb')
    put(g, 0, scale_lin(img_of(g, 0), [4.8, 5.8, 4.6]), 90)
    save(g, 'heli_bulat.glb')


# NATO three-tone: green, brown, black (sRGB)
NATO = {'green': (76, 88, 58), 'brown': (100, 78, 52), 'black': (36, 38, 31)}


def _periodic_field(n, sigma, seed):
    rng = np.random.default_rng(seed)
    f = np.fft.fft2(rng.standard_normal((n, n)))
    k = np.fft.fftfreq(n)
    k2 = k[:, None] ** 2 + k[None, :] ** 2
    f *= np.exp(-2 * (np.pi * sigma) ** 2 * k2)
    a = np.fft.ifft2(f).real
    r = a.ravel().argsort().argsort().reshape(a.shape) / (a.size - 1.0)  # rank -> uniform 0..1
    return r


def camo_texture(n=1024, seed=7, pal=NATO):
    """Seamless NATO 3-tone camo: green base, brown blotches (~30 %), black blotches (~15 %), fine grain."""
    brown = _periodic_field(n, 46, seed) > 0.70
    black = _periodic_field(n, 30, seed + 1) > 0.85
    img = np.empty((n, n, 3))
    img[:] = srgb_to_lin(np.array(pal['green'], float))
    img[brown] = srgb_to_lin(np.array(pal['brown'], float))
    img[black] = srgb_to_lin(np.array(pal['black'], float))
    grain = 0.90 + 0.20 * _periodic_field(n, 1.6, seed + 2)
    img *= grain[..., None]
    soft = Image.fromarray(np.rint(lin_to_srgb(img)).astype(np.uint8), 'RGB').filter(ImageFilter.GaussianBlur(1.2))
    return soft


def apply_camo(g, mat_names, tile=4.0, seed=7):
    """Box-projects UVs for the primitives of the named materials and gives the materials the camo map."""
    j = g.j
    tex = G.add_image_texture(g, jpeg(camo_texture(seed=seed), 88), 'image/jpeg')
    mats = [i for i, m in enumerate(j['materials']) if m['name'] in mat_names]
    assert mats, 'no body material found'
    for mi in mats:
        pbr = j['materials'][mi].setdefault('pbrMetallicRoughness', {})
        pbr['baseColorTexture'] = {'index': tex}
        pbr['baseColorFactor'] = [1, 1, 1, 1]
        pbr['metallicFactor'] = 0
        pbr['roughnessFactor'] = 0.85
    for mesh in j['meshes']:
        for p in mesh['primitives']:
            if p.get('material') not in mats:
                continue
            pos = G.read_accessor(g, p['attributes']['POSITION']).astype(np.float64)
            nor = np.abs(G.read_accessor(g, p['attributes']['NORMAL']).astype(np.float64))
            ax = nor.argmax(1)
            uv = np.where((ax == 1)[:, None], pos[:, [0, 2]], np.where((ax == 0)[:, None], pos[:, [2, 1]], pos[:, [0, 1]]))
            G.set_uv(g, p, uv / tile)


def stryker():
    g = open_glb('apc_stryker.glb')
    apply_camo(g, {'Material', 'Material.013'})
    save(g, 'apc_stryker.glb')


def mortar_stryker():
    g = open_glb('mortar_stryker.glb')
    apply_camo(g, {'Material', 'Material.013'}, seed=11)
    save(g, 'mortar_stryker.glb')


def himars():
    g = open_glb('mlrs_himars.glb')
    apply_camo(g, {'Material_147'}, seed=5)
    save(g, 'mlrs_himars.glb')


STEPS = {f.__name__: f for f in (bradley, t90, bmp, paladin, narew, mi28, himars, stryker, mortar_stryker)}

if __name__ == '__main__':
    want = sys.argv[1:] or ['all']
    for s in (STEPS if want == ['all'] else want):
        STEPS[s]() if isinstance(s, str) else s()
