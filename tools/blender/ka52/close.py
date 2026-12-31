# blender: close views of chosen places, matte grey ("clay") or painted.  -- in.glb out_prefix clay|paint name,name
import bpy,sys
from mathutils import Vector as V
f,o,mode,names=sys.argv[sys.argv.index('--')+1:][:4]
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=f); s=bpy.context.scene
P=dict(cab=((0,-3.4,2.1),(-1,-1.1,.55),2.9),cabt=((0,-3.4,2.1),(0,-.02,1),2.9),cabf=((0,-3.4,2.1),(0,-1,.25),2.4),cabr=((0,-3.4,2.1),(1,.8,.6),2.9),nac=((-.9,-1,2.1),(-1,-.8,.35),4.6),nacb=((-.9,-.3,2.2),(-1,.9,.45),4.8),nacf=((0,-2,2),(0,-1,.12),5),inc=((-.9,-2.45,2.22),(-.6,-1,.18),1.9),mw=((-1.05,1.0,.62),(-.75,.9,.08),2.2),ng=((0,-3.95,.62),(-1,-.25,.08),1.8),nose=((0,-5.7,1.18),(-.8,-1,.18),1.8),gun=((-0.9,-4.1,1.25),(-1,-.3,.15),3.2),blade=((-2.8,1.8,3.6),(0,-.3,1),9.0),wing=((-2.4,-.7,1.6),(-.7,-1,.7),4.6),wingb=((-2.4,-.7,1.6),(-.8,1,.5),4.6),tail=((0,6,2.6),(-1,.55,.35),5.6),tailt=((0,5.5,2.5),(-.5,.5,1),6),front=((0,-2,1.9),(0,-1,0),4.2),rear=((0,3,1.9),(0,1,0),4.2),fq=((0,-2,1.6),(-1,-1.2,.25),9),gear=((0,-1.5,.8),(-1,0,0),7),gearf=((0,-2,.8),(-.3,-1,.1),4),hub=((0,-.7,3.6),(-1,-.2,.15),3.5),rotor=((0,-.7,3.5),(0,.001,1),16),rside=((0,0,3),(-1,0,0),16),side=((0,.8,2.2),(-1,0,.03),15),top=((0,.8,2),(0,.001,1),15))
if mode=='clay':
    m=bpy.data.materials.new('c'); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(.42,.44,.42,1); b.inputs['Roughness'].default_value=.55
    for x in s.objects:
        if x.type=='MESH' and x.name!='glass':
            for i in range(len(x.data.materials)): x.data.materials[i]=m
gm=bpy.data.materials.get('glass')
if gm and hasattr(gm,'surface_render_method'): gm.surface_render_method='BLENDED'
w=bpy.data.worlds.new('w'); s.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.5,.57,.66,1)
l=bpy.data.objects.new('sun',bpy.data.lights.new('sun','SUN')); l.data.energy=3; l.rotation_euler=(.7,-.5,-.4); s.collection.objects.link(l)
c=bpy.data.objects.new('c',bpy.data.cameras.new('c')); s.collection.objects.link(c); s.camera=c; c.data.type='ORTHO'; s.render.resolution_x,s.render.resolution_y=1000,620; s.view_settings.view_transform='Standard'
E=[e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]; s.render.engine=next(e for e in E if 'EEVEE' in e)
for n in names.split(','):
    n0=n
    for x in s.objects:
        if x.type=='MESH' and 'rotor' in x.name: x.hide_render=n not in ('hub','rotor','rside','blade')
    t,d,z=P[n]; d=V(d).normalized(); c.location=V(t)+d*25; c.rotation_euler=(-d).to_track_quat('-Z','Y').to_euler(); c.data.ortho_scale=z; s.render.filepath=o+n+'.png'; bpy.ops.render.render(write_still=True)
