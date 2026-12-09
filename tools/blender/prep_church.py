"""Prepare the Old Church in Poland GLB as a game asset.

Usage: blender -b --python tools/blender/prep_church.py -- <in.glb> <out.glb>

Joins the meshes, applies transforms, scales to metres (source is ~cm, 0.01), puts the origin at
the footprint centre on the ground, orients the length along +Z (glTF) with the tower towards +Z,
packs textures as 1024 JPEG and keeps author/licence/source in asset.extras.
"""
import sys

import bpy
from mathutils import Vector

src, dst = sys.argv[sys.argv.index('--') + 1:][:2]
SCALE = 0.01

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
for o in meshes:
    mw = o.matrix_world.copy()
    o.parent = None
    o.matrix_world = mw
for o in [o for o in bpy.context.scene.objects if o.type != 'MESH']:
    bpy.data.objects.remove(o)
bpy.ops.object.select_all(action='DESELECT')
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
ob = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
me = ob.data
for v in me.vertices:
    v.co *= SCALE


def bounds():
    lo = Vector((min(v.co[i] for v in me.vertices) for i in range(3)))
    hi = Vector((max(v.co[i] for v in me.vertices) for i in range(3)))
    return lo, hi


lo, hi = bounds()
# Long axis is Blender Y; tower = where the tallest part is. Tower must end up at Blender -Y (= glTF +Z).
tall = [v.co for v in me.vertices if v.co.z > lo.z + 0.85 * (hi.z - lo.z)]
ty = sum(c.y for c in tall) / len(tall)
cy = (lo.y + hi.y) / 2
print('tower centroid y', ty, 'centre y', cy)
if ty > cy:
    for v in me.vertices:
        v.co.x, v.co.y = -v.co.x, -v.co.y
lo, hi = bounds()
off = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
for v in me.vertices:
    v.co -= off
me.update()
lo, hi = bounds()
print('FINAL size x,y(len),z(h):', hi.x - lo.x, hi.y - lo.y, hi.z - lo.z, 'tris', sum(len(p.vertices) - 2 for p in me.polygons))
ob.name = 'church_pl'

# Downsize textures to 1024 max
for img in bpy.data.images:
    w, h = img.size
    if max(w, h) > 1024:
        k = 1024 / max(w, h)
        img.scale(int(w * k), int(h * k))

scene_extras = {
    'title': 'Old Church in Poland',
    'author': 'LukaszKmak (Sketchfab: LukaszKkkk)',
    'license': 'CC-BY-4.0',
    'source': 'https://sketchfab.com/3d-models/old-church-in-poland-e53fe371c92f4d278c202eb2ab3046b4',
}
for k, v in scene_extras.items():
    bpy.context.scene[k] = v

bpy.ops.export_scene.gltf(
    filepath=dst,
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_image_format='JPEG',
    export_jpeg_quality=82,
    export_cameras=False,
    export_lights=False,
    export_extras=True,
)
