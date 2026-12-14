"""Prepare public/models/rts/ifv_bmp3.glb + .json from tools/blender/external/downloads/bmp-3f_-_russia.glb.

    blender -b --python tools/blender/prep_bmp3.py -- --preview-dir tools/blender/out
    blender -b --python tools/blender/prep_bmp3.py -- --turn 90 --preview-dir tools/blender/out
    blender -b --python tools/blender/prep_bmp3.py -- --debug --preview-dir tools/blender/out

Outputs:
  - Metres, +Y up, nose toward -Z, standing on y = 0, centred on X/Z.
  - Three mesh nodes: `hull` (origin 0,0,0), `turret` (vertices relative to turretPivot),
    `gun` (vertices relative to turretPivot + gunPivot, levelled about trunnion).
  - Interior seats/dashboard/turret-basket and tall whip antennas removed.
  - Non-diffuse detail maps stripped; diffuse textures capped at 1024 px JPEG (alpha track kept PNG).
  - Track material named `bmp3_track` (CLIP alpha) so glbModels.ts matches /track|gusen|tread/i.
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
import slim_tracked as st  # noqa: E402
import slim_vehicle as sv  # noqa: E402

DEFAULT_SRC = 'tools/blender/external/downloads/bmp-3f_-_russia.glb'
DEFAULT_OUT = 'public/models/rts/ifv_bmp3'


def args_of():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', default=DEFAULT_SRC)
    ap.add_argument('--out', default=DEFAULT_OUT, help='path without extension')
    ap.add_argument('--preview-dir', default=None)
    ap.add_argument('--tex', type=int, default=1024)
    ap.add_argument('--turn', type=float, default=0.0, help='debug: turret + gun yaw in degrees, render only')
    ap.add_argument('--debug', action='store_true', help='debug: flat part colours, no export')
    return ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])


def delete_islands(ob, pred):
    """Delete connected components of `ob` where pred(lo, hi, c, tris) is True."""
    flab, lo, hi, tris, nl = st.components(ob)
    drop = np.array([bool(pred(lo[i], hi[i], (lo[i] + hi[i]) / 2, tris[i])) for i in range(nl)])
    if not drop.any():
        return 0
    fmask = drop[flab]
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.faces.ensure_lookup_table()
    dele = [f for f in bm.faces if fmask[f.index]]
    bmesh.ops.delete(bm, geom=dele, context='FACES')
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context='VERTS')
    bm.to_mesh(ob.data)
    bm.free()
    return int(drop.sum())


def split_wheels(hull_body):
    """Extract road wheels, drive sprockets and rear idlers as separate welded objects so decimation keeps them round."""
    flab, lo, hi, tris, nl = st.components(hull_body)
    grp = np.zeros(nl, dtype=np.int32)  # 0 = body, 1..K = individual wheels
    wheel_names = []
    for i in range(nl):
        d = hi[i] - lo[i]
        c = (lo[i] + hi[i]) / 2
        D = max(d[1], d[2])
        if tris[i] >= 200 and 0.40 <= D <= 0.72 and abs(d[1] - d[2]) < 0.15 * D and d[0] < D and abs(c[0]) > 1.05 and lo[i, 2] < 0.70:
            wheel_names.append(f'w{len(wheel_names)}')
            grp[i] = len(wheel_names)
    parts = st.split_groups(hull_body, grp[flab], ['hull_shell'] + wheel_names)
    shell = parts['hull_shell']
    wheel_obs = [parts[n] for n in wheel_names if n in parts]
    print(f'split_wheels: {len(wheel_obs)} welded wheels extracted from hull (before decimate: {sum(sv.tris(w) for w in wheel_obs)} tris)')
    return shell, wheel_obs


def simplify_materials(obs):
    """Keep only Base Color image + matte Principled BSDF (strip normal/roughness/specular maps for iPad budget)."""
    seen = set()
    for ob in obs:
        for slot_idx, mat in enumerate(ob.data.materials):
            if mat is None or mat.name in seen:
                continue
            seen.add(mat.name)
            img = sv.base_image(mat)
            is_track = False
            has_alpha = False
            if mat.use_nodes:
                bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
                if bsdf is not None:
                    has_alpha = len(bsdf.inputs['Alpha'].links) > 0
                    if img is not None and img.size[0] == 1024 and img.size[1] == 256:
                        is_track = True
            if is_track:
                mat.name = f'bmp3_track_{slot_idx}' if 'bmp3_track' in bpy.data.materials else 'bmp3_track'
            mat.use_nodes = True
            nt = mat.node_tree
            nt.nodes.clear()
            out = nt.nodes.new('ShaderNodeOutputMaterial')
            bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
            bsdf.inputs['Metallic'].default_value = 0.0
            bsdf.inputs['Roughness'].default_value = 0.8
            if 'Specular IOR Level' in bsdf.inputs:
                bsdf.inputs['Specular IOR Level'].default_value = 0.35
            nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
            if img is not None:
                tex = nt.nodes.new('ShaderNodeTexImage')
                tex.image = img
                tex.extension = 'REPEAT'
                nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
                if is_track or (has_alpha and mat.blend_method == 'BLEND' and img.size[0] <= 256 and img.size[1] <= 256 and '6412' not in mat.name and '0a4c' not in mat.name):
                    # Alpha-cutout tracks (or camo mesh); lenses/headlights stay opaque
                    nt.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
                    mat.blend_method = 'CLIP'
                    mat.alpha_threshold = 0.5
                else:
                    mat.blend_method = 'OPAQUE'
            else:
                mat.blend_method = 'OPAQUE'
    # Purge unused images so glTF export doesn't pack orphaned normal/specular maps
    used_imgs = set()
    for ob in obs:
        for mat in ob.data.materials:
            if mat and mat.use_nodes:
                for n in mat.node_tree.nodes:
                    if n.type == 'TEX_IMAGE' and n.image is not None:
                        used_imgs.add(n.image.name)
    for img in list(bpy.data.images):
        if img.name not in used_imgs:
            bpy.data.images.remove(img)


def run():
    a = args_of()
    obs = sv.load(a.src)
    print(f'loaded {len(obs)} objects, {sum(sv.tris(o) for o in obs)} triangles')
    # Raw frame of bmp-3f_-_russia.glb: Z up, length along Y, nose at -Y.
    # obs[0]=Object_2 (track L), obs[5]=Object_7 (track R), obs[1..4,8]=log/net/lenses/shocks,
    # obs[9..21]=Object_11..23 (hull+wheels+interior), obs[22]=Object_24 (bow MGs),
    # obs[6,7,23..27]=turret, obs[28,29]=Object_30,31 (gun).

    # 1. Turret ring reference before decimation (Object_27 = obs[25], isl 1 base z < 1.98)
    ring_pts = [(v.co.x, v.co.y, v.co.z) for v in obs[25].data.vertices if 1.88 <= v.co.z < 1.98]
    ring_ref = st.ring_from_verts(ring_pts)

    # 2. Clean turret: drop whip antennas (hi.z > 2.85) and turret basket/interior (lo.z < 1.80)
    n_ant = delete_islands(obs[7], lambda lo, hi, c, tr: hi[2] > 2.85)
    n_bask1 = delete_islands(obs[25], lambda lo, hi, c, tr: lo[2] < 1.80)
    n_bask2 = delete_islands(obs[26], lambda lo, hi, c, tr: lo[2] < 1.80)
    print(f'turret cleanup: dropped {n_ant} antennas, {n_bask1}+{n_bask2} basket/interior islands')

    # 3. Clean gun: drop internal breech islands completely behind mantlet (lo.y >= -1.05)
    n_breech = delete_islands(obs[28], lambda lo, hi, c, tr: lo[1] >= -1.05)
    print(f'gun cleanup: dropped {n_breech} internal breech islands')

    # 3b. Clean bow MGs (obs[22]): drop interior coaxial PKT receiver (lo.z > 1.85)
    n_mg = delete_islands(obs[22], lambda lo, hi, c, tr: lo[2] > 1.85)
    print(f'bow MG cleanup: dropped {n_mg} interior coax islands')

    # 4. Clean hull: join Object_11..23 (obs[9..21]) to weld across Sketchfab chunks, drop interior, split wheels
    hull_raw = sv.join([obs[i] for i in range(9, 22)], '_hull_raw')
    n_int = delete_islands(
        hull_raw,
        lambda lo, hi, c, tr: lo[0] > -1.16 and hi[0] < 1.16 and lo[1] > -3.15 and hi[1] < 3.15
        and lo[2] > 0.52 and hi[2] < 1.76,
    )
    print(f'hull cleanup: dropped {n_int} interior islands, remaining {sv.tris(hull_raw)} tris')
    hull_shell, wheel_obs = split_wheels(hull_raw)

    # 5. Decimate per part to iPad-friendly IFV budget (~30k-35k tris total)
    sv.decimate(hull_shell, 11500)
    for w in wheel_obs:
        sv.decimate(w, 340)
    sv.decimate(obs[8], 800)   # suspension shocks
    sv.decimate(obs[22], 600)  # bow MGs
    # Tracks obs[0], obs[5] (3008 tris each) stay undecimated so all 12 islands/side stay >= 94 tris

    hull = [obs[0], obs[5], obs[1], obs[2], obs[3], obs[4], obs[8], obs[22], hull_shell] + wheel_obs
    turret = [obs[6], obs[7], obs[23], obs[24], obs[25], obs[26], obs[27]]
    gun = [obs[28], obs[29]]

    # Decimate turret proportionally to ~6000 tris
    ttris = sum(sv.tris(o) for o in turret)
    if ttris > 6000:
        for o in turret:
            if sv.tris(o) > 400:
                sv.decimate(o, max(300, int(sv.tris(o) * 6000 / ttris)))

    # Simplify materials before game transform / downscale
    allobs = hull + turret + gun
    simplify_materials(allobs)

    # 6. Transform to game frame: +Y up, nose -Z, scaled so hull length = 7.14 m (real BMP-3)
    sv.to_game((0, -1, 0), (0, 0, 1), 7.14, allobs + [ring_ref], ref=[hull_shell])
    hull_ob = sv.join(hull, 'hull')
    turret_ob = sv.join(turret, 'turret')
    gun_ob = sv.join(gun, 'gun')
    obs3 = [hull_ob, turret_ob, gun_ob]

    # 7. Level gun and compute trunnion pivot
    slope, icpt, barrel_cx = st.barrel_line(gun_ob)
    tz = st.turret_front(turret_ob) + 0.18
    ty = slope * tz + icpt
    gpiv = Vector((barrel_cx, ty, tz))
    ang = math.atan(slope)
    print(f'gun: barrel slope {math.degrees(ang):.2f} deg, trunnion = ({barrel_cx:.3f}, {ty:.3f}, {tz:.3f})')
    if abs(math.degrees(ang)) > 0.5:
        gun_ob.data.transform(Matrix.Translation(gpiv) @ Matrix.Rotation(ang, 4, 'X') @ Matrix.Translation(-gpiv))
        print('gun levelled')
    sv.to_game((0, 0, -1), (0, 1, 0), 7.14, obs3 + [ring_ref], ref=[hull_ob])

    glo, ghi = sv.bounds([gun_ob])
    slope, icpt, barrel_cx = st.barrel_line(gun_ob)
    tz = st.turret_front(turret_ob) + 0.18
    ty = slope * tz + icpt
    gpiv = Vector((barrel_cx, ty, tz))

    tlo, thi = sv.bounds([turret_ob])
    rlo, rhi = sv.bounds([ring_ref])
    piv = Vector((float((rlo.x + rhi.x) / 2), float(tlo.y), float((rlo.z + rhi.z) / 2)))
    rm = ring_ref.data
    sv.remove(ring_ref)
    bpy.data.meshes.remove(rm)
    gun_pivot_rel = gpiv - piv

    lo, hi = sv.bounds(obs3)
    size = hi - lo
    print('size', tuple(round(v, 3) for v in size), 'tris', [sv.tris(o) for o in obs3],
          'turretPivot', tuple(round(v, 4) for v in piv), 'gunPivot (rel)', tuple(round(v, 4) for v in gun_pivot_rel))

    sv.downscale_textures(a.tex)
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
            st.turn_about([turret_ob, gun_ob], piv, a.turn)
            sv.render_views(obs3, os.path.join(pdir, '_' + name + '_turn'), views=('top', 'q'))
            st.turn_about([turret_ob, gun_ob], piv, -a.turn)
        elif a.debug:
            sv.render_views(obs3, os.path.join(pdir, '_' + name + '_solid'), solid=True, views=('side', 'top'))
        else:
            sv.render_views(obs3, os.path.join(pdir, name + '_preview'))
    if a.turn or a.debug:
        return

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
