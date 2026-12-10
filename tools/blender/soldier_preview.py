"""Contact sheets for the soldier GLBs (Blender workbench).

Usage: blender -b --python tools/blender/soldier_preview.py -- <in.glb> <out_prefix> [clip,clip,...]

Renders the rest pose plus the middle frame of each clip, from a front 3/4 view (top row) and a side view
(bottom row), and writes <out_prefix>_sheet.png. With no clip list it uses idle,run,fire_kneel,fire_prone,die.
The grey floor plane is only there to spot floating or sunken feet.
"""
import math
import sys

import bpy
import numpy as np
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
src, prefix = args[0], args[1]
clips = args[2].split(',') if len(args) > 2 else ['idle', 'run', 'fire_kneel', 'fire_prone', 'die']
frac = 0.5

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
sc = bpy.context.scene
arm = [o for o in sc.objects if o.type == 'ARMATURE'][0]
import os
only_lod = bool(os.environ.get('SOLDIER_LOD'))      # SOLDIER_LOD=1 shows only the far-LOD mesh
only_at = bool(os.environ.get('SOLDIER_AT'))        # SOLDIER_AT=1 shows only the anti-tank ("at") mesh
for o in sc.objects:
    if o.type == 'MESH':
        if only_lod:
            o.hide_render = o.name != 'lod'
        elif only_at:
            o.hide_render = o.name != 'at'
        else:
            o.hide_render = o.name in ('lod', 'at')
sc.render.engine = 'BLENDER_WORKBENCH'
sc.display.shading.light = 'FLAT'
sc.display.shading.color_type = 'TEXTURE'
sc.render.resolution_x, sc.render.resolution_y = 360, 480
sc.render.film_transparent = False
sc.world = bpy.data.worlds.new('w')
sc.world.color = (0.62, 0.68, 0.74)
# floor
fm = bpy.data.meshes.new('floor')
fm.from_pydata([(-4, -4, 0), (4, -4, 0), (4, 4, 0), (-4, 4, 0)], [], [(0, 1, 2, 3)])
fo = bpy.data.objects.new('floor', fm)
sc.collection.objects.link(fo)
mat = bpy.data.materials.new('floor')
mat.diffuse_color = (0.35, 0.37, 0.33, 1)
fm.materials.append(mat)
cam = bpy.data.cameras.new('c')
cam.type = 'ORTHO'
cam.ortho_scale = 2.5
co = bpy.data.objects.new('c', cam)
sc.collection.objects.link(co)
sc.camera = co

ad = arm.animation_data_create()


def set_pose(name):
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
    if name is None:
        ad.action = None
        bpy.context.view_layer.update()
        return
    act = bpy.data.actions[name]
    ad.action = act
    if hasattr(ad, 'action_slot') and act.slots:
        ad.action_slot = act.slots[0]
    f0, f1 = act.frame_range
    sc.frame_set(int(round(f0 + (f1 - f0) * frac)))
    bpy.context.view_layer.update()


tiles = []
names = [None] + clips
for view in ('front', 'side'):
    row = []
    for n in names:
        set_pose(n)
        pts = [arm.matrix_world @ pb.head for pb in arm.pose.bones]
        c = sum(pts, Vector()) / len(pts)
        if view == 'front':
            co.location = (c.x + 7 * math.sin(math.radians(35)), c.y - 7 * math.cos(math.radians(35)), 0.9)
            co.rotation_euler = (math.radians(90), 0, math.radians(35))
        else:
            co.location = (c.x + 7, c.y, 0.9)
            co.rotation_euler = (math.radians(90), 0, math.radians(90))
        path = '%s_%s_%s.png' % (prefix, view, n or 'rest')
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path)
        px = np.array(img.pixels[:], dtype=np.float32).reshape(480, 360, 4)
        bpy.data.images.remove(img)
        row.append(px)
    tiles.append(np.concatenate(row, axis=1))
sheet = np.concatenate(tiles[::-1], axis=0)  # image rows are bottom-up in Blender: put the front row on top
H, W = sheet.shape[:2]
out = bpy.data.images.new('sheet', W, H, alpha=True)
out.pixels = sheet.flatten().tolist()
out.filepath_raw = prefix + '_sheet.png'
out.file_format = 'PNG'
out.save()
print('sheet', prefix + '_sheet.png', names)
