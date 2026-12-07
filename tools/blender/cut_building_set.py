"""Cut a low-poly Sketchfab building set GLB into individual building nodes for the RTS.

Usage:
    blender -b --python tools/blender/cut_building_set.py -- <input.glb> <prefix> \
        [--out-dir public/models/rts/buildings] [--preview-dir tools/blender/out] [--scale AUTO]

For a given set GLB and prefix (e.g. rural, brown, down):
1. Imports the GLB, records top-level hierarchy groups, clears parents (keeping world
   transforms), and applies all transforms without joining meshes yet.
2. Groups meshes into buildings by top transform node children (or falls back to 2D
   footprint clustering within 0.5 m if hierarchy yields fewer than 5 groups). Drops
   tiny props (< 2 x 2 m footprint) and large flat ground planes (h < 0.3 m, span > 40 m).
3. Keeps real-world metre units (auto-scales if typical building heights indicate
   non-metre units, or uses --scale if specified) and reports the scale factor.
4. Joins each building into `<prefix>_<NN>`, aligns its longest vertical facade with the
   X/Y axes (without forcing w >= d), puts its origin at its footprint centre on the
   ground (x=0, y=0, z=0), and measures w (X), d (Y), h (Z) and triangle count.
5. Lays all buildings in a row along X with 5 m gaps (node translation holds the offset).
6. Downscales any texture larger than 1024 px on its long side while keeping its format.
7. Exports `<out-dir>/<prefix>.glb` (Y-up, modifiers applied, embedded images, no lights/cameras).
8. Writes `<out-dir>/<prefix>.json` with [{name, w, d, h, tris, guess}, ...] using
   data-driven classification rules, and renders a 1600x900 45-degree overhead preview
   to `<preview-dir>/<prefix>_preview.png`.
"""

import argparse
from collections import Counter
import json
import math
import os
import re
import statistics
import sys
import tempfile

import bpy
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# Data-driven building kind classification rules (matches Building.kind in mapgen.ts):
#   0 = house (2 storeys, pitched roof)
#   1 = shed / garage / trailer
#   2 = flats / offices (4-5 storeys or wide block)
#   3 = shop / diner / commercial (low/flat roof)
#   4 = warehouse / industrial hall / quonset
#   5 = church
#   6 = tower block (high-rise)
#   7 = terraced / town house (3-storey narrow)
#
# Each rule is checked in order; the first matching rule returns its `kind`.
# Supported keys per rule dict:
#   min_area, max_area   : footprint w * d (m^2)
#   min_h, max_h         : height h (m)
#   min_front, max_front : narrower horizontal side min(w, d) (m)
#   min_w, max_w         : X width w (m)
#   tall_roof            : bool (True if steep pitched roof area ratio >= 0.35)
#   curved_roof          : bool (True if barrel/arched roof like a quonset hut)
#   name_contains        : tuple/list of substrings matched against source node name
#   any                  : list of sub-rule dicts (matches if any sub-rule matches)
# ---------------------------------------------------------------------------
GUESS_RULES = {
    'rural': [
        {
            'kind': 4,  # warehouse: big hall over 300 m^2 or quonset hut
            'any': [
                {'min_area': 300.0},
                {'curved_roof': True},
                {'name_contains': ['quonset']},
            ],
        },
        {
            'kind': 1,  # shed / garage / trailer: < 120 m^2 and h < 6 m with no tall roof
            'max_area': 120.0,
            'max_h': 6.0,
            'tall_roof': False,
        },
        {
            'kind': 0,  # 2-storey house shape (pitched roof)
            'min_h': 6.0,
            'tall_roof': True,
        },
        {
            'kind': 3,  # flat-roofed / shallow-roofed shop, diner, gas station
        },
    ],
    'brown': [
        {
            'kind': 7,  # 3-storey narrow town house (front under 12 m)
            'max_front': 12.0,
            'max_h': 16.0,
        },
        {
            'kind': 2,  # 4-5 storeys or wider block of flats
        },
    ],
    'down': [
        {
            'kind': 3,  # under 12 m -> shop / commercial
            'max_h': 12.0,
        },
        {
            'kind': 2,  # 12-24 m -> flats / offices
            'min_h': 12.0,
            'max_h': 24.0,
        },
        {
            'kind': 6,  # over 24 m -> tower block
            'min_h': 24.0,
        },
    ],
    'default': [
        {'kind': 6, 'min_h': 24.0},
        {'kind': 2, 'min_h': 12.0},
        {'kind': 4, 'min_area': 300.0},
        {'kind': 1, 'max_area': 120.0, 'max_h': 6.0, 'tall_roof': False},
        {'kind': 0, 'tall_roof': True},
        {'kind': 3},
    ],
}

FILTER_CONFIG = {
    'min_prop_side_m': 2.0,       # drop props with both w < 2 m and d < 2 m
    'ground_max_h_m': 0.3,        # flat ground plane max height
    'ground_min_span_m': 40.0,    # flat ground plane min horizontal span
    'cluster_gap_m': 0.5,         # 2D footprint overlap/touch tolerance
    'min_hierarchy_groups': 5,    # fall back to 2D clustering if fewer than 5 groups
    'row_gap_m': 5.0,             # X spacing between buildings in exported GLB
    'max_tex_px': 1024,           # maximum texture resolution on long side
}


def natural_key(text: str):
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r'(\d+)', text)]


def rule_matches(rule: dict, feat: dict) -> bool:
    if 'any' in rule:
        if not any(rule_matches(sub, feat) for sub in rule['any']):
            return False
    if 'min_area' in rule and feat['area'] <= rule['min_area']:
        return False
    if 'max_area' in rule and feat['area'] >= rule['max_area']:
        return False
    if 'min_h' in rule and feat['h'] < rule['min_h']:
        return False
    if 'max_h' in rule and feat['h'] >= rule['max_h']:
        return False
    if 'min_front' in rule and feat['front'] < rule['min_front']:
        return False
    if 'max_front' in rule and feat['front'] >= rule['max_front']:
        return False
    if 'min_w' in rule and feat['w'] < rule['min_w']:
        return False
    if 'max_w' in rule and feat['w'] >= rule['max_w']:
        return False
    if 'tall_roof' in rule and feat['tall_roof'] is not rule['tall_roof']:
        return False
    if 'curved_roof' in rule and feat['curved_roof'] is not rule['curved_roof']:
        return False
    if 'name_contains' in rule:
        low = feat['src_name'].lower()
        if not any(sub.lower() in low for sub in rule['name_contains']):
            return False
    return True


def guess_building_kind(prefix: str, feat: dict) -> int:
    rules = GUESS_RULES.get(prefix, GUESS_RULES['default'])
    for rule in rules:
        if rule_matches(rule, feat):
            return int(rule['kind'])
    return 3


def world_bounds_of_meshes(meshes):
    xs, ys, zs = [], [], []
    for m in meshes:
        mw = m.matrix_world
        for v in m.data.vertices:
            co = mw @ v.co
            xs.append(co.x)
            ys.append(co.y)
            zs.append(co.z)
    lo = Vector((min(xs), min(ys), min(zs)))
    hi = Vector((max(xs), max(ys), max(zs)))
    return lo, hi


def is_ground_plane(lo: Vector, hi: Vector) -> bool:
    size = hi - lo
    return size.z < FILTER_CONFIG['ground_max_h_m'] and max(size.x, size.y) > FILTER_CONFIG['ground_min_span_m']


def is_tiny_prop(lo: Vector, hi: Vector) -> bool:
    size = hi - lo
    lim = FILTER_CONFIG['min_prop_side_m']
    return size.x < lim and size.y < lim


def collect_descendant_meshes(node):
    out = []
    stack = [node]
    while stack:
        cur = stack.pop()
        if cur.type == 'MESH' and len(cur.data.vertices) > 0:
            out.append(cur)
        stack.extend(cur.children)
    return out


def find_hierarchy_groups():
    roots = [o for o in bpy.context.scene.objects if o.parent is None]
    if not roots:
        return []
    # Walk down single-child wrapper nodes (Sketchfab_model -> *.fbx -> RootNode)
    top = roots[0]
    while len(roots) == 1 and top.type != 'MESH' and len(top.children) == 1:
        top = top.children[0]

    candidates = top.children if len(roots) == 1 else roots
    groups = []
    for ch in sorted(candidates, key=lambda o: natural_key(o.name)):
        ms = collect_descendant_meshes(ch)
        if ms:
            groups.append((ch.name, ms))
    return groups


def cluster_meshes_2d(meshes, gap: float):
    boxes = []
    for m in meshes:
        lo, hi = world_bounds_of_meshes([m])
        boxes.append((lo, hi))

    n = len(meshes)
    parent = list(range(n))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i, j):
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[rj] = ri

    for i in range(n):
        lo_i, hi_i = boxes[i]
        for j in range(i + 1, n):
            lo_j, hi_j = boxes[j]
            if (lo_i.x - gap <= hi_j.x and lo_j.x - gap <= hi_i.x and
                    lo_i.y - gap <= hi_j.y and lo_j.y - gap <= hi_i.y):
                union(i, j)

    clusters = {}
    for i, m in enumerate(meshes):
        clusters.setdefault(find(i), []).append(m)

    ordered = []
    for comp in clusters.values():
        lo, hi = world_bounds_of_meshes(comp)
        cx, cy = 0.5 * (lo.x + hi.x), 0.5 * (lo.y + hi.y)
        ordered.append(((round(cy, 1), round(cx, 1)), comp[0].name, comp))
    ordered.sort(key=lambda item: item[0])
    return [(name, comp) for _, name, comp in ordered]


def detect_scale_factor(groups, scale_arg: str) -> float:
    if scale_arg.upper() != 'AUTO':
        return float(scale_arg)
    heights = []
    for _, ms in groups:
        lo, hi = world_bounds_of_meshes(ms)
        heights.append(hi.z - lo.z)
    if not heights:
        return 1.0
    med_h = statistics.median(heights)
    # Typical 1-2 storey buildings are ~3-8 m; high-rises up to ~100 m.
    # If median height is under 2.5 units (e.g. a 2-storey house under 3 units tall),
    # scale up so a storey is ~3 m; if in centimetres (> 250), scale down to metres.
    if med_h < 2.5:
        # Estimate ~1.5 storeys for median small building => ~4.5 m target
        return round(4.5 / max(med_h, 1e-4), 4)
    if med_h > 250.0:
        return 0.01
    return 1.0


def dominant_facade_yaw_rad(mesh_obj) -> float:
    """Find yaw angle in (-pi/4, pi/4] to align the longest vertical facade with X/Y axes.

    Does NOT rotate by 90 degrees when already axis-aligned (w >= d is not forced).
    """
    me = mesh_obj.data
    verts = me.vertices
    # Histogram over [0, 90) degrees at 1-degree resolution
    bins = [0.0] * 90
    samples = []
    for poly in me.polygons:
        nrm = poly.normal
        if abs(nrm.z) >= 0.3:
            continue
        horiz = math.hypot(nrm.x, nrm.y)
        if horiz < 0.5 or poly.area <= 1e-4:
            continue
        deg = math.degrees(math.atan2(nrm.y, nrm.x)) % 90.0
        b = int(round(deg)) % 90
        bins[b] += poly.area
        samples.append((deg, poly.area))

    if not samples:
        return 0.0

    # Smooth circularly over +-1 degree bin to avoid boundary split around 0/90
    smoothed = [bins[(i - 1) % 90] + bins[i] + bins[(i + 1) % 90] for i in range(90)]
    peak_bin = max(range(90), key=lambda i: smoothed[i])
    peak_deg = peak_bin if peak_bin <= 45 else peak_bin - 90

    # Refine with weighted average of wall normals within 3 degrees of peak_deg (mod 90)
    num = 0.0
    den = 0.0
    for deg, area in samples:
        diff = ((deg - peak_deg + 45.0) % 90.0) - 45.0
        if abs(diff) <= 3.0:
            num += (peak_deg + diff) * area
            den += area

    yaw_deg = (num / den) if den > 0.0 else float(peak_deg)
    if yaw_deg > 45.0:
        yaw_deg -= 90.0
    elif yaw_deg <= -45.0:
        yaw_deg += 90.0

    if abs(yaw_deg) < 0.5:
        return 0.0
    return math.radians(yaw_deg)


def analyze_roof_features(mesh_obj, w: float, d: float, h: float, src_name: str) -> dict:
    """Extract geometric roof and footprint metrics for data-driven kind guessing."""
    me = mesh_obj.data
    verts = me.vertices
    flat_area = 0.0
    steep_area = 0.0
    slope_bands = Counter()

    for poly in me.polygons:
        nz = poly.normal.z
        if nz <= 0.25 or poly.area <= 1e-3:
            continue
        cz = sum(verts[vi].co.z for vi in poly.vertices) / len(poly.vertices)
        if cz < 0.35 * h:
            continue
        if nz >= 0.90:
            flat_area += poly.area
        else:
            steep_area += poly.area
            # Quantize nz into 0.10 bands to detect smooth barrel-vaulted roofs (quonset)
            band = int(nz * 10.0)
            slope_bands[band] += poly.area

    total_roof = flat_area + steep_area
    tall_roof_ratio = (steep_area / total_roof) if total_roof > 1e-3 else 0.0
    significant_bands = [b for b, a in slope_bands.items() if a >= 3.0]
    curved_roof = len(significant_bands) >= 4 and tall_roof_ratio >= 0.45

    return {
        'w': w,
        'd': d,
        'h': h,
        'area': w * d,
        'front': min(w, d),
        'tall_roof': tall_roof_ratio >= 0.35,
        'tall_roof_ratio': tall_roof_ratio,
        'curved_roof': curved_roof,
        'src_name': src_name,
    }


def join_meshes_into_building(meshes, name: str):
    bpy.ops.object.select_all(action='DESELECT')
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    return ob


def downscale_textures(max_px: int) -> int:
    resized = 0
    fmt_ext = {
        'JPEG': '.jpg',
        'PNG': '.png',
        'WEBP': '.webp',
        'TARGA': '.tga',
        'BMP': '.bmp',
    }
    for img in list(bpy.data.images):
        if img.users == 0:
            continue
        w, h = img.size[0], img.size[1]
        long_side = max(w, h)
        if long_side <= max_px or long_side == 0:
            continue
        factor = max_px / float(long_side)
        new_w = max(1, int(round(w * factor)))
        new_h = max(1, int(round(h * factor)))
        orig_fmt = img.file_format or 'PNG'
        ext = fmt_ext.get(orig_fmt, '.png')

        img.scale(new_w, new_h)
        # Re-pack in the original image format so JPEG stays JPEG on GLB export
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
            tmp_path = tmp.name
        try:
            img.filepath_raw = tmp_path
            img.file_format = orig_fmt
            img.save()
            img.reload()
            img.pack()
        finally:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        resized += 1
        print(f'  downscaled {img.name}: {w}x{h} -> {new_w}x{new_h} ({orig_fmt})')
    return resized


def render_preview(buildings, preview_path: str):
    """Render a 1600x900 Workbench preview from above at 45 degrees elevation."""
    os.makedirs(os.path.dirname(os.path.abspath(preview_path)), exist_ok=True)
    scn = bpy.context.scene
    scn.render.engine = 'BLENDER_WORKBENCH'
    scn.render.resolution_x = 1600
    scn.render.resolution_y = 900
    scn.render.resolution_percentage = 100
    scn.render.film_transparent = False

    shading = scn.display.shading
    shading.light = 'STUDIO'
    shading.color_type = 'TEXTURE'
    shading.show_backface_culling = False
    shading.show_cavity = True
    shading.show_shadows = True

    if scn.world is None:
        scn.world = bpy.data.worlds.new('PreviewWorld')
    scn.world.color = (0.18, 0.20, 0.23)

    # Camera at 45 degrees from above, angled diagonally in azimuth so the X-row
    # fills the 16:9 frame while clearly showing front/side facades and roofs.
    elev_rad = math.radians(45.0)
    azim_rad = math.radians(-32.0)
    # In Blender, default camera looks along -Z with +Y up.
    # Rotate X by 45 deg (looking down at 45 deg from above) and Z by azim_rad.
    rot_euler = Euler((math.radians(45.0), 0.0, azim_rad), 'XYZ')
    cam_mat = rot_euler.to_matrix()
    cam_right = cam_mat @ Vector((1.0, 0.0, 0.0))
    cam_up = cam_mat @ Vector((0.0, 1.0, 0.0))
    cam_back = cam_mat @ Vector((0.0, 0.0, 1.0))  # opposite to look direction (-Z)

    # Project all 8 corners of every building's world bounding box onto camera plane
    us, vs, ws = [], [], []
    for ob in buildings:
        for corner in ob.bound_box:
            p = ob.matrix_world @ Vector(corner)
            us.append(p.dot(cam_right))
            vs.append(p.dot(cam_up))
            ws.append(p.dot(cam_back))

    u_mid = 0.5 * (min(us) + max(us))
    v_mid = 0.5 * (min(vs) + max(vs))
    w_max = max(ws)
    u_span = max(us) - min(us)
    v_span = max(vs) - min(vs)

    aspect = 1600.0 / 900.0
    ortho_scale = max(u_span, v_span * aspect) * 1.08

    cam_data = bpy.data.cameras.new('PreviewCamera')
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = max(ortho_scale, 10.0)
    cam_data.clip_start = 0.5
    cam_data.clip_end = max(5000.0, (max(ws) - min(ws)) + 1000.0)

    dist = w_max + 250.0
    cam_pos = cam_right * u_mid + cam_up * v_mid + cam_back * dist

    cam_obj = bpy.data.objects.new('PreviewCamera', cam_data)
    scn.collection.objects.link(cam_obj)
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = rot_euler
    scn.camera = cam_obj

    scn.render.image_settings.file_format = 'PNG'
    scn.render.filepath = os.path.abspath(preview_path)
    bpy.ops.render.render(write_still=True)


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    parser = argparse.ArgumentParser(description='Cut a building set GLB into single buildings.')
    parser.add_argument('src', help='Path to input .glb file')
    parser.add_argument('prefix', help='Building prefix (e.g. rural, brown, down)')
    parser.add_argument(
        '--out-dir',
        default=os.path.join('public', 'models', 'rts', 'buildings'),
        help='Output directory for <prefix>.glb and <prefix>.json',
    )
    parser.add_argument(
        '--preview-dir',
        default=os.path.join('tools', 'blender', 'out'),
        help='Output directory for <prefix>_preview.png',
    )
    parser.add_argument(
        '--scale',
        default='AUTO',
        help='Scale factor or AUTO to keep/detect metre units',
    )
    return parser.parse_args(argv)


def main():
    args = parse_args()
    src = os.path.abspath(args.src)
    prefix = args.prefix
    out_dir = os.path.abspath(args.out_dir)
    preview_dir = os.path.abspath(args.preview_dir)
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(preview_dir, exist_ok=True)

    # 1. Clean scene, import GLB, record hierarchy before clearing parents, then apply transforms
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src)

    raw_hierarchy_groups = find_hierarchy_groups()

    all_meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH' and len(o.data.vertices) > 0]
    if not all_meshes:
        raise RuntimeError(f'No non-empty mesh objects found in {src}')

    bpy.ops.object.select_all(action='DESELECT')
    for o in all_meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = all_meshes[0]
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.select_all(action='DESELECT')

    # Remove empties, lights, cameras, and empty meshes right away
    for o in list(bpy.context.scene.objects):
        if o.type != 'MESH' or len(o.data.vertices) == 0:
            bpy.data.objects.remove(o, do_unlink=True)

    # 2. Drop flat ground/terrain planes before grouping; group by hierarchy or 2D clustering
    ground_meshes = set()
    for o in list(bpy.context.scene.objects):
        lo, hi = world_bounds_of_meshes([o])
        if is_ground_plane(lo, hi):
            print(f'  dropping ground plane mesh: {o.name}')
            ground_meshes.add(o)

    for o in ground_meshes:
        bpy.data.objects.remove(o, do_unlink=True)

    surviving = set(bpy.context.scene.objects)

    def filter_groups(groups):
        kept, dropped = [], []
        for gname, ms in groups:
            valid_ms = [m for m in ms if m in surviving]
            if not valid_ms:
                continue
            lo, hi = world_bounds_of_meshes(valid_ms)
            if is_ground_plane(lo, hi) or is_tiny_prop(lo, hi):
                dropped.extend(valid_ms)
            else:
                kept.append((gname, valid_ms))
        return kept, dropped

    groups, dropped_meshes = filter_groups(raw_hierarchy_groups)
    grouping_mode = 'hierarchy'
    if len(groups) < FILTER_CONFIG['min_hierarchy_groups']:
        grouping_mode = '2d_footprint_cluster'
        clustered = cluster_meshes_2d(list(surviving), FILTER_CONFIG['cluster_gap_m'])
        groups, dropped_meshes = filter_groups(clustered)

    for m in dropped_meshes:
        if m.name in bpy.data.objects:
            print(f'  dropping tiny prop / ground mesh: {m.name}')
            bpy.data.objects.remove(m, do_unlink=True)

    # Also remove any stray meshes not assigned to a kept group
    kept_set = {m for _, ms in groups for m in ms}
    for o in list(bpy.context.scene.objects):
        if o not in kept_set:
            bpy.data.objects.remove(o, do_unlink=True)

    print(f'[{prefix}] grouped {len(groups)} buildings via {grouping_mode}')

    # 3. Check metre scale and scale if needed
    scale_factor = detect_scale_factor(groups, args.scale)
    print(f'[{prefix}] scale_factor = {scale_factor}')
    if abs(scale_factor - 1.0) > 1e-6:
        bpy.ops.object.select_all(action='DESELECT')
        for o in kept_set:
            o.select_set(True)
            o.scale = (scale_factor, scale_factor, scale_factor)
        bpy.context.view_layer.objects.active = next(iter(kept_set))
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bpy.ops.object.select_all(action='DESELECT')

    # 4. Join each building, align longest facade to X/Y, centre footprint at (0,0) and base at z=0
    buildings = []
    catalog = []
    total_tris = 0

    for idx, (src_name, ms) in enumerate(groups, start=1):
        bname = f'{prefix}_{idx:02d}'
        ob = join_meshes_into_building(ms, bname)

        # Align longest vertical facade with X/Y axes (mod 90 deg; does not force w >= d)
        yaw = dominant_facade_yaw_rad(ob)
        if abs(yaw) > 0.0:
            rot_mat = Matrix.Rotation(-yaw, 4, 'Z')
            ob.data.transform(rot_mat)
            ob.data.update()

        # Shift mesh vertices so footprint centre is (0, 0) and lowest vertex is z = 0
        xs = [v.co.x for v in ob.data.vertices]
        ys = [v.co.y for v in ob.data.vertices]
        zs = [v.co.z for v in ob.data.vertices]
        xmin, xmax = min(xs), max(xs)
        ymin, ymax = min(ys), max(ys)
        zmin, zmax = min(zs), max(zs)

        cx = 0.5 * (xmin + xmax)
        cy = 0.5 * (ymin + ymax)
        ob.data.transform(Matrix.Translation(Vector((-cx, -cy, -zmin))))
        ob.data.update()
        bpy.context.view_layer.update()

        # Ensure object transform is identity and origin sits at footprint centre on the ground (0,0,0)
        ob.location = (0.0, 0.0, 0.0)
        ob.rotation_euler = (0.0, 0.0, 0.0)
        ob.scale = (1.0, 1.0, 1.0)
        bpy.context.scene.cursor.location = (0.0, 0.0, 0.0)
        bpy.ops.object.select_all(action='DESELECT')
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.origin_set(type='ORIGIN_CURSOR')

        w = xmax - xmin
        d = ymax - ymin
        h = zmax - zmin

        ob.data.calc_loop_triangles()
        tris = len(ob.data.loop_triangles)
        total_tris += tris

        feat = analyze_roof_features(ob, w, d, h, src_name)
        guess = guess_building_kind(prefix, feat)

        buildings.append(ob)
        catalog.append({
            'name': bname,
            'w': round(w, 2),
            'd': round(d, 2),
            'h': round(h, 2),
            'tris': tris,
            'guess': guess,
        })

    # 5. Lay all buildings in a row along X with 5 m gaps (node translation holds the offset)
    gap = FILTER_CONFIG['row_gap_m']
    total_row_width = sum(item['w'] for item in catalog) + gap * max(0, len(catalog) - 1)
    cursor_x = -0.5 * total_row_width
    for ob, item in zip(buildings, catalog):
        bw = item['w']
        ob.location = (cursor_x + 0.5 * bw, 0.0, 0.0)
        cursor_x += bw + gap

    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action='DESELECT')

    # 6. Downscale textures to at most 1024 px on long side, keeping format
    resized_count = downscale_textures(FILTER_CONFIG['max_tex_px'])
    print(f'[{prefix}] textures downscaled: {resized_count}')

    # 7. Export GLB (Y-up, apply modifiers, images embedded, no cameras/lights)
    glb_path = os.path.join(out_dir, f'{prefix}.glb')
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_image_format='AUTO',
        export_unused_images=False,
        export_cameras=False,
        export_lights=False,
    )
    glb_bytes = os.path.getsize(glb_path)

    # 8. Write JSON catalog
    json_path = os.path.join(out_dir, f'{prefix}.json')
    with open(json_path, 'w', encoding='utf-8') as fp:
        json.dump(catalog, fp, indent=2)
        fp.write('\n')

    # Render preview PNG after GLB export so camera never enters the GLB
    preview_path = os.path.join(preview_dir, f'{prefix}_preview.png')
    render_preview(buildings, preview_path)

    kind_counts = dict(sorted(Counter(item['guess'] for item in catalog).items()))
    print(
        f'[{prefix}] SUMMARY: buildings={len(catalog)} '
        f'glb_size={glb_bytes} ({glb_bytes / (1024 * 1024):.2f} MiB) '
        f'total_tris={total_tris} scale_factor={scale_factor} '
        f'kind_counts={kind_counts}'
    )


if __name__ == '__main__':
    main()
