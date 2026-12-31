# blender: painted textures onto mesh.blend -> glb
import bpy,sys,os
W,O=sys.argv[sys.argv.index('--')+1:][:2]; bpy.ops.wm.open_mainfile(filepath=W+'/mesh.blend')
m=bpy.data.materials.new('ka52'); m.use_nodes=True; t=m.node_tree; b=t.nodes['Principled BSDF']; L=t.links.new
def tex(f,cs):
    n=t.nodes.new('ShaderNodeTexImage'); n.image=bpy.data.images.load(f'{W}/{f}'); n.image.colorspace_settings.name=cs; return n
L(tex('color.png','sRGB').outputs[0],b.inputs['Base Color']); o=tex('orm.png','Non-Color'); s=t.nodes.new('ShaderNodeSeparateColor'); L(o.outputs[0],s.inputs[0]); L(s.outputs[1],b.inputs['Roughness']); L(s.outputs[2],b.inputs['Metallic'])
n=t.nodes.new('ShaderNodeNormalMap'); L(tex('normal.png','Non-Color').outputs[0],n.inputs[1]); L(n.outputs[0],b.inputs['Normal'])
for o in list(bpy.data.objects):
    if o.type!='MESH': continue
    me=o.data; me.materials.clear(); me.materials.append(m); me.polygons.foreach_set('material_index',[0]*len(me.polygons)); me.uv_layers.remove(me.uv_layers['old']); me.attributes.remove(me.attributes['cls'])
# each rotor turns about its own node: the mast is at x 0, z 0.7 (glTF)
from mathutils import Matrix
for k,h in (('rotor_lower',3.3),('rotor_upper',4.3)):
    o=bpy.data.objects[k]; at=(0,-.7,h); o.data.transform(o.matrix_world); o.data.transform(Matrix.Translation(at).inverted()); o.matrix_world=Matrix.Translation(at)
bpy.ops.export_scene.gltf(filepath=O,export_format='GLB',export_image_format='JPEG',export_jpeg_quality=88,export_yup=True,export_animations=False)
