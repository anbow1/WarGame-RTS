# blender: painted textures onto mesh.blend -> glb
import bpy,sys,os
W,O=sys.argv[sys.argv.index('--')+1:][:2]; bpy.ops.wm.open_mainfile(filepath=W+'/mesh.blend')
m=bpy.data.materials.new('ka52'); m.use_nodes=True; t=m.node_tree; b=t.nodes['Principled BSDF']; L=t.links.new
def tex(f,cs):
    n=t.nodes.new('ShaderNodeTexImage'); n.image=bpy.data.images.load(f'{W}/{f}'); n.image.colorspace_settings.name=cs; return n
L(tex('color.png','sRGB').outputs[0],b.inputs['Base Color']); o=tex('orm.png','Non-Color'); s=t.nodes.new('ShaderNodeSeparateColor'); L(o.outputs[0],s.inputs[0]); L(s.outputs[1],b.inputs['Roughness']); L(s.outputs[2],b.inputs['Metallic'])
n=t.nodes.new('ShaderNodeNormalMap'); L(tex('normal.png','Non-Color').outputs[0],n.inputs[1]); L(n.outputs[0],b.inputs['Normal'])
gm=bpy.data.materials.get('glass') or bpy.data.materials.new('glass')
gm.use_nodes=True; gt=gm.node_tree; gt.nodes.clear()
go=gt.nodes.new('ShaderNodeOutputMaterial'); gb=gt.nodes.new('ShaderNodeBsdfPrincipled'); gt.links.new(gb.outputs[0],go.inputs[0])
gb.inputs['Base Color'].default_value=(.05,.075,.07,1.); gb.inputs['Alpha'].default_value=.26; gb.inputs['Metallic'].default_value=0.; gb.inputs['Roughness'].default_value=.06
gm.use_backface_culling=False
if hasattr(gm,'surface_render_method'): gm.surface_render_method='BLENDED'
for o in list(bpy.data.objects):
    if o.type!='MESH': continue
    me=o.data
    if o.name=='glass':
        me.materials.clear(); me.materials.append(gm); me.polygons.foreach_set('material_index',[0]*len(me.polygons))
        o.hide_render=False; o.matrix_world=o.matrix_world.Identity(4)
        continue
    me.materials.clear(); me.materials.append(m); me.polygons.foreach_set('material_index',[0]*len(me.polygons))
    if 'old' in me.uv_layers: me.uv_layers.remove(me.uv_layers['old'])
    if 'cls' in me.attributes: me.attributes.remove(me.attributes['cls'])
for o in bpy.data.objects:   # one picture layer only (the game reads further ones as wheels and dirt); none on the glass
    if o.type == 'MESH':
        for u in [u.name for u in o.data.uv_layers if u.name != 'UVMap' or o.name == 'glass']: o.data.uv_layers.remove(o.data.uv_layers[u])
# each rotor turns about its own node: the mast is at x 0, z 0.7 (glTF)
from mathutils import Matrix
for k,h in (('rotor_lower',3.3),('rotor_upper',4.3)):
    o=bpy.data.objects[k]; at=(0,-.7,h); o.data.transform(o.matrix_world); o.data.transform(Matrix.Translation(at).inverted()); o.matrix_world=Matrix.Translation(at)
bpy.ops.export_scene.gltf(filepath=O,export_format='GLB',export_image_format='JPEG',export_jpeg_quality=88,export_yup=True,export_animations=False)
