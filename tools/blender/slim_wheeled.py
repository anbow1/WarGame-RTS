"""Slims downloaded wheeled-vehicle models into the RTS game's hull (and optional turret) GLBs, KEEPING or repainting their paint.

    blender -b --factory-startup --python-exit-code 1 --python tools/blender/slim_wheeled.py -- tornado --src <smerch glb>  --out public/models/rts/mlrs_tornado --preview-dir tools/blender/out
    blender -b --factory-startup --python-exit-code 1 --python tools/blender/slim_wheeled.py -- kamaz   --src <kamaz glb>   --out public/models/rts/truck_kamaz  --preview-dir tools/blender/out
    blender -b --factory-startup --python-exit-code 1 --python tools/blender/slim_wheeled.py -- stryker --src <stryker glb> --out public/models/rts/apc_stryker  --preview-dir tools/blender/out
    blender -b --factory-startup --python-exit-code 1 --python tools/blender/slim_wheeled.py -- fmtv    --src <fmtv gltf>   --out public/models/rts/truck_fmtv
    blender -b --factory-startup --python-exit-code 1 --python tools/blender/slim_wheeled.py -- hemtt   --src <hemtt glb>   --out public/models/rts/truck_hemtt

Recipes:
  tornado  BM-30 Smerch standing in for 9K515 Tornado-S, 12.1 m overall. Evaluates at frame 0 (stowed travel position),
           strips the deploy animation, puts the 12-tube launch pack + rear mount into `turret` (pivot at rear mount)
           and the MAZ-543M 8x8 truck into `hull`. Budget 25000.
  kamaz    KamAZ-5350 with canvas cargo body, 8.0 m overall. Hull only, no decimation needed (~11.7k tris).
  stryker  M1126 Stryker with slat armour, 6.95 m overall. Hull only, material base colours preserved (no textures),
           decimated to <= 20000 tris while keeping slat armour bars and 8 wheels intact.
  fmtv     M1083 MTV (FMTV), 6.95 m overall. Joins the 65k-split tire/rim/spare pairs, straightens the source's
           -0.31 deg yaw and -0.20 deg pitch, drops internal engine, tiny bolts and hidden underbody, clears broken
           imported custom split normals, uses planar dissolve + per-part budgets (cab, bed walls, bumper, tires,
           rims, mudflaps, fuel tank) to stay <= 25000 tris and <= 2.2 MB, maps solid colours onto a padded PNG
           palette (3 primitives: body, rubber, opaque dark glass), tags 6 ground wheels (tire + rim) with _ANIM.
  hemtt    HEMTT Lowpoly, 10.2 m overall. Un-steers the 4 front wheels (and hubs), splits the 8 ground wheels (tire +
           coaxial hubs) and tags them with _ANIM (spare wheel stays static), repaints white/tan body textures to NATO
           olive drab while keeping tires, glass, wood deck and lights intact, packs textures into <= 3 primitives
           (atlas PNG, tiled primary PNG, opaque dark glass), no decimation (~6k tris).
All: metres, +Y up, nose (cab) toward -Z, on y = 0, centred on X/Z; writes <out>.glb (no Draco) and <out>.json sidecar.
Debug: --turn 90 turns turret about its pivot before rendering (turret-centre check, no export);
       --debug renders flat hull/turret colours only (no export).
"""
import argparse
import json
import math
import os
import struct
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slim_vehicle as sv  # noqa: E402


def args_of():
    ap = argparse.ArgumentParser()
    ap.add_argument('recipe', choices=['tornado', 'kamaz', 'stryker', 'fmtv', 'hemtt'])
    ap.add_argument('--src', required=True)
    ap.add_argument('--out', required=True, help='path without extension')
    ap.add_argument('--preview-dir', default=None)
    ap.add_argument('--tex', type=int, default=1536)
    ap.add_argument('--turn', type=float, default=0.0, help='debug: turret yaw in degrees, render only')
    ap.add_argument('--debug', action='store_true', help='debug: flat part colours, no export')
    ap.add_argument('--tag', default='')
    return ap.parse_args(sys.argv[sys.argv.index('--') + 1:])


def load_static(path):
    """Import GLB evaluated at frame 0 (stowed rest pose), strip all animations/actions, and bake world transforms."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    bpy.context.scene.frame_set(0)
    bpy.context.view_layer.update()
    obs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    for o in obs:
        m = o.matrix_world.copy()
        if o.animation_data:
            o.animation_data_clear()
        o.parent = None
        o.data.transform(m)
        o.matrix_world = Matrix.Identity(4)
    for o in list(bpy.context.scene.objects):
        if o.animation_data:
            o.animation_data_clear()
        if o.type != 'MESH':
            bpy.data.objects.remove(o)
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)
    return obs


def ref_from_verts(pts):
    """Unlinked helper mesh carrying selected pivot-reference vertices [(x, y, z), ...] through to_game."""
    me = bpy.data.meshes.new('_piv_ref')
    me.from_pydata([tuple(p) for p in pts], [], [])
    return bpy.data.objects.new('_piv_ref', me)


def turn_about(obs, p, yaw):
    mat = Matrix.Translation(p) @ Matrix.Rotation(math.radians(yaw), 4, 'Y') @ Matrix.Translation(-p)
    for o in obs:
        o.data.transform(mat)


# ----------------------------------------------------------------------------- recipes

TORNADO_TURRET_NAMES = {'Object_31', 'Object_32', 'Object_35', 'Object_36', 'Object_39'}


def tornado(obs):
    """Model frame: Z up, length along Y, cab at +Y (~7.58 units -> 12.1 m).
    group3_23 children (Object_31 12-tube pack, Object_32 cradle, Object_35/39 lift cylinder, Object_36 rear mount)
    form `turret`; chassis, cab, 8 wheels and retracted jacks form `hull`."""
    by_name = {o.name: o for o in obs}
    turret = [o for o in obs if o.name in TORNADO_TURRET_NAMES]
    hull = [o for o in obs if o.name not in TORNADO_TURRET_NAMES]
    mount = by_name['Object_36']
    mount_pts = [(v.co.x, v.co.y, v.co.z) for v in mount.data.vertices]
    return dict(hull=hull, turret=turret, forward=(0, 1, 0), up=(0, 0, 1), length=12.1,
                max_tris=25000, budgets={}, piv_refs=[ref_from_verts(mount_pts)])


def kamaz(obs):
    """Model frame: Z up, length along Y, cab at -Y (~9.88 units -> 8.0 m). Hull only, ~11.7k tris."""
    return dict(hull=list(obs), turret=[], forward=(0, -1, 0), up=(0, 0, 1), length=8.0,
                max_tris=None, budgets={}, piv_refs=[])


STRYKER_BUDGETS = {
    'Object_5': 5400,    # main hull shell (10026 -> 5400)
    'Object_6': 4000,    # hull fittings & suspension (7367 -> 4000)
    'Object_14': 300,    # M2 MG ammo tray/mount (544 -> 300)
    'Object_15': 250,    # M2 MG detail (436 -> 250)
    'Object_16': 950,    # M2 .50 cal MG receiver/barrel (3897 -> 950)
    'Object_17': 150,    # M2 MG small pin/sight (375 -> 150)
    'Object_21': 420,    # RWS base (674 -> 420)
    'Object_22': 850,    # RWS cradle (1657 -> 850)
    'Object_23': 450,    # RWS optics housing (864 -> 450)
    # Object_28 (4054, slat armour cage) and Object_12 (800, 8 wheels) kept intact
}


def stryker(obs):
    """Model frame: Z up, length along Y, nose at -Y (~3.40 units -> 6.95 m). Hull only, untextured base colours."""
    return dict(hull=list(obs), turret=[], forward=(0, -1, 0), up=(0, 0, 1), length=6.95,
                max_tris=20000, budgets=STRYKER_BUDGETS, piv_refs=[])


# ----------------------------------------------------------------------------- shared helpers for fmtv / hemtt

def srgb_to_lin_rgb(rgb):
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb)


def make_solid_mat(name, srgb, roughness=0.85, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    if hasattr(mat, 'blend_method'):
        mat.blend_method = 'OPAQUE'
    bsdf = mat.node_tree.nodes['Principled BSDF']
    lin = srgb_to_lin_rgb(srgb)
    bsdf.inputs['Base Color'].default_value = (lin[0], lin[1], lin[2], 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Alpha'].default_value = 1.0
    return mat


def make_tex_mat(name, img, roughness=0.85, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes['Principled BSDF']
    tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
    tex.image = img
    mat.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Alpha'].default_value = 1.0
    return mat


def set_flat_uv(ob, uv_name, u, v):
    uvl = ob.data.uv_layers.get(uv_name) or ob.data.uv_layers.new(name=uv_name)
    n = len(uvl.data)
    if n:
        arr = np.empty(n * 2, dtype=np.float32)
        arr[0::2] = u
        arr[1::2] = v
        uvl.data.foreach_set('uv', arr)


def ensure_uv_pair(ob, u=0.5, v=0.5, group_id=0, overwrite_uv0=False):
    """Ensure every object has exactly two UV layers: UVMap (texture) and UV_WG (wheel group id / 64)."""
    if not ob.data.uv_layers:
        uv0 = ob.data.uv_layers.new(name='UVMap')
        set_flat_uv(ob, uv0.name, u, v)
    else:
        ob.data.uv_layers[0].name = 'UVMap'
        if overwrite_uv0:
            set_flat_uv(ob, 'UVMap', u, v)
    while len(ob.data.uv_layers) > 1:
        ob.data.uv_layers.remove(ob.data.uv_layers[-1])
    ob.data.uv_layers.active_index = 0
    ob.data.uv_layers[0].active_render = True
    uv_wg = ob.data.uv_layers.new(name='UV_WG')
    set_flat_uv(ob, uv_wg.name, float(group_id) / 64.0, 0.0)


def clear_custom_normals(ob):
    """Clear imported glTF custom split normals so recalculated outward face normals actually take effect."""
    if ob.data.has_custom_normals:
        bpy.ops.object.select_all(action='DESELECT')
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.mesh.customdata_custom_splitnormals_clear()


def weld_and_recalc_normals(ob, dist=1e-4, smooth=False):
    """Weld coincident split vertices (fixes glTF split-triangle confetti before decimation) and recalculate normals."""
    clear_custom_normals(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    if dist > 0:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = smooth
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def recalc_sharp_normals(ob, angle_deg=35.0, smooth_all=False):
    """Apply smooth shading split cleanly across edges sharper than `angle_deg` (Blender 4+/5+ compatible)."""
    clear_custom_normals(ob)
    if smooth_all:
        ob.data.polygons.foreach_set('use_smooth', [True] * len(ob.data.polygons))
        ob.data.update()
        return
    if angle_deg <= 0:
        ob.data.polygons.foreach_set('use_smooth', [False] * len(ob.data.polygons))
        ob.data.update()
        return
    ob.data.polygons.foreach_set('use_smooth', [True] * len(ob.data.polygons))
    ob.data.update()
    mod = ob.modifiers.new('edge_split', 'EDGE_SPLIT')
    mod.use_edge_angle = True
    mod.split_angle = math.radians(angle_deg)
    mod.use_edge_sharp = True
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=mod.name)


def drop_small_shells(ob, min_dim=0.30, weld_dist=5e-4):
    """Remove tiny disconnected sub-shells (e.g. high-poly bolts/rivets inside bumper or cab meshes)."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    if weld_dist > 0:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld_dist)
    bm.faces.ensure_lookup_table()
    seen = set()
    del_faces = []
    for f in bm.faces:
        if f.index in seen:
            continue
        stack = [f]
        comp = []
        seen.add(f.index)
        while stack:
            cf = stack.pop()
            comp.append(cf)
            for e in cf.edges:
                for nf in e.link_faces:
                    if nf.index not in seen:
                        seen.add(nf.index)
                        stack.append(nf)
        if not comp:
            continue
        xs = [v.co.x for cf in comp for v in cf.verts]
        ys = [v.co.y for cf in comp for v in cf.verts]
        zs = [v.co.z for cf in comp for v in cf.verts]
        if max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)) < min_dim:
            del_faces.extend(comp)
    if del_faces:
        bmesh.ops.delete(bm, geom=del_faces, context='FACES')
        bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def planar_dissolve(ob, angle_deg=3.0, weld_dist=5e-4):
    """Clear imported custom normals and merge coplanar triangles cleanly before any collapse decimation."""
    clear_custom_normals(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    if weld_dist > 0:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld_dist)
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(angle_deg), verts=bm.verts, edges=bm.edges, delimit={'MATERIAL'})
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def ensure_outward_normals_if_closed(ob):
    """For closed manifold shells, enforce positive signed volume (outward normals)."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    is_closed = all(not e.is_boundary for e in bm.edges) and len(bm.faces) > 0
    if is_closed and bm.calc_volume(signed=True) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def separate_welded_components(ob, q=1e-3):
    """Split a mesh into position-welded connected components (handles split UV/normal seams)."""
    me = ob.data
    n_verts = len(me.vertices)
    if n_verts == 0 or len(me.polygons) == 0:
        return [ob]
    pos = np.empty(n_verts * 3, dtype=np.float64)
    me.vertices.foreach_get('co', pos)
    pos = pos.reshape(-1, 3)
    _, inv = np.unique(np.round(pos / q).astype(np.int64), axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    n = int(inv.max()) + 1
    lab = np.arange(n, dtype=np.int64)
    # Build edge pairs from polygons
    a_list, b_list = [], []
    for p in me.polygons:
        vs = p.vertices
        nv = len(vs)
        for k in range(nv):
            a_list.append(inv[vs[k]])
            b_list.append(inv[vs[(k + 1) % nv]])
    a = np.asarray(a_list, dtype=np.int64)
    b = np.asarray(b_list, dtype=np.int64)
    while True:
        low = np.minimum(lab[a], lab[b])
        new = lab.copy()
        np.minimum.at(new, a, low)
        np.minimum.at(new, b, low)
        new = new[new]
        if (new == lab).all():
            break
        lab = new
    poly_lab = np.array([lab[inv[p.vertices[0]]] for p in me.polygons], dtype=np.int64)
    uniq = np.unique(poly_lab)
    if len(uniq) <= 1:
        return [ob]

    out_obs = []
    # Keep first component on a clean copy, extract each component via bmesh
    bm_src = bmesh.new()
    bm_src.from_mesh(me)
    bm_src.faces.ensure_lookup_table()
    # Map polygon index -> label (same order as me.polygons)
    for idx_u, lbl in enumerate(uniq):
        keep_faces = {i for i, pl in enumerate(poly_lab) if pl == lbl}
        bm = bm_src.copy()
        bm.faces.ensure_lookup_table()
        del_faces = [f for i, f in enumerate(bm.faces) if i not in keep_faces]
        bmesh.ops.delete(bm, geom=del_faces, context='FACES')
        new_me = bpy.data.meshes.new(f'{ob.name}_c{idx_u}')
        bm.to_mesh(new_me)
        bm.free()
        for mat in me.materials:
            new_me.materials.append(mat)
        new_ob = bpy.data.objects.new(f'{ob.name}_c{idx_u}', new_me)
        bpy.context.scene.collection.objects.link(new_ob)
        out_obs.append(new_ob)
    bm_src.free()
    sv.remove(ob)
    bpy.data.meshes.remove(me)
    return out_obs


def obj_bounds_np(ob):
    pos = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get('co', pos)
    pos = pos.reshape(-1, 3)
    return pos.min(axis=0), pos.max(axis=0)


def img_to_rgba(img):
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    return px.reshape(h, w, 4)


def resize_nearest_or_bilinear(arr, tw, th):
    sh, sw, c = arr.shape
    if (sw, sh) == (tw, th):
        return arr.copy()
    ys = np.linspace(0, sh - 1, th)
    xs = np.linspace(0, sw - 1, tw)
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    y1 = np.minimum(y0 + 1, sh - 1)
    x1 = np.minimum(x0 + 1, sw - 1)
    fy = (ys - y0)[:, None, None]
    fx = (xs - x0)[None, :, None]
    return (
        arr[y0[:, None], x0[None, :]] * (1 - fy) * (1 - fx)
        + arr[y0[:, None], x1[None, :]] * (1 - fy) * fx
        + arr[y1[:, None], x0[None, :]] * fy * (1 - fx)
        + arr[y1[:, None], x1[None, :]] * fy * fx
    )


def build_image_rgba(name, rgba, colorspace='sRGB'):
    h, w, _ = rgba.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=True)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(np.clip(rgba, 0.0, 1.0).astype(np.float32).ravel())
    img.update()
    img.pack()
    return img


def export_png(path, obs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=False,
                              export_apply=True, export_draco_mesh_compression_enable=False,
                              export_attributes=False, export_image_format='AUTO')


_GLTF_TYPES = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_GLTF_WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def inject_wheel_anim_glb(glb_path, sidecar_path, groups):
    """Read temporary TEXCOORD_1 (wheel group id / 64), replace with _ANIM (VEC4 UNSIGNED_BYTE, unnormalized),
    remove TEXCOORD_1, repack BIN chunk cleanly, and write `anim` into the sidecar JSON."""
    raw = open(glb_path, 'rb').read()
    jlen = struct.unpack('<I', raw[12:16])[0]
    doc = json.loads(raw[20:20 + jlen])
    blob = raw[28 + jlen:]

    def read_acc(idx):
        a = doc['accessors'][idx]
        v = doc['bufferViews'][a['bufferView']]
        dt = np.dtype(_GLTF_TYPES[a['componentType']])
        w = _GLTF_WIDTH[a['type']]
        step = v.get('byteStride') or dt.itemsize * w
        at = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        return np.ndarray((a['count'], w), dt, blob, at, (step, dt.itemsize)).copy()

    out_blob = bytearray(blob)

    def put_bv(b, target=None):
        while len(out_blob) % 4:
            out_blob.append(0)
        bv = {'buffer': 0, 'byteOffset': len(out_blob), 'byteLength': len(b)}
        if target is not None:
            bv['target'] = target
        out_blob.extend(b)
        doc['bufferViews'].append(bv)
        return len(doc['bufferViews']) - 1

    hull_node = next(nd for nd in doc['nodes'] if nd.get('name') == 'hull')
    # Enforce unit scale on hull node
    if 'scale' in hull_node:
        assert all(abs(s - 1.0) < 1e-4 for s in hull_node['scale']), f"unexpected hull scale {hull_node['scale']}"
    prims = doc['meshes'][hull_node['mesh']]['primitives']
    tagged_verts = 0
    seen_groups = set()
    for p in prims:
        attrs = p['attributes']
        if 'TEXCOORD_1' not in attrs:
            raise SystemExit(f'{glb_path}: missing temporary TEXCOORD_1 for wheel tagging')
        wg = read_acc(attrs['TEXCOORD_1'])[:, 0]
        gids = np.rint(wg * 64.0).astype(np.int32)
        anim = np.zeros((len(gids), 4), dtype=np.uint8)
        mv = gids > 0
        anim[mv, 0] = 1
        anim[mv, 1] = (gids[mv] - 1).astype(np.uint8)
        tagged_verts += int(mv.sum())
        seen_groups.update(int(g) for g in np.unique(gids[mv]))
        bv = put_bv(np.ascontiguousarray(anim).tobytes(), 34962)
        doc['accessors'].append({'bufferView': bv, 'componentType': 5121, 'count': len(anim), 'type': 'VEC4'})
        attrs['_ANIM'] = len(doc['accessors']) - 1
        del attrs['TEXCOORD_1']

    assert len(seen_groups) == len(groups), f'expected {len(groups)} wheel groups, saw {sorted(seen_groups)}'
    print(f'_ANIM injected: {len(groups)} wheels, {tagged_verts} moving vertices, {len(prims)} primitives')

    # Drop unused accessors and bufferViews
    used_acc = set()
    for m in doc['meshes']:
        for p in m['primitives']:
            used_acc.update(p['attributes'].values())
            if 'indices' in p:
                used_acc.add(p['indices'])
    kept_acc = sorted(used_acc)
    acc_map = {old: new for new, old in enumerate(kept_acc)}
    doc['accessors'] = [doc['accessors'][i] for i in kept_acc]
    for m in doc['meshes']:
        for p in m['primitives']:
            p['attributes'] = {k: acc_map[i] for k, i in p['attributes'].items()}
            if 'indices' in p:
                p['indices'] = acc_map[p['indices']]
    used_bvs = sorted(
        {a['bufferView'] for a in doc['accessors']}
        | {im['bufferView'] for im in doc.get('images', []) if 'bufferView' in im}
    )
    packed = bytearray()
    new_bvs = []
    bv_map = {}
    for idx_new, old in enumerate(used_bvs):
        bv = dict(doc['bufferViews'][old])
        while len(packed) % 4:
            packed.append(0)
        at = bv.get('byteOffset', 0)
        bv['byteOffset'] = len(packed)
        packed.extend(out_blob[at:at + bv['byteLength']])
        new_bvs.append(bv)
        bv_map[old] = idx_new
    for a in doc['accessors']:
        a['bufferView'] = bv_map[a['bufferView']]
    for im in doc.get('images', []):
        if 'bufferView' in im:
            im['bufferView'] = bv_map[im['bufferView']]
    doc['bufferViews'] = new_bvs
    while len(packed) % 4:
        packed.append(0)
    doc['buffers'][0]['byteLength'] = len(packed)

    head = json.dumps(doc, separators=(',', ':')).encode('utf-8')
    head += b' ' * (-len(head) % 4)
    with open(glb_path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(packed)))
        f.write(struct.pack('<I4s', len(head), b'JSON') + head)
        f.write(struct.pack('<I4s', len(packed), b'BIN\0') + packed)

    side = json.load(open(sidecar_path, encoding='utf-8'))
    side['anim'] = {
        'wheels': len(groups),
        'ramp': False,
        'tracks': False,
        'axis': 'x',
        'groups': [[round(float(v), 4) for v in g] for g in groups],
    }
    json.dump(side, open(sidecar_path, 'w', encoding='utf-8'), indent=1)


# ----------------------------------------------------------------------------- fmtv recipe

# Each wheel/rim/spare in the Sketchfab GLTF is split across two objects at the 65535-vertex limit.
FMTV_TIRE_GROUPS = [
    ('Object_611', 'Object_612'),
    ('Object_618', 'Object_619'),
    ('Object_621', 'Object_622'),
    ('Object_624', 'Object_625'),
    ('Object_627', 'Object_628'),
    ('Object_630', 'Object_631'),
]
FMTV_RIM_GROUPS = [
    ('Object_653', 'Object_654'),
    ('Object_648', 'Object_649'),
    ('Object_656', 'Object_657'),
    ('Object_640', 'Object_641'),
    ('Object_635', 'Object_636'),
    ('Object_659', 'Object_660'),
]
FMTV_SPARE_TIRE = ('Object_602', 'Object_603')
FMTV_SPARE_RIM = ('Object_645', 'Object_646')
FMTV_FRONT_LENS_L = ('Object_748', 'Object_749')
FMTV_FRONT_LENS_R = ('Object_761', 'Object_762')
FMTV_FRONT_BEZEL_L = 'Object_744'
FMTV_FRONT_BEZEL_R = 'Object_759'
FMTV_FRONT_HOUSING_L = 'Object_678'
FMTV_FRONT_HOUSING_R = 'Object_676'
FMTV_FRONT_OUTER_L = 'Object_702'
FMTV_FRONT_OUTER_R = 'Object_696'
FMTV_FRONT_LIGHTS = {
    FMTV_FRONT_BEZEL_L, FMTV_FRONT_BEZEL_R,
    FMTV_FRONT_HOUSING_L, FMTV_FRONT_HOUSING_R,
    FMTV_FRONT_OUTER_L, FMTV_FRONT_OUTER_R,
}
FMTV_REAR_LIGHTS = {'Object_694', 'Object_698'}
FMTV_AXLES = {'Object_474', 'Object_472', 'Object_476'}
FMTV_BED_WALLS = {'Object_882', 'Object_884', 'Object_914', 'Object_916', 'Object_918'}
FMTV_BED_FRAME = {'Object_508', 'Object_510', 'Object_876'}
FMTV_CHASSIS_RAILS = {'Object_128', 'Object_484', 'Object_486', 'Object_566'}
FMTV_MUDFLAPS = {'Object_46', 'Object_144'}
FMTV_REAR_PLATES = {'Object_514', 'Object_490', 'Object_492', 'Object_494'}
FMTV_REAR_BRACKETS = {'Object_520', 'Object_522'}
FMTV_BEHIND_CAB = {
    'Object_92': None,   # box in front of fuel tank (60 orig)
    'Object_142': None,  # right-side deck/step box behind cab (196 orig)
    'Object_516': 300,   # cross deck behind cab
    'Object_633': 180,   # cross bulkhead behind cab
    'Object_908': 560,   # spare wheel carrier cradle
    'Object_674': 360,   # spare wheel carrier arm/frame
    'Object_958': 180,   # spare wheel top clamp
    'Object_426': 140,   # spare wheel rail
    'Object_428': 140,   # spare wheel rail
    'Object_956': 360,   # left-side behind-cab deck/equipment box
    'Object_688': 200,   # left-side step/box behind cab
    'Object_662': 120,   # behind-cab side rail
    'Object_664': 120,   # behind-cab side rail
}
FMTV_CAB_SHELL = 'Object_478'
FMTV_CAB_GLASS = 'Object_926'
FMTV_BUMPER = 'Object_966'
FMTV_BUMPER_INNER = 'Object_518'
FMTV_SNORKEL = 'Object_722'
FMTV_SIDE_TANKS = {'Object_90': 950, 'Object_643': 380, 'Object_651': 300}

# Palette mapping: (col, row) in 4x4 grid of 32x32 cells (128x128 PNG) -> sRGB colour
FMTV_PALETTE_CELLS = {
    'olive':     (0, 0, (0.31, 0.36, 0.19)),  # NATO olive drab (~#4f5c30)
    'olive_dk':  (1, 0, (0.24, 0.28, 0.15)),  # chassis / shaded green
    'exhaust':   (2, 0, (0.36, 0.30, 0.23)),  # snorkel / exhaust stack
    'tan_trim':  (3, 0, (0.43, 0.41, 0.32)),  # straps / trim
    'headlight': (0, 1, (0.85, 0.84, 0.76)),  # headlight lens
    'dark_trim': (1, 1, (0.16, 0.17, 0.16)),  # mudflaps / rubber trim
    'slate':     (2, 1, (0.23, 0.24, 0.22)),  # grille / dark metal
    'amber':     (3, 1, (0.65, 0.48, 0.16)),  # marker lamps / reflectors
    'steel':     (0, 2, (0.55, 0.57, 0.54)),  # mirrors / light metal
}


def fmtv_palette_key(mat_name):
    if mat_name.startswith(('Material__25', 'wire_085107047')):
        return 'olive'
    if mat_name == 'Material__54.001':
        return 'exhaust'
    if mat_name in ('Material__32.001', 'wire_165158150.001'):
        return 'tan_trim'
    if mat_name in ('Material__67.001', 'wire_178191178.001'):
        return 'headlight'
    if mat_name in ('Material__47.001', 'wire_064064064.001'):
        return 'dark_trim'
    if mat_name in ('Material__36.001', 'Material__34.001'):
        return 'slate'
    if mat_name == 'Material__72.001':
        return 'amber'
    if mat_name in ('Material__71.001', 'Material__74.001', 'wire_202209238.001'):
        return 'steel'
    return 'olive'


def build_fmtv_palette_image():
    cell, grid = 32, 4
    sz = cell * grid
    rgba = np.ones((sz, sz, 4), dtype=np.float32)
    rgba[..., :3] = np.array(FMTV_PALETTE_CELLS['olive'][2], dtype=np.float32)
    for _, (cx, cy, col) in FMTV_PALETTE_CELLS.items():
        x0, y0 = cx * cell, cy * cell
        rgba[y0:y0 + cell, x0:x0 + cell, :3] = col
    return build_image_rgba('fmtv_palette', rgba, colorspace='sRGB')


def fmtv_vg_decimate(ob, weights, target_tris, factor=1.0):
    """Apply collapse DECIMATE weighted by per-vertex collapse preference (higher weight collapses first)."""
    t = sv.tris(ob)
    if t <= target_tris:
        return
    vg = ob.vertex_groups.new(name='_fmtv_col')
    vg_name = vg.name
    for vi, w in enumerate(weights):
        if w > 0.0:
            vg.add([vi], float(w), 'REPLACE')
    mod = ob.modifiers.new('decimate', 'DECIMATE')
    mod.ratio = max(0.002, target_tris / t)
    mod.use_collapse_triangulate = True
    mod.vertex_group = vg_name
    mod.vertex_group_factor = factor
    mod.invert_vertex_group = False
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=mod.name)
    vg_ref = ob.vertex_groups.get(vg_name)
    if vg_ref is not None:
        ob.vertex_groups.remove(vg_ref)


def fmtv_build_tire_template(src_ob, center, target_tris=1050):
    """Simplify one tire with gentle vertex weighting so outer tread and inner bead both stay round."""
    me = src_ob.data.copy()
    ob = bpy.data.objects.new('_fmtv_tire_tpl', me)
    bpy.context.scene.collection.objects.link(ob)
    clear_custom_normals(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=5e-4)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()

    # Single soft-weighted collapse: trims dense tread lugs while preserving smooth circular sidewall and bead
    pts = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get('co', pts)
    pts = pts.reshape(-1, 3)
    r = np.hypot(pts[:, 0] - center[0], pts[:, 2] - center[2])
    w = np.where(r > 2.30, 1.0, np.where(r > 1.38, 0.50, 0.35))
    fmtv_vg_decimate(ob, w, target_tris, factor=0.6)

    ensure_outward_normals_if_closed(ob)
    return ob


def fmtv_extract_hubcap(axle_ob, wheel_center, target_tris=240):
    """Extract the right-side (dy < -0.40, r < 0.74) hubcap from an axle mesh and cap any tiny axle bore."""
    bm = bmesh.new()
    bm.from_mesh(axle_ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=5e-4)
    del_faces = []
    for f in bm.faces:
        keep = all(
            (v.co.y - wheel_center[1]) < -0.40
            and math.hypot(v.co.x - wheel_center[0], v.co.z - wheel_center[2]) < 0.74
            for v in f.verts
        )
        if not keep:
            del_faces.append(f)
    bmesh.ops.delete(bm, geom=del_faces, context='FACES')
    # Cap any small open inner bore (r < 0.28) strictly using existing boundary vertices
    inner_bnd = [
        e for e in bm.edges
        if e.is_boundary and all(math.hypot(v.co.x - wheel_center[0], v.co.z - wheel_center[2]) < 0.28 for v in e.verts)
    ]
    if inner_bnd:
        bmesh.ops.contextual_create(bm, geom=inner_bnd)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('_fmtv_hub_tpl')
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new('_fmtv_hub_tpl', me)
    bpy.context.scene.collection.objects.link(ob)

    # Collapse tiny protruding lug/bolt ripples first, keeping the round cap silhouette
    pts = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get('co', pts)
    pts = pts.reshape(-1, 3)
    r = np.hypot(pts[:, 0] - wheel_center[0], pts[:, 2] - wheel_center[2])
    dy = pts[:, 1] - wheel_center[1]
    w = np.where((r > 0.44) & (r < 0.68) & (dy > -0.78), 1.0, 0.20)
    fmtv_vg_decimate(ob, w, target_tris, factor=1.0)
    return ob


def fmtv_build_rim_template(src_rim, hub_ob, center, rim_tris=900, name='_fmtv_rim_tpl', hub_center=None):
    """Simplify one rim cleanly (collapsing bolt bumps before the round lip/disc) and join its hubcap."""
    me = src_rim.data.copy()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    clear_custom_normals(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=5e-4)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()

    # Pass 1: collapse the protruding bolt/rivet bumps (0.58 < r < 1.19, dy < -0.56) flat into the disc
    pts = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get('co', pts)
    pts = pts.reshape(-1, 3)
    r = np.hypot(pts[:, 0] - center[0], pts[:, 2] - center[2])
    dy = pts[:, 1] - center[1]
    w1 = np.where((r > 0.58) & (r < 1.19) & (dy < -0.562), 1.0, 0.0)
    fmtv_vg_decimate(ob, w1, max(rim_tris * 3, 4500), factor=1.0)

    # Pass 2: gentle collapse favouring the flat inner ring while preserving the >=24-sided outer lip & inner bore
    pts = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get('co', pts)
    pts = pts.reshape(-1, 3)
    r = np.hypot(pts[:, 0] - center[0], pts[:, 2] - center[2])
    w2 = np.where((r > 0.58) & (r < 1.20), 1.0, 0.12)
    fmtv_vg_decimate(ob, w2, rim_tris, factor=1.0)

    # Seal the source rim's tiny valve-stem through-hole strictly using existing vertices (zero holes through disc)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=5e-4)
    hole_verts = [
        v for v in bm.verts
        if math.hypot(v.co.x - (center[0] + 0.43), v.co.z - (center[2] - 0.85)) < 0.12
        and center[1] - 0.45 < v.co.y < center[1] - 0.28
    ]
    if len(hole_verts) >= 3:
        mean_co = sum((v.co for v in hole_verts), Vector()) / len(hole_verts)
        bmesh.ops.pointmerge(bm, verts=hole_verts, merge_co=mean_co)
        bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()

    ensure_outward_normals_if_closed(ob)
    if hub_ob is not None:
        hub_copy = bpy.data.objects.new('_hub_tmp', hub_ob.data.copy())
        bpy.context.scene.collection.objects.link(hub_copy)
        if hub_center is not None:
            hub_copy.data.transform(Matrix.Translation(Vector(tuple(center)) - Vector(tuple(hub_center))))
        ob = sv.join([ob, hub_copy], name)
    return ob


def fmtv_place_copy(tpl_ob, src_center, dst_center, rot_mat, out_name, mat, uv_xy=(0.5, 0.5), group_id=0):
    me = tpl_ob.data.copy()
    me.name = out_name
    ob = bpy.data.objects.new(out_name, me)
    bpy.context.scene.collection.objects.link(ob)
    xf = (
        Matrix.Translation(Vector((float(dst_center[0]), float(dst_center[1]), float(dst_center[2]))))
        @ rot_mat
        @ Matrix.Translation(-Vector((float(src_center[0]), float(src_center[1]), float(src_center[2]))))
    )
    ob.data.transform(xf)
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    ensure_uv_pair(ob, uv_xy[0], uv_xy[1], group_id, overwrite_uv0=True)
    return ob


def fmtv_clean_bumper(ob):
    """Keep only the main bumper beam and skid plate frame from Object_966; drop bolts, hooks, and tiny bars."""
    clear_custom_normals(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=5e-4)
    bm.faces.ensure_lookup_table()
    seen = set()
    del_faces = []
    for f in bm.faces:
        if f.index in seen:
            continue
        st = [f]
        comp = []
        seen.add(f.index)
        while st:
            cf = st.pop()
            comp.append(cf)
            for e in cf.edges:
                for nf in e.link_faces:
                    if nf.index not in seen:
                        seen.add(nf.index)
                        st.append(nf)
        xs = [v.co.x for cf in comp for v in cf.verts]
        ys = [v.co.y for cf in comp for v in cf.verts]
        zs = [v.co.z for cf in comp for v in cf.verts]
        md = max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))
        if md < 2.0:
            del_faces.extend(comp)
    if del_faces:
        bmesh.ops.delete(bm, geom=del_faces, context='FACES')
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(10.0), verts=bm.verts, edges=bm.edges, delimit={'MATERIAL'})
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def fmtv_clean_axle_center(ob, wheel_y_min=-3.8, wheel_y_max=3.8):
    """Drop outer hubcap ends from an axle mesh (they are joined to the spinning wheels) and return middle tube."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=5e-4)
    del_faces = [f for f in bm.faces if any(v.co.y < wheel_y_min or v.co.y > wheel_y_max for v in f.verts)]
    if del_faces:
        bmesh.ops.delete(bm, geom=del_faces, context='FACES')
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(8.0), verts=bm.verts, edges=bm.edges)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def fmtv(obs):
    """Source: Z up, length along X, cab at +X (~34.85 units -> 6.95 m).
    The Sketchfab export has a whole-truck yaw of -0.308 deg and a 0.204 deg nose-down pitch."""
    by_name = {o.name: o for o in obs}

    # 1. Join the 65k-vertex-split pairs for every ground tire, rim, spare wheel, and front headlight lenses
    def join_pair(names, out_name):
        parts = [by_name[n] for n in names if n in by_name]
        assert parts, f'missing FMTV parts {names}'
        return sv.join(parts, out_name)

    tire_obs = [join_pair(pair, f'fmtv_tire_{i}') for i, pair in enumerate(FMTV_TIRE_GROUPS, start=1)]
    rim_obs = [join_pair(pair, f'fmtv_rim_{i}') for i, pair in enumerate(FMTV_RIM_GROUPS, start=1)]
    spare_tire = join_pair(FMTV_SPARE_TIRE, 'fmtv_spare_tire')
    spare_rim = join_pair(FMTV_SPARE_RIM, 'fmtv_spare_rim')
    lens_l = join_pair(FMTV_FRONT_LENS_L, 'fmtv_lens_l')
    lens_r = join_pair(FMTV_FRONT_LENS_R, 'fmtv_lens_r')
    by_name = {o.name: o for o in bpy.context.scene.objects if o.type == 'MESH'}

    # 2. Straighten the whole-truck yaw (-0.308 deg around Z) and tiny nose-down pitch (0.204 deg around Y)
    #    measured directly from the undecimated tire bounding boxes so left/right pairs share exact Z and Y.
    t_centers = []
    for t in tire_obs:
        tlo, thi = obj_bounds_np(t)
        t_centers.append((tlo + thi) / 2)
    t_centers = np.array(t_centers)
    left_idx = [i for i in range(6) if t_centers[i, 1] > 0]
    right_idx = [i for i in range(6) if t_centers[i, 1] < 0]
    yaw_samples = []
    for li in left_idx:
        ri = min(right_idx, key=lambda j: abs(t_centers[li, 0] - t_centers[j, 0]))
        dx = float(t_centers[li, 0] - t_centers[ri, 0])
        dy = float(t_centers[li, 1] - t_centers[ri, 1])
        yaw_samples.append(math.atan2(dx, dy))
    yaw_err = float(np.mean(yaw_samples))
    front_c = t_centers[t_centers[:, 0] > -10.0].mean(axis=0)
    rear_c = t_centers[t_centers[:, 0] < -24.0].mean(axis=0)
    pitch_err = math.atan2(float(front_c[2] - rear_c[2]), float(front_c[0] - rear_c[0]))
    straighten = Matrix.Rotation(yaw_err, 4, 'Z') @ Matrix.Rotation(pitch_err, 4, 'Y')
    for o in bpy.context.scene.objects:
        if o.type == 'MESH':
            o.data.transform(straighten)
    print(f'FMTV straightened whole truck: yaw={math.degrees(yaw_err):.4f} deg, pitch={math.degrees(pitch_err):.4f} deg')

    # Pair ground tires and rims by nearest bounding-box centre and record exact undecimated wheel centres
    wheel_pairs = []
    used_rims = set()
    for t in tire_obs:
        tlo, thi = obj_bounds_np(t)
        tc = (tlo + thi) / 2
        best_r, best_d = None, 1e9
        for r in rim_obs:
            if r.name in used_rims:
                continue
            rlo, rhi = obj_bounds_np(r)
            rc = (rlo + rhi) / 2
            d = float(np.linalg.norm(tc - rc))
            if d < best_d:
                best_d, best_r = d, r
        assert best_r is not None and best_d < 0.5, f'unpaired tire {t.name} (d={best_d})'
        used_rims.add(best_r.name)
        wheel_pairs.append((t, best_r, tc))

    # 3. Build 3 materials: body (palette PNG), rubber (matte dark), glass (opaque dark)
    pal_img = build_fmtv_palette_image()
    mat_body = make_tex_mat('fmtv_body', pal_img, roughness=0.85, metallic=0.0)
    mat_rubber = make_solid_mat('fmtv_rubber', (0.14, 0.15, 0.14), roughness=0.95, metallic=0.0)
    mat_glass = make_solid_mat('fmtv_glass', (0.11, 0.14, 0.17), roughness=0.15, metallic=0.1)

    olive_cx, olive_cy, _ = FMTV_PALETTE_CELLS['olive']
    olive_uv = ((olive_cx + 0.5) / 4.0, (olive_cy + 0.5) / 4.0)

    # 4. Build one clean tire template, one front rim+hubcap template, one rear rim+hubcap template,
    #    and place them at every exact wheel centre (plus the spare wheel).
    front_right_idx = next(i for i, (_, _, c) in enumerate(wheel_pairs) if c[0] > -10.0 and c[1] < 0.0)
    rear_right_idx = next(i for i, (_, _, c) in enumerate(wheel_pairs) if -24.0 < c[0] < -18.0 and c[1] < 0.0)
    fr_tire, fr_rim, fr_c = wheel_pairs[front_right_idx]
    _, _, rr_c = wheel_pairs[rear_right_idx]
    sp_lo, sp_hi = obj_bounds_np(spare_tire)
    sp_c = (sp_lo + sp_hi) / 2

    tire_tpl = fmtv_build_tire_template(fr_tire, fr_c, target_tris=1050)
    front_hub_tpl = fmtv_extract_hubcap(by_name['Object_474'], fr_c, target_tris=220)
    rear_hub_tpl = fmtv_extract_hubcap(by_name['Object_472'], rr_c, target_tris=220)
    front_rim_tpl = fmtv_build_rim_template(fr_rim, front_hub_tpl, fr_c, rim_tris=900, name='_fmtv_frim_tpl', hub_center=fr_c)
    rear_rim_tpl = fmtv_build_rim_template(fr_rim, rear_hub_tpl, fr_c, rim_tris=900, name='_fmtv_rrim_tpl', hub_center=rr_c)
    spare_rim_tpl = fmtv_build_rim_template(fr_rim, None, fr_c, rim_tris=550, name='_fmtv_srim_tpl')
    print(f'FMTV templates: tire={sv.tris(tire_tpl)} frim={sv.tris(front_rim_tpl)} rrim={sv.tris(rear_rim_tpl)} srim={sv.tris(spare_rim_tpl)}')

    wheel_refs = []
    wheel_obs_out = []
    sharp_angle = {}
    rot_id = Matrix.Identity(4)
    rot_flip = Matrix.Rotation(math.pi, 4, 'Z')
    rot_spare = Matrix.Rotation(math.pi / 2, 4, 'Z')

    for gi, (t_ob, _, wc) in enumerate(wheel_pairs, start=1):
        tlo, thi = obj_bounds_np(t_ob)
        ref = bpy.data.meshes.new(f'_wheel_ref_{gi}')
        ref.from_pydata([(float(tlo[0]), float(tlo[1]), float(tlo[2])), (float(thi[0]), float(thi[1]), float(thi[2]))], [], [])
        wheel_refs.append(bpy.data.objects.new(f'_wheel_ref_{gi}', ref))

        is_left = wc[1] > 0.0
        is_front = wc[0] > -10.0
        rot = rot_flip if is_left else rot_id
        nt = fmtv_place_copy(tire_tpl, fr_c, wc, rot, f'fmtv_wtire_{gi}', mat_rubber, (0.5, 0.5), gi)
        nr = fmtv_place_copy(
            front_rim_tpl if is_front else rear_rim_tpl,
            fr_c,
            wc, rot, f'fmtv_wrim_{gi}', mat_body, olive_uv, gi,
        )
        sharp_angle[nt.name] = 75.0
        sharp_angle[nr.name] = 48.0
        wheel_obs_out.extend([nt, nr])

    # Spare wheel (static, group_id=0)
    sp_t = fmtv_place_copy(tire_tpl, fr_c, sp_c, rot_spare, 'fmtv_ws_tire', mat_rubber, (0.5, 0.5), 0)
    sp_r = fmtv_place_copy(spare_rim_tpl, fr_c, sp_c, rot_spare, 'fmtv_ws_rim', mat_body, olive_uv, 0)
    sharp_angle[sp_t.name] = 75.0
    sharp_angle[sp_r.name] = 48.0
    wheel_obs_out.extend([sp_t, sp_r])

    # Remove original raw wheels, spare, and temporary templates
    for ob_tmp in (tire_tpl, front_hub_tpl, rear_hub_tpl, front_rim_tpl, rear_rim_tpl, spare_rim_tpl):
        me_tmp = ob_tmp.data
        sv.remove(ob_tmp)
        bpy.data.meshes.remove(me_tmp)
    for t_ob, r_ob, _ in wheel_pairs:
        sv.remove(t_ob)
        sv.remove(r_ob)
    sv.remove(spare_tire)
    sv.remove(spare_rim)

    # 5. Explicitly select readable structural parts to keep — NO 16- or 28-triangle slivers anywhere
    explicit_keep = (
        {FMTV_CAB_SHELL, FMTV_CAB_GLASS, FMTV_BUMPER, FMTV_BUMPER_INNER, FMTV_SNORKEL}
        | FMTV_BED_WALLS | FMTV_BED_FRAME | FMTV_CHASSIS_RAILS
        | FMTV_MUDFLAPS | FMTV_REAR_PLATES | FMTV_REAR_BRACKETS
        | FMTV_FRONT_LIGHTS | {lens_l.name, lens_r.name}
        | FMTV_REAR_LIGHTS | FMTV_AXLES
        | set(FMTV_SIDE_TANKS.keys()) | set(FMTV_BEHIND_CAB.keys())
    )
    keep = list(wheel_obs_out)
    dropped_cnt, dropped_tris = 0, 0
    for o in list(bpy.context.scene.objects):
        if o.type != 'MESH' or o in wheel_obs_out:
            continue
        if o.name not in explicit_keep:
            dropped_cnt += 1
            dropped_tris += sv.tris(o)
            sv.remove(o)
            continue
        keep.append(o)
    print(f'FMTV dropped {dropped_cnt} clutter objects ({dropped_tris} tris); kept {len(keep)} objects')

    # 6. Per-part cleanup, planar dissolve, decimation budgets, and normal rules
    budgets = {}
    for o in keep:
        if o in wheel_obs_out:
            continue
        mn = o.data.materials[0].name if o.data.materials and o.data.materials[0] else ''

        if o.name == FMTV_BUMPER:
            fmtv_clean_bumper(o)
            budgets[o.name] = None
            sharp_angle[o.name] = 35.0
        elif o.name == FMTV_BUMPER_INNER:
            planar_dissolve(o, angle_deg=3.0, weld_dist=5e-4)
            budgets[o.name] = 320
            sharp_angle[o.name] = 35.0
        elif o.name == FMTV_CAB_SHELL:
            planar_dissolve(o, angle_deg=2.5, weld_dist=5e-4)
            budgets[o.name] = 2400
            sharp_angle[o.name] = 35.0
        elif o.name in (lens_l.name, lens_r.name):
            planar_dissolve(o, angle_deg=6.0, weld_dist=5e-4)
            budgets[o.name] = 72
            sharp_angle[o.name] = 55.0
        elif o.name in (FMTV_FRONT_BEZEL_L, FMTV_FRONT_BEZEL_R):
            planar_dissolve(o, angle_deg=6.0, weld_dist=5e-4)
            budgets[o.name] = 72
            sharp_angle[o.name] = 55.0
        elif o.name in (FMTV_FRONT_HOUSING_L, FMTV_FRONT_HOUSING_R):
            planar_dissolve(o, angle_deg=6.0, weld_dist=5e-4)
            budgets[o.name] = 96
            sharp_angle[o.name] = 45.0
        elif o.name in (FMTV_FRONT_OUTER_L, FMTV_FRONT_OUTER_R):
            planar_dissolve(o, angle_deg=6.0, weld_dist=5e-4)
            budgets[o.name] = 110
            sharp_angle[o.name] = 45.0
        elif o.name in FMTV_REAR_LIGHTS:
            planar_dissolve(o, angle_deg=15.0, weld_dist=5e-4)
            budgets[o.name] = 420
            sharp_angle[o.name] = 60.0
        elif o.name in FMTV_AXLES:
            fmtv_clean_axle_center(o)
            budgets[o.name] = 180
            sharp_angle[o.name] = 40.0
        elif o.name == FMTV_SNORKEL:
            planar_dissolve(o, angle_deg=5.0, weld_dist=5e-4)
            budgets[o.name] = 350
            sharp_angle[o.name] = 50.0
        elif o.name == FMTV_CAB_GLASS:
            weld_and_recalc_normals(o, dist=5e-4, smooth=False)
            budgets[o.name] = None
            sharp_angle[o.name] = 0.0
        elif o.name == 'Object_914':  # rear tailgate
            planar_dissolve(o, angle_deg=2.0, weld_dist=5e-4)
            budgets[o.name] = 680
            sharp_angle[o.name] = 0.0
        elif o.name in FMTV_BED_WALLS:
            planar_dissolve(o, angle_deg=2.0, weld_dist=5e-4)
            budgets[o.name] = 520
            sharp_angle[o.name] = 0.0
        elif o.name == 'Object_508':  # bed front headboard
            planar_dissolve(o, angle_deg=2.0, weld_dist=5e-4)
            budgets[o.name] = 480
            sharp_angle[o.name] = 0.0
        elif o.name == 'Object_510':  # bed rear frame / corner posts
            planar_dissolve(o, angle_deg=2.0, weld_dist=5e-4)
            budgets[o.name] = 420
            sharp_angle[o.name] = 0.0
        elif o.name == 'Object_876':  # cargo bed floor & frame rails
            planar_dissolve(o, angle_deg=2.0, weld_dist=5e-4)
            budgets[o.name] = 450
            sharp_angle[o.name] = 0.0
        elif o.name in FMTV_CHASSIS_RAILS:
            planar_dissolve(o, angle_deg=3.0, weld_dist=5e-4)
            budgets[o.name] = None
            sharp_angle[o.name] = 35.0
        elif o.name in FMTV_MUDFLAPS:
            weld_and_recalc_normals(o, dist=5e-4, smooth=False)
            budgets[o.name] = None
            sharp_angle[o.name] = 0.0
        elif o.name in FMTV_REAR_PLATES:
            planar_dissolve(o, angle_deg=3.0, weld_dist=5e-4)
            budgets[o.name] = None if o.name != 'Object_514' else 600
            sharp_angle[o.name] = 0.0
        elif o.name in FMTV_REAR_BRACKETS:
            planar_dissolve(o, angle_deg=3.0, weld_dist=5e-4)
            budgets[o.name] = 220
            sharp_angle[o.name] = 35.0
        elif o.name in FMTV_SIDE_TANKS:
            planar_dissolve(o, angle_deg=2.0, weld_dist=5e-4)
            budgets[o.name] = FMTV_SIDE_TANKS[o.name]
            sharp_angle[o.name] = 38.0
        elif o.name in FMTV_BEHIND_CAB:
            planar_dissolve(o, angle_deg=3.0, weld_dist=5e-4)
            budgets[o.name] = FMTV_BEHIND_CAB[o.name]
            sharp_angle[o.name] = 0.0 if o.name in ('Object_92', 'Object_142') else 38.0

        # Assign target material and force flat palette UVs
        if mn == 'object_2.003' or o.name == FMTV_CAB_GLASS:
            o.data.materials.clear()
            o.data.materials.append(mat_glass)
            ensure_uv_pair(o, 0.5, 0.5, 0, overwrite_uv0=True)
        elif mn == 'Material__33.001':
            o.data.materials.clear()
            o.data.materials.append(mat_rubber)
            ensure_uv_pair(o, 0.5, 0.5, 0, overwrite_uv0=True)
        else:
            pk = fmtv_palette_key(mn)
            cx, cy, _ = FMTV_PALETTE_CELLS[pk]
            u, v = (cx + 0.5) / 4.0, (cy + 0.5) / 4.0
            o.data.materials.clear()
            o.data.materials.append(mat_body)
            ensure_uv_pair(o, u, v, 0, overwrite_uv0=True)

    # Decimate each non-wheel object individually BEFORE joining
    for o in keep:
        if o in wheel_obs_out:
            continue
        sv.decimate(o, budgets.get(o.name))

    total = sum(sv.tris(o) for o in keep)
    top_parts = sorted(((sv.tris(o), o.name) for o in keep), reverse=True)[:15]
    print(f'FMTV pre-join total: {total} tris ({len(keep)} objs); top={top_parts}')

    # Enforce outward normals + sharp edge shading on every object right before joining
    for o in keep:
        clear_custom_normals(o)
        ensure_outward_normals_if_closed(o)
        recalc_sharp_normals(o, angle_deg=sharp_angle.get(o.name, 0.0))

    # Re-stamp flat palette UVs so every loop stays centred in its swatch
    for o in keep:
        if len(o.data.materials) and o.data.materials[0] == mat_body:
            uvl = o.data.uv_layers['UVMap']
            if len(uvl.data):
                u0, v0 = uvl.data[0].uv.x, uvl.data[0].uv.y
                uc = (min(3, max(0, int(u0 * 4))) + 0.5) / 4.0
                vc = (min(3, max(0, int(v0 * 4))) + 0.5) / 4.0
                set_flat_uv(o, 'UVMap', uc, vc)

    return dict(
        hull=keep, turret=[], forward=(1, 0, 0), up=(0, 0, 1), length=6.95,
        max_tris=None, budgets={}, piv_refs=wheel_refs,
        wheel_tires=wheel_refs,
        use_png=True,
    )


# ----------------------------------------------------------------------------- hemtt recipe

def tint_hemtt_olive(rgba, tint_srgb=(0.35, 0.40, 0.21), protect_saturated=True, skip_plate=False):
    """Multiply white/neutral painted panels by NATO olive drab while keeping grime streaks, dark metal and colours."""
    out = rgba.copy()
    rgb = out[..., :3]
    mx = rgb.max(axis=2)
    mn = rgb.min(axis=2)
    sat = np.where(mx > 1e-5, (mx - mn) / np.maximum(mx, 1e-5), 0.0)
    if protect_saturated:
        # Paint only bright neutral surfaces (cab/body/bumper/fenders/hubs); leave dark frame/rubber & amber/red decals
        mask = (sat < 0.16) & (mx > 0.28)
    else:
        mask = mx > 0.02
    if skip_plate:
        # Image_0 top-left corner contains the license plate strip; keep it untouched
        h, w, _ = rgba.shape
        mask[int(h * 0.87):, :int(w * 0.26)] = False
    t = np.array(tint_srgb, dtype=np.float32)
    out[..., :3] = np.where(mask[..., None], rgb * t, rgb)
    return out


def pad_tile(img_rgba, inner_w, inner_h, pad, wrap=False):
    """Resize `img_rgba` to (inner_w, inner_h) and pad border by `pad` pixels (edge clamp or wrap)."""
    core = resize_nearest_or_bilinear(img_rgba, inner_w, inner_h)
    mode = 'wrap' if wrap else 'edge'
    return np.pad(core, ((pad, pad), (pad, pad), (0, 0)), mode=mode)


def hemtt(obs):
    """Source: Z up, length along Y, cab at +Y (~9.485 units -> 10.2 m). No decimation."""
    by_name = {o.name: o for o in obs}

    # 1. Split wheels (chassis_wheel.0_0) into position-welded components: 8 ground + 1 spare
    wheel_src = by_name['chassis_wheel.0_0']
    wheel_comps = separate_welded_components(wheel_src, q=1e-3)
    ground_tires, spare_parts = [], []
    for w in wheel_comps:
        lo, hi = obj_bounds_np(w)
        mid = (lo + hi) / 2
        if mid[2] < 0.0:
            ground_tires.append((w, lo, hi, mid))
        else:
            spare_parts.append(w)
    assert len(ground_tires) == 8, f'expected 8 ground tires on HEMTT, got {len(ground_tires)}'
    print(f'HEMTT split wheels: {len(ground_tires)} ground, {len(spare_parts)} spare')

    # 2. Split chassis_secondary_0 to grab the 16 wheel hubcaps/inner hubs coaxial with the 8 ground wheels
    sec_src = by_name['chassis_secondary_0']
    sec_comps = separate_welded_components(sec_src, q=1e-3)
    wheel_groups_src = [[t[0]] for t in ground_tires]  # list of lists of objects per ground wheel
    static_sec = []
    for sc in sec_comps:
        slo, shi = obj_bounds_np(sc)
        smid = (slo + shi) / 2
        ssz = shi - slo
        matched = None
        if max(ssz[1], ssz[2]) < 0.70 and smid[2] < 0.0 and abs(smid[0]) > 0.55:
            best_d = 1e9
            for gi, (_, tlo, thi, tmid) in enumerate(ground_tires):
                if np.sign(smid[0]) != np.sign(tmid[0]):
                    continue
                if slo[0] < tlo[0] - 0.05 or shi[0] > thi[0] + 0.05:
                    continue
                dyz = float(math.hypot(smid[1] - tmid[1], smid[2] - tmid[2]))
                if dyz < 0.12 and dyz < best_d:
                    best_d, matched = dyz, gi
        if matched is not None:
            wheel_groups_src[matched].append(sc)
        else:
            static_sec.append(sc)
    hub_count = sum(len(g) - 1 for g in wheel_groups_src)
    print(f'HEMTT matched {hub_count} hub/rim components to 8 ground wheels ({len(static_sec)} static secondary comps)')

    # 3. Un-steer the 4 front ground wheels (mid.y > 0.5 in source frame) together with their coaxial hubs
    for gi, (t_ob, _, _, tmid) in enumerate(ground_tires):
        if tmid[1] <= 0.5:
            continue
        pts = np.empty(len(t_ob.data.vertices) * 3, dtype=np.float64)
        t_ob.data.vertices.foreach_get('co', pts)
        pts = pts.reshape(-1, 3)
        cen = pts.mean(axis=0)
        _, evecs = np.linalg.eigh(np.cov((pts - cen).T))
        axle = evecs[:, 0]
        if axle[0] < 0:
            axle = -axle
        yaw = math.atan2(float(axle[1]), float(axle[0]))
        if abs(yaw) > math.radians(1.0):
            # Use bounding-box midpoint as vertical pivot so tire stays aligned in wheel arch
            tlo, thi = obj_bounds_np(t_ob)
            piv = Vector((float((tlo[0] + thi[0]) / 2), float((tlo[1] + thi[1]) / 2), float((tlo[2] + thi[2]) / 2)))
            xf = Matrix.Translation(piv) @ Matrix.Rotation(-yaw, 4, 'Z') @ Matrix.Translation(-piv)
            for part in wheel_groups_src[gi]:
                part.data.transform(xf)
            print(f'HEMTT un-steered front wheel {gi} by {-math.degrees(yaw):.2f} deg')

    # Recompute exact tire bounds after un-steering
    wheel_tires = [t[0] for t in ground_tires]

    # 4. Collect remaining objects (wheel_src and sec_src were already removed when split)
    other_obs = [o for o in bpy.context.scene.objects if o.type == 'MESH']

    # 5. Run recolour_green only on body objects (leave wood deck Image_2 and lights/beacons Image_4 in original colours)
    body_for_green = [o for o in other_obs if o.data.materials and o.data.materials[0]
                      and o.data.materials[0].name in ('primary', 'primary.001', 'generic', 'generic.001', 'secondary')]
    sv.recolour_green(body_for_green)
    im0 = tint_hemtt_olive(img_to_rgba(bpy.data.images['Image_0']), tint_srgb=(0.35, 0.40, 0.21), protect_saturated=True, skip_plate=True)
    im1 = tint_hemtt_olive(img_to_rgba(bpy.data.images['Image_1']), tint_srgb=(0.35, 0.40, 0.21), protect_saturated=False, skip_plate=False)
    im2 = img_to_rgba(bpy.data.images['Image_2'])  # wood flatbed / interior
    im4 = img_to_rgba(bpy.data.images['Image_4'])  # lights & chassis_vlo.6
    im6 = img_to_rgba(bpy.data.images['Image_6'])  # tire rubber
    im8 = img_to_rgba(bpy.data.images['Image_8'])  # steering wheel

    # Pack Image_0, Image_2, Image_4, Image_6, Image_8 into a single 512x256 PNG atlas with 4px borders:
    #   Image_0: x=[0..256],   y=[0..256]   (core 248x248, pad 4)
    #   Image_2: x=[256..384], y=[0..128]   (core 120x120, pad 4, wrap)
    #   Image_4: x=[384..512], y=[0..128]   (core 120x120, pad 4)
    #   Image_6: x=[256..384], y=[128..256] (core 120x120, pad 4)
    #   Image_8: x=[384..512], y=[128..256] (core 120x120, pad 4)
    aw, ah = 512, 256
    atlas = np.zeros((ah, aw, 4), dtype=np.float32)
    atlas[..., 3] = 1.0
    atlas[0:256, 0:256] = pad_tile(im0, 248, 248, 4, wrap=False)
    atlas[0:128, 256:384] = pad_tile(im2, 120, 120, 4, wrap=True)
    atlas[0:128, 384:512] = pad_tile(im4, 120, 120, 4, wrap=False)
    atlas[128:256, 256:384] = pad_tile(im6, 120, 120, 4, wrap=False)
    atlas[128:256, 384:512] = pad_tile(im8, 120, 120, 4, wrap=False)

    atlas_rects = {
        'Image_0': (4, 4, 248, 248),
        'Image_2': (260, 4, 120, 120),
        'Image_4': (388, 4, 120, 120),
        'Image_6': (260, 132, 120, 120),
        'Image_8': (388, 132, 120, 120),
    }

    img_atlas = build_image_rgba('hemtt_atlas', atlas, colorspace='sRGB')
    img_primary = build_image_rgba('hemtt_primary_tex', im1, colorspace='sRGB')

    mat_body = make_tex_mat('hemtt_body', img_atlas, roughness=0.82, metallic=0.0)
    mat_primary = make_tex_mat('hemtt_primary', img_primary, roughness=0.82, metallic=0.0)
    mat_glass = make_solid_mat('hemtt_glass', (0.11, 0.14, 0.17), roughness=0.15, metallic=0.1)

    # Map wheel objects -> group id (1..8)
    wheel_grp = {}
    for gi, parts in enumerate(wheel_groups_src, start=1):
        for p in parts:
            wheel_grp[p.name] = gi

    def remap_uv_to_atlas(ob, img_key, clamp=True):
        rx, ry, rw, rh = atlas_rects[img_key]
        uvl = ob.data.uv_layers[0]
        arr = np.empty(len(uvl.data) * 2, dtype=np.float32)
        uvl.data.foreach_get('uv', arr)
        uvs = arr.reshape(-1, 2)
        if clamp:
            uvs = np.clip(uvs, 0.0, 1.0)
        else:
            # Wrap modulo 1 safely for repeating interior/wood texture
            uvs = np.mod(uvs, 1.0)
        uvs[:, 0] = (rx + uvs[:, 0] * rw) / aw
        uvs[:, 1] = (ry + uvs[:, 1] * rh) / ah
        uvl.data.foreach_set('uv', uvs.astype(np.float32).ravel())

    glass_mats = {'glass', 'glass.001', 'glass.002'}
    for o in other_obs:
        mn = o.data.materials[0].name if o.data.materials and o.data.materials[0] else ''
        gid = wheel_grp.get(o.name, 0)
        if mn in glass_mats:
            o.data.materials.clear()
            o.data.materials.append(mat_glass)
            ensure_uv_pair(o, 0.5, 0.5, gid)
        elif mn == 'primary':
            o.data.materials.clear()
            o.data.materials.append(mat_primary)
            ensure_uv_pair(o, 0.5, 0.5, gid)
        else:
            if mn == 'interior.001':
                img_key, clamp = 'Image_2', True
            elif mn in ('chassis_vlo.6', 'left_front_light', 'right_front_light', 'left_rear_light', 'right_rear_light'):
                img_key, clamp = 'Image_4', True
            elif mn == 'wheel.0':
                img_key, clamp = 'Image_6', True
            elif mn == 'steering':
                img_key, clamp = 'Image_8', True
            else:  # generic, generic.001, primary.001, secondary
                img_key, clamp = 'Image_0', True
            if o.data.uv_layers:
                remap_uv_to_atlas(o, img_key, clamp=clamp)
            o.data.materials.clear()
            o.data.materials.append(mat_body)
            ensure_uv_pair(o, 0.5, 0.5, gid)

    return dict(
        hull=other_obs, turret=[], forward=(0, 1, 0), up=(0, 0, 1), length=10.2,
        max_tris=None, budgets={}, piv_refs=[],
        wheel_tires=wheel_tires,
        use_png=True,
    )


RECIPES = {'tornado': tornado, 'kamaz': kamaz, 'stryker': stryker, 'fmtv': fmtv, 'hemtt': hemtt}


# ----------------------------------------------------------------------------- pipeline

def run():
    a = args_of()
    obs = load_static(a.src)
    print(f'{len(obs)} objects, {sum(sv.tris(o) for o in obs)} triangles')
    r = RECIPES[a.recipe](obs)
    hull, turret = r['hull'], r['turret']
    allobs = hull + turret

    for o in allobs:
        sv.decimate(o, r['budgets'].get(o.name))

    refs = r['piv_refs']
    sv.to_game(r['forward'], r['up'], r['length'], allobs + refs, ref=allobs)

    wheel_groups = None
    if r.get('wheel_tires'):
        wheel_groups = []
        for t_ob in r['wheel_tires']:
            tlo, thi = obj_bounds_np(t_ob)
            hy = float((tlo[1] + thi[1]) / 2)
            hz = float((tlo[2] + thi[2]) / 2)
            rad = float(((thi[1] - tlo[1]) + (thi[2] - tlo[2])) / 4)
            wheel_groups.append([hy, hz, rad])
            print(f'wheel {len(wheel_groups)}: x={float((tlo[0]+thi[0])/2):.3f} hub=({hy:.4f}, {hz:.4f}) r={rad:.4f}')

    hull_ob = sv.join(hull, 'hull')
    if hull_ob and r.get('use_png'):
        hull_ob.data.validate(verbose=False)
    turret_ob = sv.join(turret, 'turret') if turret else None
    if not hull_ob:
        raise SystemExit('hull part list is empty')
    obs_out = [hull_ob] + ([turret_ob] if turret_ob is not None else [])

    if r['max_tris'] is not None:
        tot_tris = sum(sv.tris(o) for o in obs_out)
        if tot_tris > r['max_tris']:
            excess = (r['max_tris'] - 100) / tot_tris
            for o in obs_out:
                sv.decimate(o, max(500, int(sv.tris(o) * excess)))

    piv = None
    if turret_ob is not None:
        tlo, thi = sv.bounds([turret_ob])
        if refs:
            rlo, rhi = sv.bounds(refs)
            cx, cz = (rlo.x + rhi.x) / 2, (rlo.z + rhi.z) / 2
        else:
            cx, cz = (tlo.x + thi.x) / 2, (tlo.z + thi.z) / 2
        piv = Vector((float(cx), float(tlo.y), float(cz)))
    for ro in refs:
        rm = ro.data
        sv.remove(ro)
        bpy.data.meshes.remove(rm)

    lo, hi = sv.bounds(obs_out)
    size = hi - lo
    if piv is not None:
        print('size', tuple(round(v, 3) for v in size), 'turretPivot', tuple(round(v, 4) for v in piv))
    else:
        print('size', tuple(round(v, 3) for v in size), '(hull only)')

    sv.downscale_textures(min(a.tex, 1024) if r.get('use_png') else a.tex)
    albedo = sv.mean_albedo(obs_out)
    boxes = {}
    for o in obs_out:
        blo, bhi = sv.bounds([o])
        boxes[o.name] = {'min': [round(v, 3) for v in blo], 'max': [round(v, 3) for v in bhi]}

    if a.preview_dir:
        pdir = os.path.abspath(a.preview_dir)
        os.makedirs(pdir, exist_ok=True)
        name = os.path.basename(a.out)
        if a.turn and turret_ob is not None:
            turn_about([turret_ob], piv, a.turn)
            sv.render_views(obs_out, os.path.join(pdir, '_' + name + a.tag + '_turn'), views=('top', 'q'))
            turn_about([turret_ob], piv, -a.turn)
        elif a.debug:
            sv.render_views(obs_out, os.path.join(pdir, '_' + name + a.tag + '_solid'), solid=True, views=('side', 'top'))
        else:
            sv.render_views(obs_out, os.path.join(pdir, name + '_preview'))
    if a.turn or a.debug:
        return

    if turret_ob is not None:
        turret_ob.data.transform(Matrix.Translation(-piv))
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    if r.get('use_png'):
        export_png(a.out + '.glb', obs_out)
    else:
        sv.export(a.out + '.glb', obs_out)

    info = {
        'source': os.path.basename(a.src),
        'size': [round(v, 3) for v in size],
    }
    if piv is not None:
        info['turretPivot'] = [round(v, 4) for v in piv]
    info['boxes'] = boxes
    info['triangles'] = sum(sv.tris(o) for o in obs_out)
    info['albedo'] = round(albedo, 4)

    with open(a.out + '.json', 'w', encoding='utf-8') as f:
        json.dump(info, f, indent=1)
    if wheel_groups is not None:
        inject_wheel_anim_glb(a.out + '.glb', a.out + '.json', wheel_groups)
        info = json.load(open(a.out + '.json', encoding='utf-8'))
    print(json.dumps(info, indent=1))


if __name__ == '__main__':
    run()
