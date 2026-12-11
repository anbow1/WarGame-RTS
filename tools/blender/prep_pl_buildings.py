"""Prepare Polish and Central European buildings from downloaded GLBs into pl_set.glb + pl_set.json.

Usage:
    blender -b --python tools/blender/prep_pl_buildings.py -- \
        [--downloads-dir tools/blender/external/downloads] \
        [--out-dir public/models/rts/buildings] \
        [--preview-dir tools/blender/out]

Follows cut_building_set.py and facade_sides.py conventions:
1. Splits multi-building / courtyard downloads into individual buildings:
   - polish_modern_housing_estate_lite.glb -> 5 modern Polish apartment blocks (kind 2)
   - soviet_panel_building.glb -> 2 five-storey panel blocks (kind 2) + 3 nine/ten-storey panel towers (kind 6)
   - rural_brick_house_with_barn_and_chicken_coop.glb -> full farmstead (kind 1), brick farmhouse (kind 0)
   - low-poly_brick_house.glb -> 2 brick house variants (kind 0)
   - old_cottage.glb -> 2 village cottage variants (kind 0)
2. Scales to real-world metres (~2.8 m per storey).
3. Decimates high-poly meshes to match existing RTS building triangle budgets (~600-2600 tris).
4. Bakes multi-material brick house to a single JPEG texture and converts/downscales all textures to <=1024 px JPEG.
5. Aligns dominant facades to X/Y, centres footprint at (0,0) on z=0, lays along X with 5 m gaps,
   exports pl_set.glb (with glTF asset.extras credits), computes facade side/front/blank scores,
   writes pl_set.json, and renders pl_set_preview.png.
"""

import argparse
from collections import Counter
import json
import math
import os
import shutil
import struct
import sys
import tempfile

import bmesh
import bpy
from mathutils import Matrix, Vector
import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from cut_building_set import (
    FILTER_CONFIG,
    dominant_facade_yaw_rad,
    join_meshes_into_building,
    render_preview,
)
from facade_sides import (
    BLANK_THRESHOLD,
    RENDER_SIZE,
    SIDES,
    compute_facade_detail,
    render_side_rgba,
    setup_render_scene,
)


ASSET_EXTRAS = {
    'title': 'Polish & Central European RTS Building Set',
    'license': 'CC-BY-4.0',
    'sources': [
        {
            'title': 'Polish modern housing estate (lite)',
            'author': 'Shotkey (https://sketchfab.com/shotkey)',
            'license': 'CC-BY-4.0',
            'source': 'https://sketchfab.com/3d-models/polish-modern-housing-estate-lite-db7179b9b4e74ea3b2c04708dd5d473d',
        },
        {
            'title': 'Soviet Panel Building',
            'author': 'input_render.png (https://sketchfab.com/input_render.png)',
            'license': 'CC-BY-4.0',
            'source': 'https://sketchfab.com/3d-models/soviet-panel-building-54501c691e25441ca2894f3c15227a1b',
        },
        {
            'title': 'Rural Brick House with Barn and Chicken Coop',
            'author': 'Vitalii.Sandula (https://sketchfab.com/Vitalii.Sandula)',
            'license': 'CC-BY-4.0',
            'source': 'https://sketchfab.com/3d-models/rural-brick-house-with-barn-and-chicken-coop-4708a315b2ff42d08c55c6f5d5ca7c21',
        },
        {
            'title': 'Low-poly Brick House',
            'author': 'Vitalii.Sandula (https://sketchfab.com/Vitalii.Sandula)',
            'license': 'CC-BY-4.0',
            'source': 'https://sketchfab.com/3d-models/low-poly-brick-house-ea82ea891829493aadeea889cd473e89',
        },
        {
            'title': 'Old Cottage',
            'author': 'LukaszKkkk (https://sketchfab.com/LukaszKmak)',
            'license': 'CC-BY-4.0',
            'source': 'https://sketchfab.com/3d-models/old-cottage-ceff67ca56cd47a6b5890f74325ddd7f',
        },
    ],
}


def write_glb_asset_extras(glb_path: str, extras: dict) -> None:
    """Embed `extras` into glTF `asset.extras` in the binary GLB header."""
    with open(glb_path, 'rb') as fp:
        raw = fp.read()
    jl, _ = struct.unpack('<II', raw[12:20])
    gltf = json.loads(raw[20:20 + jl])
    rest = raw[20 + jl:]
    gltf.setdefault('asset', {})['extras'] = extras
    js = json.dumps(gltf, separators=(',', ':')).encode('utf-8')
    js += b' ' * (-len(js) % 4)
    out = raw[:8] + struct.pack('<I', 12 + 8 + len(js) + len(rest)) + struct.pack('<II', len(js), 0x4E4F534A) + js + rest
    with open(glb_path, 'wb') as fp:
        fp.write(out)


def import_clean_meshes(filepath: str) -> list[bpy.types.Object]:
    """Import a GLB into the current scene, clear parents keeping transform, and apply transforms."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=filepath)
    added = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in added if o.type == 'MESH' and len(o.data.vertices) > 0]
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    if meshes:
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in added:
        if o.type != 'MESH' or len(o.data.vertices) == 0:
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action='DESELECT')
    return meshes


def copy_object(ob: bpy.types.Object, new_name: str) -> bpy.types.Object:
    dup = ob.copy()
    dup.data = ob.data.copy()
    dup.name = new_name
    dup.data.name = new_name
    bpy.context.scene.collection.objects.link(dup)
    return dup


def decimate_object(ob: bpy.types.Object, target_tris: int) -> None:
    ob.data.calc_loop_triangles()
    cur = len(ob.data.loop_triangles)
    if cur <= target_tris or target_tris <= 0:
        return
    ratio = max(0.08, min(1.0, target_tris / float(cur)))
    mod = ob.modifiers.new(name='Decimate', type='DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.ratio = ratio
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=mod.name)


def bisect_keep_half(
    ob: bpy.types.Object,
    plane_co: tuple[float, float, float],
    plane_no: tuple[float, float, float],
    keep_positive: bool,
    cap_uv: tuple[float, float] = (0.35, 0.90),
    cap_mat_index: int = 0,
    solid_cap_bounds: bool = False,
    cap_uv_box: tuple[float, float, float, float] | None = None,
) -> None:
    """Cut `ob` with an axis-aligned plane, keep one side, and cap the cut wall cleanly.

    When `solid_cap_bounds` is True, adds a rectangular quad spanning the cut-plane bounding box
    (cleanly closing non-manifold single-sided meshes without interior diagonal slits).
    """
    pco = Vector(plane_co)
    pno = Vector(plane_no).normalized()
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uv_layer = bm.loops.layers.uv.active
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    res = bmesh.ops.bisect_plane(
        bm,
        geom=geom,
        dist=1e-4,
        plane_co=pco,
        plane_no=pno,
        use_snap_center=False,
        clear_outer=not keep_positive,
        clear_inner=keep_positive,
    )
    cut_verts = [g for g in res.get('geom_cut', []) if isinstance(g, bmesh.types.BMVert)]
    cut_edges = [g for g in res.get('geom_cut', []) if isinstance(g, bmesh.types.BMEdge)]
    want_no = pno * (-1.0 if keep_positive else 1.0)

    if solid_cap_bounds and cut_verts:
        ref = Vector((0.0, 0.0, 1.0)) if abs(pno.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        u_ax = ref.cross(pno).normalized()
        v_ax = pno.cross(u_ax).normalized()
        us = [(vt.co - pco).dot(u_ax) for vt in cut_verts]
        vs = [(vt.co - pco).dot(v_ax) for vt in cut_verts]
        u0, u1 = min(us), max(us)
        v0, v1 = min(vs), max(vs)
        if (u1 - u0) > 0.5 and (v1 - v0) > 0.5:
            c0 = pco + u_ax * u0 + v_ax * v0
            c1 = pco + u_ax * u1 + v_ax * v0
            c2 = pco + u_ax * u1 + v_ax * v1
            c3 = pco + u_ax * u0 + v_ax * v1
            qverts = [bm.verts.new(c) for c in (c0, c1, c2, c3)]
            f = bm.faces.new(qverts)
            f.material_index = cap_mat_index
            if uv_layer is not None:
                if cap_uv_box is not None:
                    cu0, cv0, cu1, cv1 = cap_uv_box
                    for loop, uv_co in zip(f.loops, ((cu0, cv0), (cu1, cv0), (cu1, cv1), (cu0, cv1))):
                        loop[uv_layer].uv = uv_co
                else:
                    for loop in f.loops:
                        loop[uv_layer].uv = cap_uv
            f.normal_update()
            if f.normal.dot(want_no) < 0:
                f.normal_flip()
                f.normal_update()
    elif cut_edges:
        filled = bmesh.ops.contextual_create(bm, geom=cut_edges)
        bm.normal_update()
        for f in filled.get('faces', []):
            f.material_index = cap_mat_index
            if f.normal.dot(want_no) < 0:
                f.normal_flip()
            if uv_layer is not None:
                for loop in f.loops:
                    loop[uv_layer].uv = cap_uv

    bm.normal_update()
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def drop_stray_small_parts(ob: bpy.types.Object, min_span: float = 4.0) -> None:
    """Drop tiny disconnected fragments (e.g. clipped ramp overhangs) left behind by plane cuts."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    visited = set()
    remove_verts = []
    for v in bm.verts:
        if v.index in visited:
            continue
        comp = []
        stack = [v]
        visited.add(v.index)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                ov = e.other_vert(cur)
                if ov.index not in visited:
                    visited.add(ov.index)
                    stack.append(ov)
        xs = [c.co.x for c in comp]
        ys = [c.co.y for c in comp]
        zs = [c.co.z for c in comp]
        if max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)) < min_span:
            remove_verts.extend(comp)
    if remove_verts:
        bmesh.ops.delete(bm, geom=remove_verts, context='VERTS')
        bm.normal_update()
        bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def tint_object_materials(ob: bpy.types.Object, suffix: str, color_mul: tuple[float, float, float]) -> None:
    """Clone materials on `ob` and apply a subtle base-color tint (sharing the exact same textures)."""
    for idx, mat in enumerate(ob.data.materials):
        if mat is None:
            continue
        cloned = mat.copy()
        cloned.name = f'{mat.name}_{suffix}'
        if cloned.use_nodes and cloned.node_tree:
            bsdf = next((n for n in cloned.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if bsdf:
                bc_in = bsdf.inputs.get('Base Color')
                if bc_in and bc_in.is_linked:
                    src_socket = bc_in.links[0].from_socket
                    mix = cloned.node_tree.nodes.new('ShaderNodeMix')
                    mix.data_type = 'RGBA'
                    mix.blend_type = 'MULTIPLY'
                    mix.inputs['Factor'].default_value = 1.0
                    mix.inputs[7].default_value = (color_mul[0], color_mul[1], color_mul[2], 1.0)
                    cloned.node_tree.links.new(src_socket, mix.inputs[6])
                    cloned.node_tree.links.new(mix.outputs[2], bc_in)
                elif bc_in:
                    c = bc_in.default_value
                    bc_in.default_value = (c[0] * color_mul[0], c[1] * color_mul[1], c[2] * color_mul[2], c[3])
        ob.data.materials[idx] = cloned


def mirror_x_object(ob: bpy.types.Object, new_name: str) -> bpy.types.Object:
    """Copy `ob` mirrored across X with outward-facing normals."""
    dup = copy_object(ob, new_name)
    bm = bmesh.new()
    bm.from_mesh(dup.data)
    for v in bm.verts:
        v.co.x = -v.co.x
    bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    bm.normal_update()
    bm.to_mesh(dup.data)
    bm.free()
    dup.data.update()
    return dup


def simplify_materials_diffuse_only(ob: bpy.types.Object) -> None:
    """Strip normal/roughness/metallic texture links and orphan nodes so only Base Color maps remain."""
    for mat in ob.data.materials:
        if not mat or not mat.use_nodes or not mat.node_tree:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if not bsdf:
            continue
        for sock_name in ('Metallic', 'Roughness', 'Normal', 'Coat Weight', 'Specular IOR Level'):
            inp = bsdf.inputs.get(sock_name)
            if inp and inp.is_linked:
                for link in list(inp.links):
                    nt.links.remove(link)
        if 'Roughness' in bsdf.inputs:
            bsdf.inputs['Roughness'].default_value = 0.85
        if 'Metallic' in bsdf.inputs:
            bsdf.inputs['Metallic'].default_value = 0.0
        # Prune nodes with no output links (other than Material Output) so glTF export drops unused images
        changed = True
        while changed:
            changed = False
            for node in list(nt.nodes):
                if node.type == 'OUTPUT_MATERIAL':
                    continue
                if not any(out.is_linked for out in node.outputs):
                    nt.nodes.remove(node)
                    changed = True


def bake_single_diffuse_material(ob: bpy.types.Object, img_name: str, res: int = 512, tmp_dir: str | None = None) -> None:
    """Bake all materials of `ob` into a single `res`x`res` diffuse texture using Cycles EMIT bake."""
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob

    orig_uv_name = ob.data.uv_layers[0].name if ob.data.uv_layers else None
    bake_uv = ob.data.uv_layers.new(name='BakeUV')
    ob.data.uv_layers.active = bake_uv
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.02)
    bpy.ops.object.mode_set(mode='OBJECT')

    img = bpy.data.images.new(img_name, width=res, height=res, alpha=False)
    img.colorspace_settings.name = 'sRGB'

    temp_nodes = []
    saved_links = []
    for mat in ob.data.materials:
        if not mat or not mat.use_nodes or not mat.node_tree:
            continue
        nt = mat.node_tree
        if orig_uv_name:
            uv_node = nt.nodes.new('ShaderNodeUVMap')
            uv_node.uv_map = orig_uv_name
            temp_nodes.append((nt, uv_node))
            for n in list(nt.nodes):
                if n.type == 'TEX_IMAGE' and not n.inputs['Vector'].is_linked:
                    nt.links.new(uv_node.outputs['UV'], n.inputs['Vector'])

        # Route Base Color directly into an Emission shader so bake(type='EMIT') captures exact albedo
        out_node = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if out_node and bsdf:
            emit = nt.nodes.new('ShaderNodeEmission')
            bc_in = bsdf.inputs.get('Base Color')
            if bc_in and bc_in.is_linked:
                nt.links.new(bc_in.links[0].from_socket, emit.inputs['Color'])
            elif bc_in:
                emit.inputs['Color'].default_value = bc_in.default_value
            if out_node.inputs['Surface'].is_linked:
                saved_links.append((nt, out_node.inputs['Surface'].links[0].from_socket, out_node.inputs['Surface']))
            nt.links.new(emit.outputs['Emission'], out_node.inputs['Surface'])
            temp_nodes.append((nt, emit))

        for n in nt.nodes:
            n.select = False
        tex_node = nt.nodes.new('ShaderNodeTexImage')
        tex_node.image = img
        tex_node.select = True
        nt.nodes.active = tex_node
        temp_nodes.append((nt, tex_node))

    scn = bpy.context.scene
    prev_engine = scn.render.engine
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = 4
    scn.render.bake.margin = 4

    bpy.ops.object.bake(type='EMIT')
    scn.render.engine = prev_engine

    for nt, tn in temp_nodes:
        nt.nodes.remove(tn)

    baked_mat = bpy.data.materials.new(name=f'{img_name}_mat')
    baked_mat.use_nodes = True
    nt = baked_mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = 0.85
    bsdf.inputs['Metallic'].default_value = 0.0
    tn = nt.nodes.new('ShaderNodeTexImage')
    tn.image = img
    uvn = nt.nodes.new('ShaderNodeUVMap')
    uvn.uv_map = 'BakeUV'
    nt.links.new(uvn.outputs['UV'], tn.inputs['Vector'])
    nt.links.new(tn.outputs['Color'], bsdf.inputs['Base Color'])

    ob.data.materials.clear()
    ob.data.materials.append(baked_mat)
    for uv in list(ob.data.uv_layers):
        if uv.name != 'BakeUV':
            ob.data.uv_layers.remove(uv)
    ob.data.uv_layers['BakeUV'].active_render = True

    work_dir = tmp_dir or tempfile.mkdtemp(prefix='pl_bake_')
    tmp_path = os.path.join(work_dir, f'{img_name}.jpg')
    img.filepath_raw = tmp_path
    img.file_format = 'JPEG'
    img.save()
    loaded_img = bpy.data.images.load(tmp_path, check_existing=False)
    loaded_img.name = img_name
    loaded_img.pack()
    tn.image = loaded_img
    bpy.data.images.remove(img)


def align_and_ground(ob: bpy.types.Object, guess: int, align_yaw: bool = True) -> dict:
    """Align dominant facade (if `align_yaw`), centre footprint at (0,0) and base at z=0, return catalog dict."""
    if align_yaw:
        yaw = dominant_facade_yaw_rad(ob)
        if abs(yaw) > 0.0:
            ob.data.transform(Matrix.Rotation(-yaw, 4, 'Z'))
            ob.data.update()

    xs = [v.co.x for v in ob.data.vertices]
    ys = [v.co.y for v in ob.data.vertices]
    zs = [v.co.z for v in ob.data.vertices]
    xmin, xmax = min(xs), max(xs)
    ymin, ymax = min(ys), max(ys)
    zmin, zmax = min(zs), max(zs)

    ob.data.transform(Matrix.Translation(Vector((-0.5 * (xmin + xmax), -0.5 * (ymin + ymax), -zmin))))
    ob.data.update()
    bpy.context.view_layer.update()

    ob.location = (0.0, 0.0, 0.0)
    ob.rotation_euler = (0.0, 0.0, 0.0)
    ob.scale = (1.0, 1.0, 1.0)
    ob.data.calc_loop_triangles()
    tris = len(ob.data.loop_triangles)

    return {
        'name': ob.name,
        'w': round(xmax - xmin, 2),
        'd': round(ymax - ymin, 2),
        'h': round(zmax - zmin, 2),
        'tris': tris,
        'guess': guess,
    }


def build_estate_blocks(downloads_dir: str) -> list[tuple[bpy.types.Object, int]]:
    """Split polish_modern_housing_estate_lite.glb into 5 clean individual apartment blocks (kind 2)."""
    src = os.path.join(downloads_dir, 'polish_modern_housing_estate_lite.glb')
    meshes = import_clean_meshes(src)
    base = join_meshes_into_building(meshes, 'pl_estate_raw')

    yaw = dominant_facade_yaw_rad(base)
    if abs(yaw) > 0.0:
        base.data.transform(Matrix.Rotation(-yaw, 4, 'Z'))
    zmin = min(v.co.z for v in base.data.vertices)
    base.data.transform(Matrix.Translation(Vector((0.0, 0.0, -zmin))))
    base.data.update()

    # Light off-white plaster UV in Image_0 (so capped cut walls match bright facade plaster)
    cap_uv = (0.04, 0.46)

    x_left = -11.0
    x_right = 10.0

    # Keep the 2 super-clean 1-cut wings (South-Left and South-Right) and create mirrored/tinted variants
    # so all 4 estate blocks have 3 windowed facades and zero boxy cut corners.
    b_left_s = copy_object(base, 'pl_estate_01')
    bisect_keep_half(b_left_s, (0.0, 0.0, 0.0), (1.0, 0.0, 0.0), keep_positive=False, cap_uv=cap_uv, solid_cap_bounds=False)
    bisect_keep_half(b_left_s, (0.0, 8.0, 0.0), (0.0, 1.0, 0.0), keep_positive=False, cap_uv=cap_uv, solid_cap_bounds=True)

    b_right_s = copy_object(base, 'pl_estate_03')
    bisect_keep_half(b_right_s, (0.0, 0.0, 0.0), (1.0, 0.0, 0.0), keep_positive=True, cap_uv=cap_uv, solid_cap_bounds=False)
    bisect_keep_half(b_right_s, (0.0, 6.0, 0.0), (0.0, 1.0, 0.0), keep_positive=False, cap_uv=cap_uv, solid_cap_bounds=True)

    bpy.data.objects.remove(base, do_unlink=True)

    for ob in (b_left_s, b_right_s):
        drop_stray_small_parts(ob, min_span=4.0)
        ob.data.transform(Matrix.Scale(0.90, 4))
        ob.data.update()

    b_left_alt = mirror_x_object(b_left_s, 'pl_estate_02')
    tint_object_materials(b_left_alt, 'cream', (1.0, 0.96, 0.88))

    b_right_alt = mirror_x_object(b_right_s, 'pl_estate_04')
    tint_object_materials(b_right_alt, 'sand', (0.94, 0.91, 0.84))

    return [(b_left_s, 2), (b_left_alt, 2), (b_right_s, 2), (b_right_alt, 2)]


def make_panel_tower_from_section(section_ob: bpy.types.Object, name: str, extra_floors: int) -> bpy.types.Object:
    """Stack `extra_floors` upper storeys (each 2.635 m raw) onto a 5-storey panel block section."""
    ob = copy_object(section_ob, name)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uv_layer = bm.loops.layers.uv.active

    z_ground = 3.40
    z_roof = 13.95
    floor_h = 2.635
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-4, plane_co=Vector((0, 0, z_ground)), plane_no=Vector((0, 0, 1)))
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-4, plane_co=Vector((0, 0, z_roof)), plane_no=Vector((0, 0, 1)))
    for k in range(1, 4):
        zk = z_ground + k * floor_h
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-4, plane_co=Vector((0, 0, zk)), plane_no=Vector((0, 0, 1)))
    bm.faces.ensure_lookup_table()

    dz_total = extra_floors * floor_h
    roof_verts = set()
    for f in bm.faces:
        cz = sum(v.co.z for v in f.verts) / len(f.verts)
        if cz >= z_roof - 1e-3:
            for v in f.verts:
                roof_verts.add(v)
    for v in roof_verts:
        v.co.z += dz_total

    src_faces_4 = [f for f in bm.faces if z_ground - 1e-3 <= (sum(v.co.z for v in f.verts) / len(f.verts)) < z_roof - 1e-3]

    def clone_faces_with_dz(faces, dz):
        vert_map = {}
        for f in faces:
            new_verts = []
            for v in f.verts:
                nv = vert_map.get(v)
                if nv is None:
                    nv = bm.verts.new(v.co + Vector((0.0, 0.0, dz)))
                    vert_map[v] = nv
                new_verts.append(nv)
            try:
                nf = bm.faces.new(new_verts)
            except ValueError:
                continue
            nf.material_index = f.material_index
            nf.smooth = f.smooth
            if uv_layer is not None:
                for sl, dl in zip(f.loops, nf.loops):
                    dl[uv_layer].uv = sl[uv_layer].uv.copy()

    done = 0
    while extra_floors - done >= 4:
        clone_faces_with_dz(src_faces_4, (done + 4) * floor_h)
        done += 4
    rem = extra_floors - done
    if rem > 0:
        z_top_rem = z_ground + rem * floor_h
        rem_faces = [f for f in bm.faces if z_ground - 1e-3 <= (sum(v.co.z for v in f.verts) / len(f.verts)) < z_top_rem - 1e-3]
        clone_faces_with_dz(rem_faces, (done + 4) * floor_h)

    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=0.002)
    bm.normal_update()
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    return ob


def grade_panel_building_textures(ob: bpy.types.Object, tmp_dir: str | None = None) -> None:
    """Lift dark source textures of soviet_panel_building.glb to authentic Polish light-grey 'wielka płyta' concrete
    while preserving dark window glass and removing unused black padding that causes dark mipmap bleeding."""
    work_dir = tmp_dir or tempfile.mkdtemp(prefix='pl_panel_tex_')
    replaced: dict[bpy.types.Image, bpy.types.Image] = {}
    for mat in ob.data.materials:
        if not mat or not mat.use_nodes or not mat.node_tree:
            continue
        tex_node = next((n for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image), None)
        if not tex_node:
            continue
        img = tex_node.image
        if img in replaced:
            tex_node.image = replaced[img]
            continue
        if img.size[0] == 0:
            continue

        w, h = img.size[0], img.size[1]
        px = np.empty(len(img.pixels), dtype=np.float32)
        img.pixels.foreach_get(px)
        rgba = px.reshape(h, w, 4).copy()
        rgb = rgba[:, :, :3]
        lum = 0.2126 * rgb[:, :, 0] + 0.7152 * rgb[:, :, 1] + 0.0722 * rgb[:, :, 2]

        ys, xs = np.mgrid[0:h, 0:w]
        u = xs / float(w)
        v = ys / float(h)

        if 'Building' in mat.name:
            # Atlas regions in soviet_panel_building Image_1: facades/endwalls v in [0.048..0.520], roof v in [0.580..0.948], u <= 0.525
            in_facade = (v >= 0.045) & (v <= 0.522) & (u >= 0.014) & (u <= 0.988)
            in_roof = (v >= 0.578) & (v <= 0.950) & (u >= 0.014) & (u <= 0.522)
            in_frieze = in_facade & (v >= 0.448)
            in_wall = in_facade & (~in_frieze)

            # Smooth mask separating dark window glass (<= 0.31) from concrete panels (>= 0.47)
            t = np.clip((lum - 0.31) / 0.16, 0.0, 1.0)
            t = t * t * (3.0 - 2.0 * t)

            # Concrete panels & white frames: lift from ~0.48 sRGB to ~0.83-0.92 sRGB light grey-beige
            wall_bright = np.clip(rgb * 1.65 + 0.08, 0.0, 0.94)
            # Window glass: keep dark slate-blue/charcoal (~0.12-0.22 sRGB) for strong contrast from 150-300 m
            glass_dark = np.clip(rgb * 0.48 + np.array([-0.005, 0.002, 0.020], dtype=np.float32), 0.05, 0.24)
            graded_wall = glass_dark * (1.0 - t[:, :, None]) + wall_bright * t[:, :, None]

            graded_frieze = np.clip(rgb * 1.65 + 0.08, 0.0, 0.85)
            graded_roof = np.clip(rgb * 1.95 + 0.09, 0.0, 0.85)

            out_rgb = np.full_like(rgb, np.array([0.76, 0.74, 0.71], dtype=np.float32))
            out_rgb[in_wall] = graded_wall[in_wall]
            out_rgb[in_frieze] = graded_frieze[in_frieze]
            out_rgb[in_roof] = graded_roof[in_roof]
            rgba[:, :, :3] = out_rgb
            tag = 'pl_panel_building'
        else:
            # Balconies (Image_0): fill black background padding and lift balcony panels/frames while keeping dark glass
            fg = lum >= 0.10
            t = np.clip((lum - 0.23) / 0.18, 0.0, 1.0)
            t = t * t * (3.0 - 2.0 * t)
            bal_bright = np.clip(rgb * 1.42 + 0.07, 0.0, 0.94)
            bal_dark = np.clip(rgb * 0.62 + np.array([0.0, 0.004, 0.018], dtype=np.float32), 0.06, 0.28)
            graded_bal = bal_dark * (1.0 - t[:, :, None]) + bal_bright * t[:, :, None]

            out_rgb = np.full_like(rgb, np.array([0.73, 0.71, 0.68], dtype=np.float32))
            out_rgb[fg] = graded_bal[fg]
            rgba[:, :, :3] = out_rgb
            tag = 'pl_panel_balconies'

        rgba[:, :, 3] = 1.0
        tmp_img = bpy.data.images.new(f'{tag}_tmp', width=w, height=h, alpha=False)
        tmp_img.colorspace_settings.name = 'sRGB'
        tmp_img.pixels.foreach_set(rgba.ravel())
        tmp_path = os.path.join(work_dir, f'{tag}.jpg')
        tmp_img.filepath_raw = tmp_path
        tmp_img.file_format = 'JPEG'
        tmp_img.save()
        bpy.data.images.remove(tmp_img)

        loaded_img = bpy.data.images.load(tmp_path, check_existing=False)
        loaded_img.name = tag
        loaded_img.pack()
        tex_node.image = loaded_img
        replaced[img] = loaded_img
    for old_img in replaced:
        if old_img.users == 0:
            bpy.data.images.remove(old_img)


def build_panel_blocks(downloads_dir: str, tmp_dir: str | None = None) -> list[tuple[bpy.types.Object, int]]:
    """Split soviet_panel_building.glb into 5-storey blocks (kind 2) and 9/10-storey towers (kind 6)."""
    src = os.path.join(downloads_dir, 'soviet_panel_building.glb')
    meshes = import_clean_meshes(src)
    base = join_meshes_into_building(meshes, 'pl_panel_raw')
    grade_panel_building_textures(base, tmp_dir=tmp_dir)

    x_mid = -2.328
    wall_mat_idx = next((i for i, m in enumerate(base.data.materials) if m and 'Building' in m.name), 0)
    # Map cut end walls cleanly across the source concrete-panel end wall island in Image_1
    cap_uv = (0.78, 0.28)
    cap_uv_box = (0.726, 0.055, 0.840, 0.515)

    sec_a = copy_object(base, 'pl_panel_01')
    bisect_keep_half(
        sec_a, (x_mid, 0.0, 0.0), (1.0, 0.0, 0.0),
        keep_positive=False, cap_uv=cap_uv, cap_mat_index=wall_mat_idx,
        solid_cap_bounds=True, cap_uv_box=cap_uv_box,
    )

    sec_b = copy_object(base, 'pl_panel_02')
    bisect_keep_half(
        sec_b, (x_mid, 0.0, 0.0), (1.0, 0.0, 0.0),
        keep_positive=True, cap_uv=cap_uv, cap_mat_index=wall_mat_idx,
        solid_cap_bounds=True, cap_uv_box=cap_uv_box,
    )

    tower_9 = make_panel_tower_from_section(sec_b, 'pl_panel_03', extra_floors=4)
    tower_9_warm = copy_object(tower_9, 'pl_panel_04')

    sec_narrow = copy_object(sec_a, 'pl_panel_narrow_tmp')
    bisect_keep_half(
        sec_narrow, (-19.0, 0.0, 0.0), (1.0, 0.0, 0.0),
        keep_positive=True, cap_uv=cap_uv, cap_mat_index=wall_mat_idx,
        solid_cap_bounds=True, cap_uv_box=cap_uv_box,
    )
    tower_10 = make_panel_tower_from_section(sec_narrow, 'pl_panel_05', extra_floors=5)
    bpy.data.objects.remove(sec_narrow, do_unlink=True)
    bpy.data.objects.remove(base, do_unlink=True)

    # Subtle authentic Polish wielka płyta pastel/grey colour variations (sharing the exact same 2 textures)
    tint_object_materials(sec_a, 'grey', (0.95, 0.95, 0.94))
    tint_object_materials(sec_b, 'beige', (1.00, 0.94, 0.84))
    tint_object_materials(tower_9, 'cool', (0.91, 0.94, 0.97))
    tint_object_materials(tower_9_warm, 'warm', (0.98, 0.90, 0.78))
    tint_object_materials(tower_10, 'offwhite', (0.97, 0.95, 0.90))

    out = [(sec_a, 2), (sec_b, 2), (tower_9, 6), (tower_9_warm, 6), (tower_10, 6)]
    for ob, _ in out:
        ob.data.transform(Matrix.Scale(1.05, 4))
        ob.data.update()
        decimate_object(ob, 2600)
    return out


def build_farmstead(downloads_dir: str) -> list[tuple[bpy.types.Object, int]]:
    """Split rural_brick_house_with_barn_and_chicken_coop.glb into full farmstead (kind 1) and farmhouse (kind 0)."""
    src = os.path.join(downloads_dir, 'rural_brick_house_with_barn_and_chicken_coop.glb')
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=src)
    added = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in added if o.type == 'MESH' and len(o.data.vertices) > 0]

    outbuilding_tokens = ('barn', 'roof 3', 'door4', 'pigsty', 'chicken coop', 'fence', 'construction6',
                          'construction7', 'construction8', 'construction9', 'construction10',
                          'construction11', 'construction12', 'construction13', 'construction14',
                          'ladder2', 'ladder3', 'ladder4')
    house_meshes = []
    for m in meshes:
        pname = (m.parent.name if m.parent else m.name).lower()
        if not any(tok in pname for tok in outbuilding_tokens):
            house_meshes.append(m)

    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in added:
        if o.type != 'MESH' or len(o.data.vertices) == 0:
            bpy.data.objects.remove(o, do_unlink=True)

    house_copies = [copy_object(m, f'fh_{i}') for i, m in enumerate(house_meshes)]
    farm_house = join_meshes_into_building(house_copies, 'pl_farm_01')
    farm_full = join_meshes_into_building(meshes, 'pl_farm_02')

    for ob, target_tris in ((farm_house, 1200), (farm_full, 1500)):
        ob.data.transform(Matrix.Scale(2.0, 4))
        ob.data.update()
        decimate_object(ob, target_tris)
        simplify_materials_diffuse_only(ob)

    return [(farm_house, 0), (farm_full, 1)]


def build_brick_houses(downloads_dir: str, tmp_dir: str | None = None) -> list[tuple[bpy.types.Object, int]]:
    """Scale low-poly_brick_house.glb to Polish town/village house sizes, bake to 1 JPEG texture, and make a larger warm variant."""
    src = os.path.join(downloads_dir, 'low-poly_brick_house.glb')
    meshes = import_clean_meshes(src)
    ob = join_meshes_into_building(meshes, 'pl_brick_01')
    ob.data.transform(Matrix.Scale(1.85, 4))
    ob.data.update()
    decimate_object(ob, 1600)
    bake_single_diffuse_material(ob, 'pl_brick_diffuse', res=512, tmp_dir=tmp_dir)

    ob_alt = mirror_x_object(ob, 'pl_brick_02')
    ob_alt.data.transform(Matrix.Scale(1.12, 4))
    ob_alt.data.update()
    tint_object_materials(ob_alt, 'ochre', (0.95, 0.87, 0.72))

    ob_tc = copy_object(ob, 'pl_brick_03')
    tint_object_materials(ob_tc, 'terracotta', (0.90, 0.78, 0.72))
    return [(ob, 0), (ob_alt, 0), (ob_tc, 0)]


def build_cottages(downloads_dir: str) -> list[tuple[bpy.types.Object, int]]:
    """Scale old_cottage.glb from cm to ~2.8 m storey height, decimate, and make a smaller warm variant."""
    src = os.path.join(downloads_dir, 'old_cottage.glb')
    meshes = import_clean_meshes(src)
    ob = join_meshes_into_building(meshes, 'pl_cottage_01')
    ob.data.transform(Matrix.Scale(0.0085, 4))
    ob.data.update()
    decimate_object(ob, 1600)
    simplify_materials_diffuse_only(ob)

    ob_alt = mirror_x_object(ob, 'pl_cottage_02')
    ob_alt.data.transform(Matrix.Scale(0.90, 4))
    ob_alt.data.update()
    tint_object_materials(ob_alt, 'warm', (0.88, 0.82, 0.74))

    ob_slate = copy_object(ob, 'pl_cottage_03')
    tint_object_materials(ob_slate, 'slate', (0.84, 0.86, 0.90))
    return [(ob, 0), (ob_alt, 0), (ob_slate, 0)]


def prepare_textures_jpeg(max_px: int = 512, tmp_dir: str | None = None) -> int:
    """Downscale textures above `max_px` and convert/pack all active images as JPEG."""
    converted = 0
    work_dir = tmp_dir or tempfile.mkdtemp(prefix='pl_tex_')
    for idx, img in enumerate(list(bpy.data.images)):
        if img.users == 0:
            continue
        w, h = img.size[0], img.size[1]
        if w == 0 or h == 0:
            continue
        long_side = max(w, h)
        if long_side > max_px:
            k = max_px / float(long_side)
            img.scale(max(1, int(round(w * k))), max(1, int(round(h * k))))
        if img.file_format != 'JPEG' or long_side > max_px:
            tmp_path = os.path.join(work_dir, f'tex_{idx}.jpg')
            img.filepath_raw = tmp_path
            img.file_format = 'JPEG'
            img.save()
            img.filepath = tmp_path
            img.source = 'FILE'
            img.reload()
            img.pack()
            converted += 1
    return converted


def compute_facade_sides(buildings: list[bpy.types.Object], catalog: list[dict]) -> None:
    """Run facade_sides.py visibility scoring in-memory and populate sides/front/blank on `catalog`."""
    cam_obj = setup_render_scene(RENDER_SIZE)
    for ob in buildings:
        ob.hide_render = True
    with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as tmp:
        tmp_png = tmp.name
    try:
        for ob, entry in zip(buildings, catalog):
            saved_loc = ob.location.copy()
            ob.location = (0.0, 0.0, 0.0)
            ob.hide_render = False
            bpy.context.view_layer.update()
            raw_scores = {}
            for side in SIDES:
                rgba = render_side_rgba(ob, cam_obj, side, tmp_png)
                raw_scores[side] = compute_facade_detail(rgba)
            ob.hide_render = True
            ob.location = saved_loc

            best_side = max(SIDES, key=lambda s: raw_scores[s])
            best_val = raw_scores[best_side]
            if best_val > 1e-8:
                norm_scores = {s: round(raw_scores[s] / best_val, 3) for s in SIDES}
            else:
                norm_scores = {s: 1.0 for s in SIDES}
            entry['sides'] = norm_scores
            entry['front'] = best_side
            entry['blank'] = [s for s in SIDES if norm_scores[s] < BLANK_THRESHOLD]
    finally:
        if os.path.exists(tmp_png):
            os.remove(tmp_png)
        for ob in buildings:
            ob.hide_render = False
        bpy.data.objects.remove(cam_obj, do_unlink=True)


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    p = argparse.ArgumentParser(description='Prepare Polish building set GLB + JSON.')
    p.add_argument('--downloads-dir', default=os.path.join('tools', 'blender', 'external', 'downloads'))
    p.add_argument('--out-dir', default=os.path.join('public', 'models', 'rts', 'buildings'))
    p.add_argument('--preview-dir', default=os.path.join('tools', 'blender', 'out'))
    p.add_argument('--max-tex', type=int, default=512, help='Maximum texture resolution on long side (512..1024)')
    return p.parse_args(argv)


def main():
    args = parse_args()
    downloads_dir = os.path.abspath(args.downloads_dir)
    out_dir = os.path.abspath(args.out_dir)
    preview_dir = os.path.abspath(args.preview_dir)
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(preview_dir, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)

    tmp_dir = tempfile.mkdtemp(prefix='pl_build_')
    try:
        entries: list[tuple[bpy.types.Object, int, bool]] = []
        for ob, guess in build_estate_blocks(downloads_dir):
            entries.append((ob, guess, False))
        for ob, guess in build_panel_blocks(downloads_dir, tmp_dir=tmp_dir):
            entries.append((ob, guess, False))
        for ob, guess in build_farmstead(downloads_dir):
            entries.append((ob, guess, True))
        for ob, guess in build_brick_houses(downloads_dir, tmp_dir=tmp_dir):
            entries.append((ob, guess, True))
        for ob, guess in build_cottages(downloads_dir):
            entries.append((ob, guess, True))

        buildings = []
        catalog = []
        for ob, guess, align_yaw in entries:
            info = align_and_ground(ob, guess, align_yaw=align_yaw)
            buildings.append(ob)
            catalog.append(info)

        gap = FILTER_CONFIG['row_gap_m']
        total_w = sum(item['w'] for item in catalog) + gap * max(0, len(catalog) - 1)
        cursor_x = -0.5 * total_w
        for ob, item in zip(buildings, catalog):
            ob.location = (cursor_x + 0.5 * item['w'], 0.0, 0.0)
            cursor_x += item['w'] + gap
        bpy.context.view_layer.update()

        for img in list(bpy.data.images):
            if img.users == 0:
                bpy.data.images.remove(img)
        for mat in list(bpy.data.materials):
            if mat.users == 0:
                bpy.data.materials.remove(mat)

        converted = prepare_textures_jpeg(args.max_tex, tmp_dir=tmp_dir)
        print(f'[pl_set] textures converted/downscaled (max {args.max_tex}px): {converted}')

        glb_path = os.path.join(out_dir, 'pl_set.glb')
        bpy.ops.export_scene.gltf(
            filepath=glb_path,
            export_format='GLB',
            export_yup=True,
            export_apply=True,
            export_image_format='JPEG',
            export_jpeg_quality=82,
            export_unused_images=False,
            export_cameras=False,
            export_lights=False,
        )
        write_glb_asset_extras(glb_path, ASSET_EXTRAS)
        glb_bytes = os.path.getsize(glb_path)

        compute_facade_sides(buildings, catalog)

        json_path = os.path.join(out_dir, 'pl_set.json')
        with open(json_path, 'w', encoding='utf-8') as fp:
            json.dump(catalog, fp, indent=2)
            fp.write('\n')

        preview_path = os.path.join(preview_dir, 'pl_set_preview.png')
        render_preview(buildings, preview_path)

        total_tris = sum(item['tris'] for item in catalog)
        kind_counts = dict(sorted(Counter(item['guess'] for item in catalog).items()))
        print(
            f'[pl_set] SUMMARY: buildings={len(catalog)} '
            f'glb_size={glb_bytes} ({glb_bytes / (1024 * 1024):.2f} MiB) '
            f'total_tris={total_tris} kind_counts={kind_counts}'
        )
        for item in catalog:
            print(
                f"  {item['name']:16s} w={item['w']:5.2f} d={item['d']:5.2f} h={item['h']:5.2f} "
                f"tris={item['tris']:4d} guess={item['guess']} front={item['front']} blank={item['blank']}"
            )
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == '__main__':
    main()
