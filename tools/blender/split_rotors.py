"""Split a helicopter's rotors out of a downloaded model, for the RTS loader.

    blender -b --python tools/blender/split_rotors.py -- in.glb out.glb --rotor-mat static_rotor

The pieces of the rotor material are split into loose parts; the ones near the top of the mast make
`rotor_main`, the ones at the tail make `tail_rotor`. Each gets its origin at the centre of its
bounds (the hub), so the game turns it about its own axis. Everything else is joined into `body`.
The file keeps its own units and axes (glTF: Y up); models.json gives rotY and the length.
"""
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
src, dst = argv[0], argv[1]
rotor_mat = argv[argv.index('--rotor-mat') + 1] if '--rotor-mat' in argv else 'rotor'

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)

meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
for o in meshes:  # bake the hierarchy away: every mesh in world space
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.object.select_all(action='DESELECT')

# pull the rotor material's faces out of every mesh
for o in meshes:
    idx = [i for i, m in enumerate(o.data.materials) if m and rotor_mat in m.name.lower()]
    if not idx:
        continue
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='DESELECT')
    for i in idx:
        o.active_material_index = i
        bpy.ops.object.material_slot_select()
    bpy.ops.mesh.separate(type='SELECTED')
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='DESELECT')

rot = [o for o in bpy.context.scene.objects if o.type == 'MESH' and o.data.materials
       and all(m and rotor_mat in m.name.lower() for m in o.data.materials)]
for o in rot:
    o.select_set(True)
bpy.context.view_layer.objects.active = rot[0]
bpy.ops.mesh.separate(type='LOOSE')
parts = [o for o in bpy.context.selected_objects if len(o.data.vertices) > 0]
bpy.ops.object.select_all(action='DESELECT')


def centre(o):
    vs = [o.matrix_world @ v.co for v in o.data.vertices]
    lo = Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
    hi = Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
    return (lo + hi) / 2, hi - lo


body = [o for o in bpy.context.scene.objects if o.type == 'MESH' and o not in parts and len(o.data.vertices) > 0]
allv = [o.matrix_world @ v.co for o in body for v in o.data.vertices]
lo = Vector((min(v.x for v in allv), min(v.y for v in allv), min(v.z for v in allv)))
hi = Vector((max(v.x for v in allv), max(v.y for v in allv), max(v.z for v in allv)))
size = hi - lo
# the mast: the middle of the long blades (Blender is Z up after import); the tail rotor sits far
# behind it, further out than the main blades' tips reach
blades = [p for p in parts if max(centre(p)[1].x, centre(p)[1].y) > 4.0]
mast = sum((centre(p)[0] for p in blades), Vector()) / max(1, len(blades))
reach = max(((p.matrix_world @ v.co) - mast).to_2d().length for p in blades for v in p.data.vertices)
main, tail = [], []
for p in parts:
    c, _ = centre(p)
    (tail if (c - mast).to_2d().length > reach + 0.3 else main).append(p)
print(f'rotor parts: {len(main)} main, {len(tail)} tail; body size {tuple(round(v, 2) for v in size)}')


def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    return ob


# the hub: the point nearest to every blade's long axis (least squares in plan view); the bounds'
# centre of an odd number of blades is off the mast
a11 = a12 = a22 = b1 = b2 = 0.0
for p in blades:
    c, _ = centre(p)
    far = max((p.matrix_world @ v.co for v in p.data.vertices), key=lambda w: (w - c).to_2d().length)
    d = (far - c).to_2d().normalized()
    m11, m12, m22 = 1 - d.x * d.x, -d.x * d.y, 1 - d.y * d.y
    a11 += m11; a12 += m12; a22 += m22
    b1 += m11 * c.x + m12 * c.y; b2 += m12 * c.x + m22 * c.y
det = a11 * a22 - a12 * a12
hx, hy = (b1 * a22 - b2 * a12) / det, (a11 * b2 - a12 * b1) / det
m = join(main, 'rotor_main')
c, s = centre(m)
bpy.context.scene.cursor.location = (hx, hy, c.z)
print('main hub', (round(hx, 3), round(hy, 3), round(c.z, 3)), 'span', tuple(round(v, 2) for v in s))
bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
if tail:
    t = join(tail, 'tail_rotor')
    c, s = centre(t)
    print('tail hub', tuple(round(v, 3) for v in c), 'span', tuple(round(v, 2) for v in s))
    bpy.ops.object.origin_set(type='ORIGIN_GEOMETRY', center='BOUNDS')
b = join(body, 'body')

for o in list(bpy.context.scene.objects):
    if o.type != 'MESH':
        bpy.data.objects.remove(o)
bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', export_yup=True, export_apply=True)
print('wrote', dst)
