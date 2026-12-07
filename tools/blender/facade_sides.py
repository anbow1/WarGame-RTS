"""Detect which sides (+x, -x, +z, -z in glTF space) of each building carry windows.

Usage:
    blender -b --python tools/blender/facade_sides.py -- [--sets rural brown down]

Imports each <prefix>.glb from --dir (default: public/models/rts/buildings), isolates each
building node, renders four 256x256 orthographic side views (+x, -x, +z, -z in glTF model
space) with Workbench textured shading, computes window detail via interior Laplacian /
gradient contrast normalised by facade pixel area, and updates <prefix>.json with:
    sides: { px, nx, pz, nz }   (0..1 relative to that building's best side)
    front: "px" | "nx" | "pz" | "nz"
    blank: [...]                (sides with score < 0.35 * best)

Also saves a contact sheet of the four side renders for brown_01..brown_06 to
tools/blender/out/brown_sides_contact.png without modifying any .glb files.
"""

import argparse
import json
import os
import sys
import tempfile

import bpy
from mathutils import Vector
import numpy as np


SIDES = ('px', 'nx', 'pz', 'nz')

# glTF -> Blender coordinate mapping (cut_building_set exports with export_yup=True):
#   glTF +X -> Blender +X (camera looks along -X)
#   glTF -X -> Blender -X (camera looks along +X)
#   glTF +Z -> Blender -Y (camera looks along +Y)
#   glTF -Z -> Blender +Y (camera looks along -Y)
SIDE_VIEW_DIRS = {
    'px': Vector((-1.0, 0.0, 0.0)),
    'nx': Vector((1.0, 0.0, 0.0)),
    'pz': Vector((0.0, 1.0, 0.0)),
    'nz': Vector((0.0, -1.0, 0.0)),
}

BLANK_THRESHOLD = 0.35
RENDER_SIZE = 256

# Minimal 5x7 bitmap font (columns of 7-bit masks) for contact sheet labels
FONT_5X7 = {
    ' ': (0x00, 0x00, 0x00, 0x00, 0x00),
    '_': (0x40, 0x40, 0x40, 0x40, 0x40),
    '-': (0x08, 0x08, 0x08, 0x08, 0x08),
    '.': (0x00, 0x60, 0x60, 0x00, 0x00),
    ':': (0x00, 0x36, 0x36, 0x00, 0x00),
    '0': (0x3E, 0x51, 0x49, 0x45, 0x3E),
    '1': (0x00, 0x42, 0x7F, 0x40, 0x00),
    '2': (0x42, 0x61, 0x51, 0x49, 0x46),
    '3': (0x21, 0x41, 0x45, 0x4B, 0x31),
    '4': (0x18, 0x14, 0x12, 0x7F, 0x10),
    '5': (0x27, 0x45, 0x45, 0x45, 0x39),
    '6': (0x3C, 0x4A, 0x49, 0x49, 0x30),
    '7': (0x01, 0x71, 0x09, 0x05, 0x03),
    '8': (0x36, 0x49, 0x49, 0x49, 0x36),
    '9': (0x06, 0x49, 0x49, 0x29, 0x1E),
    'a': (0x20, 0x54, 0x54, 0x54, 0x78),
    'b': (0x7F, 0x48, 0x44, 0x44, 0x38),
    'c': (0x38, 0x44, 0x44, 0x44, 0x20),
    'd': (0x38, 0x44, 0x44, 0x48, 0x7F),
    'e': (0x38, 0x54, 0x54, 0x54, 0x18),
    'f': (0x08, 0x7E, 0x09, 0x01, 0x02),
    'g': (0x0C, 0x52, 0x52, 0x52, 0x3E),
    'k': (0x7F, 0x10, 0x28, 0x44, 0x00),
    'l': (0x00, 0x41, 0x7F, 0x40, 0x00),
    'n': (0x7C, 0x08, 0x04, 0x04, 0x78),
    'o': (0x38, 0x44, 0x44, 0x44, 0x38),
    'p': (0x7C, 0x14, 0x14, 0x14, 0x08),
    'r': (0x7C, 0x08, 0x04, 0x04, 0x08),
    's': (0x48, 0x54, 0x54, 0x54, 0x20),
    't': (0x04, 0x3F, 0x44, 0x40, 0x20),
    'u': (0x3C, 0x40, 0x40, 0x20, 0x7C),
    'w': (0x3C, 0x40, 0x30, 0x40, 0x3C),
    'x': (0x44, 0x28, 0x10, 0x28, 0x44),
    'z': (0x44, 0x64, 0x54, 0x4C, 0x44),
    'F': (0x7F, 0x09, 0x09, 0x09, 0x01),
    'B': (0x7F, 0x49, 0x49, 0x49, 0x36),
    '[': (0x00, 0x7F, 0x41, 0x41, 0x00),
    ']': (0x00, 0x41, 0x41, 0x7F, 0x00),
}


def draw_text(img: np.ndarray, x: int, y: int, text: str, color=(1.0, 1.0, 1.0), scale: int = 2) -> None:
    h, w, _ = img.shape
    cx = x
    for ch in text:
        glyph = FONT_5X7.get(ch, FONT_5X7[' '])
        for col_i, bits in enumerate(glyph):
            for row_i in range(7):
                if bits & (1 << row_i):
                    px0 = cx + col_i * scale
                    py0 = y + row_i * scale
                    px1 = min(w, px0 + scale)
                    py1 = min(h, py0 + scale)
                    if px0 < w and py0 < h and px1 > 0 and py1 > 0:
                        img[max(0, py0):py1, max(0, px0):px1, :3] = color
        cx += 6 * scale


def setup_render_scene(res: int) -> bpy.types.Object:
    scn = bpy.context.scene
    scn.render.engine = 'BLENDER_WORKBENCH'
    scn.render.resolution_x = res
    scn.render.resolution_y = res
    scn.render.resolution_percentage = 100
    scn.render.film_transparent = True
    scn.render.image_settings.file_format = 'PNG'
    scn.render.image_settings.color_mode = 'RGBA'

    shading = scn.display.shading
    shading.light = 'STUDIO'
    shading.color_type = 'TEXTURE'
    shading.show_backface_culling = False
    shading.show_cavity = True
    shading.show_shadows = False

    cam_data = bpy.data.cameras.new('FacadeCam')
    cam_data.type = 'ORTHO'
    cam_obj = bpy.data.objects.new('FacadeCam', cam_data)
    scn.collection.objects.link(cam_obj)
    scn.camera = cam_obj
    return cam_obj


def world_bbox(ob: bpy.types.Object) -> tuple[Vector, Vector]:
    pts = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi


def render_side_rgba(ob: bpy.types.Object, cam_obj: bpy.types.Object, side: str, tmp_png: str) -> np.ndarray:
    lo, hi = world_bbox(ob)
    center = 0.5 * (lo + hi)
    size = hi - lo
    dist = max(size.x, size.y, size.z) * 2.0 + 10.0

    view_dir = SIDE_VIEW_DIRS[side]
    # Place camera on the side facing back towards the building centre
    cam_obj.location = center - view_dir * dist
    cam_obj.rotation_euler = view_dir.to_track_quat('-Z', 'Y').to_euler()
    # Keep the same meters-per-pixel scale across all 4 sides of the building
    cam_obj.data.ortho_scale = max(size.x, size.y, size.z, 1.0) * 1.08
    cam_obj.data.clip_start = 0.1
    cam_obj.data.clip_end = dist * 4.0

    scn = bpy.context.scene
    scn.render.filepath = tmp_png
    bpy.ops.render.render(write_still=True)

    img = bpy.data.images.load(tmp_png, check_existing=False)
    try:
        w, h = img.size[0], img.size[1]
        arr = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(arr)
        # Flip vertically so row 0 is top of image
        return arr.reshape((h, w, 4))[::-1].copy()
    finally:
        bpy.data.images.remove(img)


def compute_facade_detail(rgba: np.ndarray) -> float:
    """Measure window detail inside the building silhouette as mean absolute Laplacian
    plus strong-gradient density after a 3x3 box blur (suppresses 1-px brick grain),
    normalised by interior facade pixel area."""
    rgb = rgba[..., :3]
    alpha = rgba[..., 3] > 0.95

    # Erode alpha by 3 px so silhouette/roofline boundary jumps are excluded after 3x3 blur
    interior = (
        alpha[3:-3, 3:-3]
        & alpha[:-6, 3:-3]
        & alpha[6:, 3:-3]
        & alpha[3:-3, :-6]
        & alpha[3:-3, 6:]
    )
    area = int(interior.sum())
    if area < 16:
        return 0.0

    lum = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]

    # 3x3 box blur on the luminance image (shrinks by 1 px on each border)
    blur = (
        lum[:-2, :-2] + lum[:-2, 1:-1] + lum[:-2, 2:]
        + lum[1:-1, :-2] + lum[1:-1, 1:-1] + lum[1:-1, 2:]
        + lum[2:, :-2] + lum[2:, 1:-1] + lum[2:, 2:]
    ) / 9.0

    # Discrete 4-neighbour Laplacian and central-difference gradient on `blur` (aligned to 3:-3)
    c = blur[2:-2, 2:-2]
    lap = np.abs(
        blur[1:-3, 2:-2] + blur[3:-1, 2:-2] + blur[2:-2, 1:-3] + blur[2:-2, 3:-1] - 4.0 * c
    )
    gx = 0.5 * (blur[2:-2, 3:-1] - blur[2:-2, 1:-3])
    gy = 0.5 * (blur[3:-1, 2:-2] - blur[1:-3, 2:-2])
    grad = np.hypot(gx, gy)

    mean_lap = float(lap[interior].mean())
    strong_grad_frac = float((grad[interior] > 0.025).mean())
    return mean_lap + 0.25 * strong_grad_frac


def save_contact_sheet(rows: list[tuple[str, dict[str, np.ndarray], dict]], out_path: str) -> None:
    if not rows:
        return
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    cell = RENDER_SIZE
    pad = 8
    label_h = 26
    cols = len(SIDES)
    sheet_w = cols * cell + (cols + 1) * pad
    sheet_h = len(rows) * (cell + label_h) + pad

    canvas = np.full((sheet_h, sheet_w, 4), (0.14, 0.16, 0.19, 1.0), dtype=np.float32)

    for r_idx, (name, renders, info) in enumerate(rows):
        y0 = pad + r_idx * (cell + label_h)
        front = info['front']
        blank_set = set(info['blank'])
        for c_idx, side in enumerate(SIDES):
            x0 = pad + c_idx * (cell + pad)
            rgba = renders[side]
            # Composite over dark slate background
            bg = np.array([0.20, 0.22, 0.26], dtype=np.float32)
            a = rgba[..., 3:4]
            comp = rgba[..., :3] * a + bg * (1.0 - a)
            canvas[y0 + label_h:y0 + label_h + cell, x0:x0 + cell, :3] = comp

            # Border highlight: green = front, red = blank, light gray = exposed non-front
            if side == front:
                bcol = (0.2, 0.9, 0.3)
            elif side in blank_set:
                bcol = (0.9, 0.25, 0.25)
            else:
                bcol = (0.65, 0.68, 0.72)
            t = 3
            canvas[y0 + label_h:y0 + label_h + t, x0:x0 + cell, :3] = bcol
            canvas[y0 + label_h + cell - t:y0 + label_h + cell, x0:x0 + cell, :3] = bcol
            canvas[y0 + label_h:y0 + label_h + cell, x0:x0 + t, :3] = bcol
            canvas[y0 + label_h:y0 + label_h + cell, x0 + cell - t:x0 + cell, :3] = bcol

            tag = f'{name} {side} {info["sides"][side]:.2f}'
            if side == front:
                tag += ' [F]'
            elif side in blank_set:
                tag += ' [B]'
            draw_text(canvas, x0 + 4, y0 + 6, tag, color=bcol, scale=2)

    out_img = bpy.data.images.new('ContactSheet', width=sheet_w, height=sheet_h, alpha=True)
    try:
        out_img.pixels.foreach_set(canvas[::-1].ravel())
        out_img.filepath_raw = os.path.abspath(out_path)
        out_img.file_format = 'PNG'
        out_img.save()
    finally:
        bpy.data.images.remove(out_img)


def process_set(prefix: str, buildings_dir: str, out_dir: str, dry_run: bool = False) -> dict:
    glb_path = os.path.join(buildings_dir, f'{prefix}.glb')
    json_path = os.path.join(buildings_dir, f'{prefix}.json')

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)

    with open(json_path, 'r', encoding='utf-8') as fp:
        catalog = json.load(fp)

    cam_obj = setup_render_scene(RENDER_SIZE)
    mesh_objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    for o in mesh_objs:
        o.hide_render = True

    contact_targets = {'brown_00', 'brown_01', 'brown_02', 'brown_03', 'brown_04', 'brown_05'}
    contact_rows: list[tuple[str, dict[str, np.ndarray], dict]] = []

    front_counts = {s: 0 for s in SIDES}
    blank_counts = {s: 0 for s in SIDES}
    buildings_with_blanks = 0

    with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as tmp:
        tmp_png = tmp.name

    try:
        for entry in catalog:
            name = entry['name']
            ob = bpy.data.objects.get(name)
            if ob is None:
                raise RuntimeError(f'Missing object {name} in {glb_path}')

            ob.hide_render = False
            raw_scores: dict[str, float] = {}
            renders: dict[str, np.ndarray] = {}
            for side in SIDES:
                rgba = render_side_rgba(ob, cam_obj, side, tmp_png)
                raw_scores[side] = compute_facade_detail(rgba)
                if prefix == 'brown' and name in contact_targets:
                    renders[side] = rgba
            ob.hide_render = True

            best_side = max(SIDES, key=lambda s: raw_scores[s])
            best_val = raw_scores[best_side]
            if best_val > 1e-8:
                norm_scores = {s: round(raw_scores[s] / best_val, 3) for s in SIDES}
            else:
                norm_scores = {s: 0.0 for s in SIDES}

            blank = [s for s in SIDES if norm_scores[s] < BLANK_THRESHOLD]
            entry['sides'] = norm_scores
            entry['front'] = best_side
            entry['blank'] = blank

            front_counts[best_side] += 1
            for s in blank:
                blank_counts[s] += 1
            if blank:
                buildings_with_blanks += 1

            print(
                f'  {name}: front={best_side} blank={blank} '
                f'scores=({norm_scores["px"]:.2f}, {norm_scores["nx"]:.2f}, '
                f'{norm_scores["pz"]:.2f}, {norm_scores["nz"]:.2f})'
            )

            if prefix == 'brown' and name in contact_targets:
                contact_rows.append((name, renders, entry))
    finally:
        if os.path.exists(tmp_png):
            os.remove(tmp_png)

    if prefix == 'brown' and contact_rows:
        contact_path = os.path.join(out_dir, 'brown_sides_contact.png')
        save_contact_sheet(contact_rows, contact_path)
        print(f'[brown] saved contact sheet: {contact_path}')

    if not dry_run:
        with open(json_path, 'w', encoding='utf-8') as fp:
            json.dump(catalog, fp, indent=2)
            fp.write('\n')

    return {
        'set': prefix,
        'count': len(catalog),
        'front_counts': front_counts,
        'blank_counts': blank_counts,
        'buildings_with_blanks': buildings_with_blanks,
    }


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    parser = argparse.ArgumentParser(description='Detect window facades on exported building GLBs.')
    parser.add_argument('--sets', nargs='+', default=['rural', 'brown', 'down'])
    parser.add_argument('--dir', default=os.path.join('public', 'models', 'rts', 'buildings'))
    parser.add_argument('--out-dir', default=os.path.join('tools', 'blender', 'out'))
    parser.add_argument('--dry-run', action='store_true')
    return parser.parse_args(argv)


def main():
    args = parse_args()
    summaries = []
    for prefix in args.sets:
        print(f'=== Analyzing {prefix} ===')
        summaries.append(process_set(prefix, args.dir, args.out_dir, dry_run=args.dry_run))

    print('\n=== Summary ===')
    for s in summaries:
        print(
            f"{s['set']}: total={s['count']} with_blanks={s['buildings_with_blanks']} "
            f"front={s['front_counts']} blank={s['blank_counts']}"
        )


if __name__ == '__main__':
    main()
