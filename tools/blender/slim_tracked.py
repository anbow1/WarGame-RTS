"""Slims three downloaded tracked-artillery models into the RTS game's hull / turret / gun triple, KEEPING their paint.

    blender -b --python tools/blender/slim_tracked.py -- msta    --src <2s19 glb>  --out public/models/rts/art_msta    --preview-dir tools/blender/out
    blender -b --python tools/blender/slim_tracked.py -- khosta  --src <2s34 glb>  --out public/models/rts/art_chosta  --preview-dir tools/blender/out
    blender -b --python tools/blender/slim_tracked.py -- nona    --src <2s9 glb>   --out public/models/rts/art_nona    --preview-dir tools/blender/out
    blender -b --python tools/blender/slim_tracked.py -- paladin --src <m109 glb>  --out public/models/rts/art_paladin --preview-dir tools/blender/out

Recipes (hand-made part lists / island rules, the sources are exploded or merged multi-part meshes):
  msta     2S19 Msta-S, 11.9 m overall (gun forward). Objects: Object_11 = gun, Object_10 + upper lenses = turret, rest = hull.
  khosta   2S34 Khosta (2S1 chassis, 120 mm gun-mortar), WARNO-mod model, ORIGINAL paint. Z up, X length, nose +X; separate
           objects: Object_27/29 = gun, Object_25 + Object_24 (sights) = turret, rest = hull (antenna dropped).
           Textures capped at 512 px (GLB < 3 MB). Hull 7.16 m (so the overall length with the gun overhang is ~7.45 m), ring centre fitted from the turret base.
  nona     2S9 Nona (the old stand-in for the Khosta, unused), 6.0 m hull length. Merged mesh split into loose parts and sorted
           into hull / turret / gun by position (turret = everything above the deck inside the turret ring + handles,
           gun = barrel + mantlet/cradle).
  paladin  M109A3 Paladin, 9.1 m overall (gun forward). Same island-sorting approach (file units ~49 x 17 x 27).
All: metres, +Y up, nose toward -Z, on y = 0, centred on X/Z; three mesh nodes hull (origin 0,0,0), turret (vertices
relative to turretPivot), gun (vertices relative to turretPivot + gunPivot, pivot at the trunnion so elevation turns
it about X); writes <out>.glb (no Draco, JPEG textures downscaled to --tex) and <out>.json (same sidecar as art_krab).
The gun is levelled about its trunnion (travel position) when the source has it elevated or depressed.
Debug: --turn 90 turns turret + gun about the turret pivot before rendering (turret-centre check, no export);
       --debug renders flat hull/turret/gun colours only (no export).
"""
import argparse
import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slim_vehicle as sv  # noqa: E402


def args_of():
    ap = argparse.ArgumentParser()
    ap.add_argument('recipe', choices=['msta', 'nona', 'khosta', 'paladin'])
    ap.add_argument('--src', required=True)
    ap.add_argument('--out', required=True, help='path without extension')
    ap.add_argument('--preview-dir', default=None)
    ap.add_argument('--tex', type=int, default=1536)
    ap.add_argument('--turn', type=float, default=0.0, help='debug: turret + gun yaw in degrees, render only')
    ap.add_argument('--debug', action='store_true', help='debug: flat part colours, no export')
    ap.add_argument('--tag', default='')
    return ap.parse_args(sys.argv[sys.argv.index('--') + 1:])


# ----------------------------------------------------------------------------- loose-part sorting

def components(ob):
    """Connected components of `ob` welded by position. Returns (face_label, label_lo, label_hi, label_tris, n_labels)."""
    me = ob.data
    n = len(me.vertices)
    co = np.empty(n * 3, dtype=np.float64)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    span = float(np.ptp(co, axis=0).max())
    keys = np.round(co / (span * 1e-6)).astype(np.int64)
    uniq, inv = np.unique(keys, axis=0, return_inverse=True)
    inv = inv.ravel()
    m = len(uniq)
    parent = list(range(m))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    nf = len(me.polygons)
    ls = np.empty(nf, dtype=np.int32)
    lt = np.empty(nf, dtype=np.int32)
    me.polygons.foreach_get('loop_start', ls)
    me.polygons.foreach_get('loop_total', lt)
    lv = np.empty(len(me.loops), dtype=np.int32)
    me.loops.foreach_get('vertex_index', lv)
    wv = inv[lv]
    for s, t in zip(ls.tolist(), lt.tolist()):
        r = find(int(wv[s]))
        for k in range(1, t):
            q = find(int(wv[s + k]))
            if q != r:
                parent[q] = r
    root = np.array([find(i) for i in range(m)], dtype=np.int64)
    _, lab_of_weld = np.unique(root, return_inverse=True)
    lab_of_weld = lab_of_weld.ravel()
    nl = int(lab_of_weld.max()) + 1
    vlab = lab_of_weld[inv]
    lo = np.full((nl, 3), 1e18)
    hi = np.full((nl, 3), -1e18)
    for k in range(3):
        np.minimum.at(lo[:, k], vlab, co[:, k])
        np.maximum.at(hi[:, k], vlab, co[:, k])
    flab = vlab[lv[ls]]
    tris = np.bincount(flab, weights=(lt - 2), minlength=nl)
    return flab, lo, hi, tris, nl


def split_groups(ob, fgroup, names):
    """New objects named by group (fgroup: int per face, -1 = drop), copied from `ob`. `ob` is removed."""
    out = {}
    for g, name in enumerate(names):
        mask = fgroup == g
        if not mask.any():
            continue
        o = ob.copy()
        o.data = ob.data.copy()
        bpy.context.scene.collection.objects.link(o)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.faces.ensure_lookup_table()
        dele = [f for f in bm.faces if not mask[f.index]]
        bmesh.ops.delete(bm, geom=dele, context='FACES')
        loose = [v for v in bm.verts if not v.link_faces]
        bmesh.ops.delete(bm, geom=loose, context='VERTS')
        bm.to_mesh(o.data)
        bm.free()
        o.name = o.data.name = '_' + name
        out[name] = o
    mesh = ob.data
    sv.remove(ob)
    bpy.data.meshes.remove(mesh)
    return out


def sort_islands(ob, rule, tag):
    """rule(lo, hi, c, tris) -> 'hull' | 'turret' | 'gun' | 'ring' | None (drop), for every loose part of `ob`.
    'ring' = turret ring / shell: part of the turret, and used to find the turret ring centre."""
    flab, lo, hi, tris, nl = components(ob)
    names = ['hull', 'turret', 'gun', 'ring']
    grp = np.full(nl, -1, dtype=np.int32)
    for i in range(nl):
        r = rule(lo[i], hi[i], (lo[i] + hi[i]) / 2, tris[i])
        grp[i] = names.index(r) if r else -1
    cnt = {n: (int((grp == k).sum()), int(tris[grp == k].sum())) for k, n in enumerate(names)}
    print(f'{tag}: {nl} loose parts -> (parts, tris) {cnt}, dropped {int((grp < 0).sum())}')
    return split_groups(ob, grp[flab], names)


def ring_from_verts(pts):
    """Unlinked helper mesh carrying selected turret-ring vertices [(x, y, z), ...] through to_game."""
    me = bpy.data.meshes.new('_ring')
    me.from_pydata([tuple(p) for p in pts], [], [])
    return bpy.data.objects.new('_ring', me)


# ----------------------------------------------------------------------------- gun / pivots

def barrel_line(gun):
    """Fit height y = slope * z + icpt and lateral centre x through the barrel tube of `gun` (game frame, nose -Z):
    uses 5 %..60 % from the muzzle tip so muzzle-brake flare and rear mantlet/recoil cylinders are excluded.
    Coarse tubes with too few intermediate rings fall back to flat slope at the tube's centre height."""
    pts = np.array([[v.co.x, v.co.y, v.co.z] for v in gun.data.vertices])
    zlo, zhi = float(pts[:, 2].min()), float(pts[:, 2].max())
    span = zhi - zlo
    a0, b0 = zlo + 0.05 * span, zlo + 0.60 * span
    tube = pts[(pts[:, 2] >= a0) & (pts[:, 2] <= b0)]
    if len(tube) < 8:
        tube = pts[pts[:, 2] <= zlo + 0.65 * span]
    cx = float((np.percentile(tube[:, 0], 5) + np.percentile(tube[:, 0], 95)) / 2)
    edges = np.linspace(a0, b0, 20)
    zs, ys = [], []
    for a, b in zip(edges[:-1], edges[1:]):
        sel = pts[(pts[:, 2] >= a) & (pts[:, 2] < b)]
        if len(sel) > 3:
            zs.append(float(sel[:, 2].mean()))
            ys.append(float((sel[:, 1].min() + sel[:, 1].max()) / 2))
    if len(zs) >= 4 and max(zs) - min(zs) > 0.30 * span:
        slope, icpt = np.polyfit(zs, ys, 1)
        return float(slope), float(icpt), cx
    return 0.0, float((tube[:, 1].min() + tube[:, 1].max()) / 2), cx


def turret_front(turret):
    """Front face of the turret shell (lower 70 % height, low percentile so roof MG barrels/antennas do not count)."""
    tlo, thi = sv.bounds([turret])
    ymax = tlo.y + 0.70 * (thi.y - tlo.y)
    zs = [v.co.z for v in turret.data.vertices if v.co.y <= ymax]
    return float(np.percentile(zs, 1.0))


def turn_about(obs, p, yaw):
    mat = Matrix.Translation(p) @ Matrix.Rotation(math.radians(yaw), 4, 'Y') @ Matrix.Translation(-p)
    for o in obs:
        o.data.transform(mat)


# ----------------------------------------------------------------------------- recipes
# Each returns dict(hull=[objs], turret=[objs], gun=[objs], forward, up, length, max_tris, budgets={name: tris}, ...)

def msta(obs):
    """Model frame: Z up, length along Y, nose (gun) at +Y. Objects by import order (Object_2 = index 0)."""
    gun = [obs[9]]
    # obs[5] (Object_7, glass/optics) has driver/headlight lenses below z=0.85 and turret optics above z=0.85.
    lenses = sort_islands(obs[5], lambda lo, hi, c, tr: 'turret' if c[2] > 0.85 else 'hull', 'msta_lenses')
    turret = [obs[8]] + ([lenses['turret']] if 'turret' in lenses else [])
    hull = [o for i, o in enumerate(obs) if i not in (5, 8, 9)] + ([lenses['hull']] if 'hull' in lenses else [])
    # Exact circular turret ring sits at the base of Object_10 (z < 0.55: 39 verts, r = 1.339 +- 0.012).
    ring_pts = [(v.co.x, v.co.y, v.co.z) for v in obs[8].data.vertices if v.co.z < 0.55]
    bud = {obs[6].name: 8000, obs[7].name: 800, obs[10].name: 3200, obs[11].name: 3200, obs[12].name: 2800,
           obs[8].name: 8800}
    return dict(hull=hull, turret=turret, gun=gun, forward=(0, 1, 0), up=(0, 0, 1), length=11.9, max_tris=30000,
                ref_part='all', budgets=bud, trunnion_in=0.35, ring_refs=[ring_from_verts(ring_pts)])


def nona_rule(lo, hi, c, tris):
    # Raw frame: Z up, Y length, nose toward -Y; circular turret ring [135] is centred at (0.0, 0.54).
    rad = math.hypot(c[0], c[1] - 0.54)
    if hi[1] - lo[1] > 3 and hi[0] - lo[0] < 0.8 and abs(c[0]) < 0.3 and c[2] > 3.8:
        return 'gun'                                    # the 2A51 barrel cylinder
    if abs(c[0]) < 0.75 and -1.8 < c[1] < -0.2 and 3.4 < c[2] < 5.0 and hi[0] - lo[0] < 1.6:
        return 'gun'                                    # rounded mantlet + cradle
    if 3.8 < hi[0] - lo[0] < 4.1 and 3.8 < hi[1] - lo[1] < 4.1 and hi[2] - lo[2] < 0.2 and lo[2] >= 3.45:
        return 'ring'                                   # exact 3.90 x 3.90 circular turret ring
    if lo[2] >= 3.45 and rad < 2.55:
        return 'turret'                                 # turret shell, hatches, optics, and side grab handles
    return 'hull'


def nona(obs):
    big = max(obs, key=sv.tris)
    parts = sort_islands(big, nona_rule, 'nona')
    hull = [o for o in obs if o is not big] + [parts['hull']]
    ring_pts = [(v.co.x, v.co.y, v.co.z) for v in parts['ring'].data.vertices]
    return dict(hull=hull, turret=[parts['turret'], parts['ring']], gun=[parts['gun']], forward=(0, -1, 0),
                up=(0, 0, 1), length=6.0, max_tris=20000, ref_part='hull', budgets={}, trunnion_in=0.35,
                ring_refs=[ring_from_verts(ring_pts)])


def khosta(obs):
    """Model frame: Z up, length along X, nose (gun) at +X. Objects by import order (Object_4 = index 0).
    idx: 12 Object_25 turret shell, 11 Object_24 sights, 13 Object_27 cradle, 14 Object_29 barrel, 10 Object_23 antenna."""
    gun = [obs[13], obs[14]]
    turret = [obs[12], obs[11]]
    hull = [o for i, o in enumerate(obs) if i not in (10, 11, 12, 13, 14)]
    sv.remove(obs[10])                                  # 1.5 m whip antenna, 50 tris
    # The turret base (z < 1.76) is the exact circular ring: centre (-1.303, 0.004), r = 1.035 +- 0.05.
    ring_pts = [(v.co.x, v.co.y, v.co.z) for v in obs[12].data.vertices if v.co.z < 1.76]
    bud = {obs[2].name: 7200, obs[0].name: 400, obs[3].name: 1400, obs[4].name: 1700, obs[5].name: 1700,
           obs[6].name: 600, obs[7].name: 400, obs[8].name: 600, obs[9].name: 400, obs[12].name: 5000}
    for i in range(15, 29):
        bud[obs[i].name] = 220                          # road wheels
    return dict(hull=hull, turret=turret, gun=gun, forward=(1, 0, 0), up=(0, 0, 1), length=7.16, max_tris=25000,
                ref_part='hull', budgets=bud, trunnion_in=0.35, ring_refs=[ring_from_verts(ring_pts)], tex=512)


PALADIN_AXIS_Y = 2161.6   # barrel axis (and hull centre line) in the file frame


def paladin_rule(lo, hi, c, tris):
    # Raw frame: Z up, X length, nose toward +X; turret shell z 9.1 .. 13.8, hull deck up to 9.5.
    if c[0] >= -1038.0 and lo[2] > 9.95 and abs(c[1] - PALADIN_AXIS_Y) < 1.8:
        return 'gun'                                    # barrel, bore evacuator, collar, muzzle brake
    if (-1042.5 < c[0] < -1037.8 and 9.4 < c[2] < 12.6 and lo[2] < 11.55
            and abs(c[1] - PALADIN_AXIS_Y) < 1.8 and hi[1] - lo[1] < 4.5):
        return 'gun'                                    # rotor shield / mantlet, cradle, breech
    if hi[0] - lo[0] > 15 and hi[1] - lo[1] > 12 and lo[2] > 8.5:
        return 'ring'                                   # the turret shell
    if c[0] < -1038.5 and (c[2] > 9.6 or (lo[2] > 9.25 and c[0] < -1039.5)):
        return 'turret'                                 # turret details + side door sills; excludes hull driver hatch
    return 'hull'


def paladin(obs):
    big = max(obs, key=sv.tris)
    parts = sort_islands(big, paladin_rule, 'paladin')
    hull = [o for o in obs if o is not big] + [parts['hull']]
    # Base of the turret shell (z <= 9.20) is the exact 13.88 x 13.88 circular turret ring.
    ring_pts = [(v.co.x, v.co.y, v.co.z) for v in parts['ring'].data.vertices if v.co.z <= 9.20]
    return dict(hull=hull, turret=[parts['turret'], parts['ring']], gun=[parts['gun']], forward=(1, 0, 0),
                up=(0, 0, 1), length=9.1, max_tris=30000, ref_part='all', budgets={}, trunnion_in=0.25,
                ring_refs=[ring_from_verts(ring_pts)])


RECIPES = {'msta': msta, 'nona': nona, 'khosta': khosta, 'paladin': paladin}


# ----------------------------------------------------------------------------- pipeline

def run():
    a = args_of()
    obs = sv.load(a.src)
    print(f'{len(obs)} objects, {sum(sv.tris(o) for o in obs)} triangles')
    r = RECIPES[a.recipe](obs)
    hull, turret, gun = r['hull'], r['turret'], r['gun']
    allobs = hull + turret + gun

    # ---- decimate: explicit per-object budgets, else uniform per group to the group budget
    for group, key in ((hull, 'hull'), (turret, 'turret'), (gun, 'gun')):
        if not group:
            continue
        gtris = sum(sv.tris(o) for o in group)
        gb = r['budgets'].get(key)
        for o in group:
            b = r['budgets'].get(o.name)
            if b is None and gb is not None and gtris > gb and len(group) > 1:
                b = max(200, int(sv.tris(o) * gb / gtris)) if sv.tris(o) > 600 else None
            elif b is None and gb is not None and len(group) == 1:
                b = gb
            sv.decimate(o, b)

    # ---- game frame, scaled to the target length (re-done after levelling the gun)
    refs = r['ring_refs']
    sv.to_game(r['forward'], r['up'], r['length'], allobs + refs, ref=hull if r['ref_part'] == 'hull' else allobs)
    hull_ob = sv.join(hull, 'hull')
    turret_ob = sv.join(turret, 'turret')
    gun_ob = sv.join(gun, 'gun')
    if not hull_ob or not turret_ob or not gun_ob:
        raise SystemExit('a part list is empty')
    obs3 = [hull_ob, turret_ob, gun_ob]

    # Safety check against total triangle budget
    tot_tris = sum(sv.tris(o) for o in obs3)
    if tot_tris > r['max_tris']:
        excess = (r['max_tris'] - 150) / tot_tris
        for o in (hull_ob, turret_ob):
            sv.decimate(o, max(500, int(sv.tris(o) * excess)))

    # ---- gun pivot (trunnion) and levelling
    slope, icpt, barrel_cx = barrel_line(gun_ob)
    tz = turret_front(turret_ob) + r['trunnion_in']
    ty = slope * tz + icpt
    gpiv = Vector((barrel_cx, ty, tz))
    ang = math.atan(slope)
    print(f'gun: barrel slope {math.degrees(ang):.2f} deg, trunnion = ({barrel_cx:.3f}, {ty:.3f}, {tz:.3f})')
    if abs(math.degrees(ang)) > 0.5:
        gun_ob.data.transform(Matrix.Translation(gpiv) @ Matrix.Rotation(ang, 4, 'X') @ Matrix.Translation(-gpiv))
        print('gun levelled')
    scale_ref = [hull_ob] if r['ref_part'] == 'hull' else obs3
    sv.to_game((0, 0, -1), (0, 1, 0), r['length'], obs3 + refs, ref=scale_ref)
    # to_game moved/rescaled everything; recompute the pivot in final game coordinates
    glo, ghi = sv.bounds([gun_ob])
    slope, icpt, barrel_cx = barrel_line(gun_ob)
    tz = turret_front(turret_ob) + r['trunnion_in']
    ty = slope * tz + icpt
    gpiv = Vector((barrel_cx, ty, tz))

    # ---- turret pivot: ring centre in plan, bottom of the turret in height
    tlo, thi = sv.bounds([turret_ob])
    if refs:
        rlo, rhi = sv.bounds(refs)
        cx, cz = (rlo.x + rhi.x) / 2, (rlo.z + rhi.z) / 2
    else:
        pts = np.array([[v.co.x, v.co.y, v.co.z] for v in turret_ob.data.vertices])
        band = pts[pts[:, 1] < tlo.y + 0.55 * (thi.y - tlo.y)]
        cx = (np.percentile(band[:, 0], 1) + np.percentile(band[:, 0], 99)) / 2
        cz = (np.percentile(band[:, 2], 1) + np.percentile(band[:, 2], 99)) / 2
    for ro in refs:
        rm = ro.data
        sv.remove(ro)
        bpy.data.meshes.remove(rm)
    piv = Vector((float(cx), float(tlo.y), float(cz)))
    gun_pivot_rel = gpiv - piv

    lo, hi = sv.bounds(obs3)
    size = hi - lo
    print('size', tuple(round(v, 3) for v in size), 'turretPivot', tuple(round(v, 4) for v in piv),
          'gunPivot (rel)', tuple(round(v, 4) for v in gun_pivot_rel))

    sv.downscale_textures(min(a.tex, r.get('tex', a.tex)))
    albedo = sv.mean_albedo(obs3)
    boxes = {}
    for o in obs3:
        blo, bhi = sv.bounds([o])
        boxes[o.name] = {'min': [round(v, 3) for v in blo], 'max': [round(v, 3) for v in bhi]}

    if a.preview_dir:
        pdir = os.path.abspath(a.preview_dir)
        os.makedirs(pdir, exist_ok=True)
        name = os.path.basename(a.out)
        if a.turn:
            turn_about([turret_ob, gun_ob], piv, a.turn)
            sv.render_views(obs3, os.path.join(pdir, '_' + name + a.tag + '_turn'), views=('top', 'q'))
            turn_about([turret_ob, gun_ob], piv, -a.turn)
        elif a.debug:
            sv.render_views(obs3, os.path.join(pdir, '_' + name + a.tag + '_solid'), solid=True, views=('side', 'top'))
        else:
            sv.render_views(obs3, os.path.join(pdir, name + '_preview'))
    if a.turn or a.debug:
        return

    # muzzle: barrel tip, relative to the gun pivot (at the pivot's height, like art_krab)
    muzzle = Vector((0.0, 0.0, glo.z - gpiv.z))
    turret_ob.data.transform(Matrix.Translation(-piv))
    gun_ob.data.transform(Matrix.Translation(-gpiv))
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    sv.export(a.out + '.glb', obs3)
    info = {
        'source': os.path.basename(a.src),
        'size': [round(v, 3) for v in size],
        'turretPivot': [round(v, 4) for v in piv],
        'gunPivot': [round(v, 4) for v in gun_pivot_rel],
        'muzzle': [round(v, 4) for v in muzzle],
        'boxes': boxes,
        'triangles': sum(sv.tris(o) for o in obs3),
        'albedo': round(albedo, 4),
    }
    with open(a.out + '.json', 'w', encoding='utf-8') as f:
        json.dump(info, f, indent=1)
    print(json.dumps(info, indent=1))


if __name__ == '__main__':
    run()
