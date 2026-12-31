"""Paints the Ka-52 atlas from the baked maps: position, normal, part class, old colour, shade."""
import sys, numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
W = sys.argv[1]; N = 2048
L = lambda k: np.load(f'{W}/{k}.npy')
pos, nrm, base, ao = L('pos')[..., :3], L('nrm')[..., :3], L('base')[..., :3], L('ao')[..., 0]; c4 = L('cls'); cls = np.round(c4[..., 0]).astype(int); cls[c4[..., 3] < .5] = 0
full = np.abs(pos).sum(-1) > 0; x, y, z = pos[..., 0], pos[..., 1], pos[..., 2]; ax = np.abs(x)
# grow the class outwards so that the seams get their neighbours' paint
def grow(a, mask, n):
    a = a.copy(); mask = mask.copy()
    for _ in range(n):
        for s, d in ((1, 0), (-1, 0), (1, 1), (-1, 1)):
            m2 = np.roll(mask, s, d); t = m2 & ~mask; a[t] = np.roll(a, s, d)[t]; mask |= t
    return a
cls = np.where(cls == 0, grow(cls, cls > 0, 5), cls)
rng = np.random.default_rng(52)
G = rng.random((64, 64, 64)).astype('f4')
def vn(p):
    i = np.floor(p).astype(int); f = p-i; f = f*f*(3-2*f); r = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1): r = r + G[(i[..., 0]+a) & 63, (i[..., 1]+b) & 63, (i[..., 2]+c) & 63]*(f[..., 0] if a else 1-f[..., 0])*(f[..., 1] if b else 1-f[..., 1])*(f[..., 2] if c else 1-f[..., 2])
    return r
def fbm(p, o=4):
    r = t = 0; a = 1.
    for k in range(o): r = r+a*vn(p*2**k+17.3*k); t += a; a *= .5
    return r/t
ss = lambda a, b, v: np.clip((v-a)/(b-a), 0, 1)**2*(3-2*np.clip((v-a)/(b-a), 0, 1))
S = lambda *c: np.array(c, 'f4')/255
mix = lambda a, b, t: a*(1-t[..., None])+b*t[..., None]
is_ = lambda *k: np.isin(cls, k)
paint = is_(1, 13); col = base.copy(); rough = np.full((N, N), .75, 'f4'); metal = np.zeros((N, N), 'f4'); h = np.zeros((N, N), 'f4')
# ---- camouflage: olive tan, green, near black; pale blue belly
w1 = fbm(pos*.55+3, 3); w2 = fbm(pos*.55+31, 3); q = np.stack([x*.8+w2*1.6, y*.62+w1*1.2, z*.9+w2], -1)
a, b = fbm(q*.95+5, 3), fbm(q*.95+40, 3)
camo = np.broadcast_to(S(121, 114, 82), (N, N, 3)).copy(); camo = mix(camo, S(73, 86, 57), ss(.485, .497, a)); camo = mix(camo, S(44, 47, 42), ss(.575, .587, b))
belly = ss(.06, -.06, (nrm[..., 2]+.42)+(fbm(pos*1.6+9, 3)-.5)*.25)*ss(2.25, 1.95, z)*(1-ss(5.0, 5.3, y)*ss(2.0, 2.3, z))*~is_(13)*~((y > -4.9) & (y < -2.6) & (z > 1.75)); camo = mix(camo, S(124, 140, 148), belly)
nose = ss(-5.32, -5.36, y)*(ax < .8); camo = mix(camo, S(103, 104, 82), nose*(1-belly*.6))
# ---- panels
fus = paint & (ax < 1.02) & ~((y > 5.2) & (z > 2.75)); gon = is_(13)
fin = paint & (y > 5.2) & (z > 2.72); wing = paint & (ax > 1.02) & (y < .2) & ~gon; tail = paint & (ax > .45) & (y > 4.1) & (y < 5.15) & ~fin
fus &= ~gon & ~tail
line = np.full((N, N), 9., 'f4'); pid = np.zeros((N, N), int); along = np.zeros((N, N), 'f4')
def lines(m, v, at, scale=1., k=1, t=None):
    at = np.asarray(at, 'f4'); i = np.searchsorted(at, v); d = np.full(v.shape, 9., 'f4')
    for a_ in at: d = np.minimum(d, np.abs(v-a_))
    d = d*scale; u = m & (d < line); line[u] = d[u]; pid[m] += (i*k)[m]
    if t is not None: along[u] = t[u]
zc = 1.86+.03*np.clip(y, -3, 7); r = np.hypot(x, z-zc); th = np.degrees(np.arctan2(z-zc, ax))
st = [-5.33, -4.72, -4.1, -3.35, -2.72, -1.75, -1.1, -.45, .28, 1.08, 1.75, 2.35, 3.05, 3.7, 4.35, 5.1, 5.8, 6.5, 7.2]
lines(fus & ((y <= 3.5) | (nrm[..., 2] >= -.4)), y, st, 1, 1, th/57.3*r)
lines(fus & (y > 3.5) & (nrm[..., 2] < -.4), y, [4.35, 5.8], 1, 1, th/57.3*r)
odd = np.searchsorted(st, y) % 2
lines(fus & (y < 5.8) & (nrm[..., 2] >= -.55) & (odd == 0), th, [-62, -24, 14, 52], r/57.3, 31, y); lines(fus & (y < 5.8) & (nrm[..., 2] >= -.55) & (odd == 1), th, [-45, -5, 33, 68], r/57.3, 31, y)
gz = np.degrees(np.arctan2(z-2.22, ax-.98)); gr = np.hypot(z-2.22, ax-.98); lines(gon, y, [-2.5, -1.9, -1.36, -1.19, -.8, -.37, -.21, .22, .5], 1, 3, gz/57.3*gr); lines(gon, gz, [-90, 0, 92], gr/57.3, 17, y)
lines(wing, ax, [1.32, 1.98, 2.66, 3.3], 1, 5, y); lines(wing, y, [-1.22, -.42], 1, 23, ax)
lines(fin, z, [3.0, 3.42, 3.86], 1, 7, y); lines(fin, (y-5.93-(z-2.6)*.682)/(2-.835*(z-2.6)), [.3, .67], 1.5, 29, z); lines(tail, ax, [.8, 1.2], 1, 9, y); lines(tail, y, [4.36, 4.82], 1, 37, ax)
# hatches
def hatch(m, y0, y1, z0, z1):
    dy = np.maximum(y0-y, y-y1); dz = np.maximum(z0-z, z-z1); d = np.abs(np.maximum(dy, dz)); u = m & (d < line); line[u] = d[u]; ins = m & (dy < 0) & (dz < 0); pid[ins] += 101; along[u] = (y+z)[u]
side = fus & (np.abs(nrm[..., 0]) > .5)
for y0, y1, z0, z1 in ((-1.62, -1.2, 1.62, 1.95), (-.95, -.55, 1.45, 1.72), (.45, .85, 1.5, 1.95), (3.2, 3.55, 1.85, 2.15), (-4.55, -4.2, 1.45, 1.75), (5.25, 5.65, 2.0, 2.3)): hatch(side, y0, y1, z0, z1)
seam = np.exp(-(line/.006)**2); near = np.exp(-(line/.05)**2)
tint = (rng.random(4096)[pid & 4095]-.5)*.13; camo = camo*(1+tint[..., None]*paint[..., None])
riv = np.exp(-((line-.03)/.0055)**2)*ss(.25, .75, np.cos(along*2*np.pi/.05)*.5+.5)
h -= seam*1.0*paint; h += riv*.55*paint
# ---- dirt, fading, oil and soot
fade = fbm(pos*2.3+60, 4); fine = fbm(pos*np.array([9, 9, 9.])+7, 3); drip = fbm(pos*np.array([7, 7, .9])+77, 3)
drip_m = 1-ss(3.0, 4.0, y)*ss(-.15, -.55, nrm[..., 2])
fade_b = 1-.8*ss(3.0, 4.0, y)*ss(-.25, -.6, nrm[..., 2])
camo = camo*(1+((fade-.5)*.32+(fine-.5)*.16)*fade_b)[..., None]; camo = mix(camo, S(38, 36, 31), (near*.30*ss(.35, .7, fine)+ss(.55, .78, drip)*.22*drip_m)*paint)
camo = mix(camo, S(26, 26, 25), np.clip(seam*.62, 0, 1)); camo = mix(camo, S(160, 158, 146), np.clip(riv*.16, 0, 1))
back = y-.95; soot = np.clip(np.exp(-np.maximum(back, 0)/1.7)*ss(-.30, .15, back)*np.exp(-((z-2.36-.05*np.maximum(back, 0))/.34)**2)*np.exp(-((ax-.75)/.5)**2)*(.75+.5*(fade-.2)), 0, 1)
camo = mix(camo, S(24, 23, 22), soot*.86*paint); gunsoot = np.exp(-((y+3.95)/.5)**2)*np.exp(-((z-1.3)/.22)**2)*(x < -.3); camo = mix(camo, S(30, 29, 27), gunsoot*.6)
chip = ss(.70, .75, fbm(pos*26+3, 3))*np.clip(near*1.1+ss(-1.3, -1.45, y)*(ax > 1.1)+gon*ss(-2.9, -3.1, y)*.2+nose*0, 0, 1); camo = mix(camo, S(150, 151, 146), chip*np.where(gon, .2, .38)*paint)
col[paint] = camo[paint]; rough[paint] = (.80-.10*fade+.10*soot)[paint]
# ---- number
im = Image.new('L', (900, 420), 0); f = ImageFont.load_default(size=400); d = ImageDraw.Draw(im); d.text((450, 210), '52', font=f, fill=255, anchor='mm'); t = np.asarray(im)/255.
u = np.where(x < 0, (y+1.47), -(y+1.47)) if 0 else np.where(x > 0, y+1.47, -(y+1.47)); 
def stamp(cy, cz, H, m):
    U = np.where(x > 0, y-cy, cy-y)/H*400+450; V = 210-(z-cz)/H*400; ok = m & (U > 0) & (U < 899) & (V > 0) & (V < 419); o = np.zeros((N, N)); o[ok] = t[V[ok].astype(int), U[ok].astype(int)]; return o
s = stamp(2.35, 1.98, .50, side & (y > 1.9) & (y < 2.9)); col = mix(col, S(205, 178, 62), s*(.85-.30*ss(.55, .7, fine)))
# intake dust-filter dome and ring gap: dark grey metal so the intake reads from a distance
intk = is_(13) & (y < -2.53) & (np.hypot(ax-.98, z-2.22) < .418)
col[intk] = (S(46, 48, 50)*(1+(fine-.5)*.18)[..., None])[intk]; rough[intk] = .46; metal[intk] = .72; h[intk] = 0.
# ---- the rest (glass is a separate un-textured node; frames are class paint in body)
cab = is_(14)
if cab.any():
    # dark grey-blue Russian cockpit for walls & consoles
    col[cab] = (S(104, 113, 108)*(1+(fine-.5)*.22+(fade-.5)*.18)[..., None])[cab]
    # seats (centered around x = +-0.39, behind panel, above floor) darker olive-black
    xc_rel = np.abs(ax - .39)
    seat = cab & (y > -3.45) & (y < -2.92) & (xc_rel < .24) & (z > 1.72)
    col[seat] = (S(104, 98, 78)*(1+(fine-.5)*.25)[..., None])[seat]
    # instrument panel & coaming near black, with a few small dim greenish/amber lit screens/dials facing the pilot
    panel = cab & (y < -3.52) & (y > -3.95) & (z > 1.92)
    lum_b = base.mean(-1)
    col[panel] = (S(44, 47, 47)*(1+(fine-.5)*.18)[..., None])[panel]
    pface = panel & (nrm[..., 1] > .35) & (z < 2.34) & (xc_rel < .24)
    dials = pface & (lum_b > .28) & (lum_b < .85)
    amber = dials & (base[..., 0] > base[..., 1] + .10)
    green = dials & ~amber
    col[green] = S(64, 122, 82)
    col[amber] = S(156, 108, 44)
    rough[cab] = .80; metal[cab] = 0.
def put(k, c, ro, me=0., v=.35):
    m = is_(k); col[m] = (np.asarray(c)*(1+(fine-.5)*v+(fade-.5)*v)[..., None])[m]; rough[m] = ro; metal[m] = me
put(3, S(33, 33, 32), .92); hub = is_(3) & (base.mean(-1) > .12); col[hub] = S(86, 92, 80); put(4, S(64, 68, 60), .55, .35); ole = is_(4) & (z < 1.25) & (z > .2); col[ole] = S(104, 108, 100); rough[ole] = .5; put(5, S(47, 49, 47), .62)
rr = np.hypot(x, y+.7); tip = is_(5) & (rr > 6.5) & (rr < 6.85); col[tip] = S(188, 158, 48); col = mix(col, S(70, 69, 64), is_(5)*ss(.5, .75, fbm(pos*np.array([3, 3, 3.])+5, 3))*.4)
put(6, S(40, 36, 33), .7, .5); put(7, S(74, 84, 60), .7); hol = is_(7) & (y < -1.93) & (nrm[..., 1] < -.3); col[hol] *= .55
put(8, S(70, 78, 58), .68); fr = is_(8) & (y < -2.21); col[fr] = S(30, 31, 29); ring = is_(8) & (np.abs(y+1.75) < .03); col[ring] = S(168, 150, 70); ring = is_(8) & (np.abs(y-.1) < .025); col[ring] = S(150, 60, 44)
put(9, S(44, 45, 46), .42, .7); st_ = is_(10); col[st_] = S(158, 34, 30); rough[st_] = .75
put(11, S(12, 16, 20), .08); gim = is_(12) & (y < -4.65) & (z < 1.02) & (ax < .36); col[gim] = (S(60, 66, 58)*(1+(fine-.5)*.3)[..., None])[gim]; rough[gim] = .6
oth = is_(12) & ~gim; lum = base.mean(-1, keepdims=True); col[oth] = (np.where(lum > .3, S(74, 82, 62), base*.9+.02)*(1+(fine-.5)*.3+(fade-.5)*.3)[..., None])[oth]
pyl = is_(12) & (ax > 1.9) & (ax < 3.35) & (z < 1.7) & (z > 1.2); col[pyl] = camo[pyl]*.9
# shade in the corners, kept in the colour as well (the browser has no other)
aok = np.clip(ao/np.percentile(ao[full], 92), 0, 1); rot = is_(4, 5); aok = np.where(rot, .5+.5*aok, aok); aok = np.where(cab, .82+.18*aok, aok); col = col*(.45+.55*aok**.9)[..., None]
# ---- out
gy, gx = np.gradient(np.asarray(h)); k = 1.5; n = np.stack([-gx*k, gy*k, np.ones_like(gx)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True)
known = cls > 0; col = grow(np.clip(col, 0, 1), known, 8); out = lambda a, f, m='RGB': Image.fromarray((np.clip(a, 0, 1)*255+.5).astype('u1'), m).save(f'{W}/{f}')
out(col, 'color.png'); out(n*.5+.5, 'normal.png'); out(np.stack([grow(aok, known, 8), grow(rough, known, 8), grow(metal, known, 8)], -1), 'orm.png'); print('filled', known.mean())
