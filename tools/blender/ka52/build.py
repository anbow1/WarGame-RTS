"""Ka-52: lighter mesh, weapons, one UV atlas, and the maps the painter needs.  blender -b -P build.py -- ka52.glb heli_bulat.glb outdir"""
import bpy, bmesh, sys, math
import numpy as np
from mathutils import Vector, Matrix
SRC, MI, OUT = sys.argv[sys.argv.index('--')+1:][:3]; N = 2048
CLS = dict(paint=1, glass=2, tyre=3, metal=4, blade=5, exhaust=6, pod=7, tube=8, gun=9, star=10, eye=11, other=12, nac=13)
bpy.ops.wm.read_factory_settings(use_empty=True)

def act(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
def load(p):
    old = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=p); new = [o for o in bpy.data.objects if o not in old]
    ms = [o for o in new if o.type == 'MESH']
    for o in ms:
        m = o.matrix_world.copy(); o.parent = None; o.data.transform(m); o.matrix_world = Matrix()
    for o in new:
        if o.type != 'MESH': bpy.data.objects.remove(o)
    return ms
def weld(o, d=1e-4):
    b = bmesh.new(); b.from_mesh(o.data); bmesh.ops.remove_doubles(b, verts=b.verts, dist=d); b.to_mesh(o.data); b.free()
def join(l):
    act(l[0]); [x.select_set(True) for x in l]; bpy.ops.object.join(); return bpy.context.view_layer.objects.active
def loose(o):
    act(o); old = set(bpy.data.objects); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.separate(type='LOOSE'); bpy.ops.object.mode_set(mode='OBJECT')
    return [o] + [x for x in bpy.data.objects if x not in old]
def box(o):
    a = np.empty(len(o.data.vertices)*3); o.data.vertices.foreach_get('co', a); a = a.reshape(-1, 3); return a.min(0), a.max(0)
def tris(o): return sum(len(p.vertices)-2 for p in o.data.polygons)
def slim(o, want):
    n = tris(o)
    if n <= want: return
    act(o); m = o.modifiers.new('d', 'DECIMATE'); m.ratio = want/n; m.use_collapse_triangulate = True; bpy.ops.object.modifier_apply(modifier='d')
def cls(o, c): o['c'] = CLS[c]
def dup(o, M):
    n = o.copy(); n.data = o.data.copy(); bpy.context.scene.collection.objects.link(n); n.data.transform(M)
    if M.determinant() < 0: n.data.flip_normals()
    return n
def _basis(u):
    u = u.normalized(); ref = Vector((1, 0, 0)) if abs(u.x) < .8 else Vector((0, 0, 1))
    x = u.cross(ref).normalized(); y = u.cross(x).normalized()
    return Matrix((x, y, u)).transposed().to_4x4()
def place_tube(proto, a0, a1, r0, p0, p1, diam):
    a0, a1, p0, p1 = Vector(a0), Vector(a1), Vector(p0), Vector(p1)
    d0 = a1 - a0; d1 = p1 - p0
    M = T((p0 + p1) / 2) @ _basis(d1) @ S(diam / (2 * r0), diam / (2 * r0), d1.length / d0.length) @ _basis(d0).transposed() @ T(-(a0 + a1) / 2)
    q = dup(proto, M); cls(q, 'metal'); return q
S = lambda x, y, z: Matrix.Diagonal((x, y, z, 1)); T = Matrix.Translation

ms = {o.name: o for o in load(SRC)}
paint = join([ms['Object_10'], ms['Object_12'], ms['Object_13']]); weld(paint, 4e-4)
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import shape
low, up, body, pod = [], [], [], []
ends = {}
blade_done = set()
for o in sorted(loose(paint), key=lambda o: -tris(o)):
    a, b = box(o); cls(o, 'paint'); n = tris(o); c = (a+b)/2; sx = 1 if c[0] > 0 else -1
    if n <= 20000 and abs(c[0]) < 1.25 and n not in (432, 1156, 6630) and b[2] < 3.0: shape.hull(o)
    if n > 20000: shape.fin(o); sk = sorted(set(shape.FIN_IDX) | set(np.nonzero((shape._co(o)[:, 1] > 5.3) & (shape._co(o)[:, 2] > 2.62))[0].tolist())); shape.hull_prof(o, sk); shape.hull(o, sk); slim(o, 10000)
    elif n == 432: shape.nacelle(o, sx); print('NAC', tris(o), len(o.data.vertices)); cls(o, 'nac')
    elif n == 1156: shape.aerofoil(o, 0, 1, 2, (lambda s: .10-.035*s) if sx > 0 else (lambda s: .065+.035*s), cuts=(.015, .05, .1, .18, .3, .45, .6), flap=.74); slim(o, 900)
    elif n == 6630: shape.aerofoil(o, 0, 1, 2, lambda s: .055, weld=.001); slim(o, 900)
    elif abs(c[0]) > 3 and n == 192: shape.pod(o, sx)
    elif abs(c[0]) > 1.45 and 4 < c[1] < 5.2: ends.setdefault(sx, []).append(o); continue
    elif n == 128: shape.doghouse(o); slim(o, 520)
    elif abs(c[0]) > 3.4 and n == 108: shape.edit(o, lambda b: [setattr(v.co, 'y', -.95+(v.co.y+.95)*(1-.5*(v.co.z-1.7)/.24)+(v.co.z-1.7)*.9) for v in b.verts])
    else: slim(o, max(60, int(n*.7)))
    body.append(o)
for sx, l in ends.items(): o = join(l); shape.endplate(o); cls(o, 'paint'); body.append(o)
for name in ('Object_4', 'Object_6', 'Object_8', 'Object_17', 'Object_15'):
    o = ms[name]; weld(o)
    for p in loose(o):
        if not len(p.data.vertices): bpy.data.objects.remove(p); continue
        a, b = box(p); c = (a+b)/2; n = tris(p)
        kill = (name == 'Object_15' or (name == 'Object_6' and not a[1] > 6.9) or (name == 'Object_6' and n < 200)
                or (name == 'Object_4' and 1.9 < a[2] and b[2] < 2.2 and a[1] > 4.5 and b[1] < 5.3)          # lettering
                or (name == 'Object_4' and 380 < n < 390 and a[1] < -1.3) or (name == 'Object_4' and n in (770,) and a[2] > 2.1 and b[1] < -1.3)
                or (name == 'Object_4' and .6 < abs(c[0]) < .9 and -1.7 < a[1] and b[1] < -1.3 and a[2] > 2.1 and b[2] < 2.45)  # "96"
                or (name == 'Object_4' and n == 48 and a[1] > -2.9 and b[1] < -2.75 and a[2] > 1.85)                  # old intake plug discs
                or (name == 'Object_4' and a[0] < -.75 and a[1] < -4.6 and b[1] > -3.7 and b[2] < 1.4))        # the short gun barrel
        if kill: bpy.data.objects.remove(p); continue
        if name == 'Object_4' and a[0] > -2.3 and b[0] < -1.7 and a[1] >= -2.06 and b[2] < 1.4 and a[2] > .8: pod.append(p); continue
        if name in ('Object_4', 'Object_8', 'Object_17') and not (.87 < abs(c[0]) < .92 and .4 <= a[1] and b[1] < 1.05) and not (n == 264 and a[1] > 1.2) and a[2] > .8 and b[2] < 2.8 and abs(c[0]) < 1.0: shape.hull(p)
        if name == 'Object_4' and n == 96 and a[2] < 2.9 and b[2] > 4.4: p.data.transform(T((0, -.7, 0)) @ S(1.45, 1.45, 1) @ T((0, .7, 0)))   # mast between the rotors: 0.35 m
        if name == 'Object_4' and b[2] < 1.4 and ((n in (104, 32) and abs(c[0]) > .8) or (n == 40 and abs(c[0]) > .8 and b[2] < 1.3) or (n == 48 and abs(c[0]) > 1.1 and b[2] < .4)): bpy.data.objects.remove(p); continue  # old main gear struts: replaced
        if name == 'Object_4' and n in (2240, 480) and abs(c[0]) > 1:      # main wheel: one big wheel per side
            sx = math.copysign(1, c[0]); p.data.transform(T((1.3*sx, .9, .375)) @ S(1.35, 1.21, 1.21) @ T((-1.35*sx, -1.5, -.31)))
        if name == 'Object_4' and n in (2240, 480) and abs(c[0]) < .3:     # nose wheels, larger, further back
            sx = math.copysign(1, c[0]); p.data.transform(T((.16*sx, -4.0, .25)) @ S(1.09, 1.09, 1.09) @ T((-.145*sx, 4.38, -.23)))
        if name == 'Object_4' and ((n == 40 and b[2] < .3) or (n == 104 and abs(c[0]) < .1 and b[2] < 1.1) or (n == 32 and abs(c[0]) < .05 and b[2] < 1.05)):
            if n == 32:   # use the clean 8-sided cylinder brace to build both main and nose gear cleanly
                a0, a1, r0 = (0, -4.4202, .6203), (0, -3.7498, .9803), .0301
                for sx in (-1, 1):
                    body.append(place_tube(p, a0, a1, r0, (.62*sx, .90, 1.18), (1.12*sx, .90, .375), .13))    # main shock strut
                    body.append(place_tube(p, a0, a1, r0, (1.11*sx, .90, .42), (.58*sx, 1.60, 1.15), .07))    # main trailing brace
                    body.append(place_tube(p, a0, a1, r0, (1.07*sx, .90, .375), (1.32*sx, .90, .375), .105))  # main axle into hub
                body.append(place_tube(p, a0, a1, r0, (0, -4.22, 1.05), (0, -4.00, .25), .11))                 # nose shock strut
                body.append(place_tube(p, a0, a1, r0, (0, -4.08, .53), (0, -3.50, 1.02), .055))                # nose drag brace
                body.append(place_tube(p, a0, a1, r0, (-.18, -4.00, .25), (.18, -4.00, .25), .07))             # nose axle
            bpy.data.objects.remove(p); continue
        if name == 'Object_4' and .87 < abs(c[0]) < .92 and .4 <= a[1] and b[1] < 1.05 and a[2] > 2:
            yn = c[1] + .85; xn = shape.hull_x(yn, 2.18)
            p.data.transform(T((math.copysign(xn, c[0]), yn, 2.18)) @ S(1.8, 1, .35/(b[2]-a[2])) @ T(-Vector(c)))   # louvres: upright slats half sunk in hull side
        if name == 'Object_4' and n == 264 and a[1] > 1.2 and b[1] < 2 and a[2] > 2.1: sx = math.copysign(1, c[0]); p.data.transform(T((1.15*sx, .80, 2.335)) @ Matrix.Rotation(-.35*sx, 4, 'Z') @ S(.40/(b[0]-a[0]), .34/(b[1]-a[1]), .40/(b[2]-a[2])) @ T(-Vector(c)))   # drum: the exhaust collar
        if name == 'Object_4' and n == 108 and abs(c[0]) > 1.9 and abs(b[2]-1.63) < .01: shape.aerofoil(p, 2, 1, 0, lambda s: .055, cuts=(.03, .1, .3, .6)); n = 1; 
        k = 'other'
        if name == 'Object_8': k = 'eye' if n < 200 else 'glass'; slim(p, 1000 if n > 4000 else 420)
        elif name == 'Object_17': k = 'other'; slim(p, 500)
        elif name == 'Object_6': k = 'star'; slim(p, 90)
        elif a[2] > 2.9 and n > 4000:
            is_up = c[2] > 3.76
            if is_up in blade_done: bpy.data.objects.remove(p); continue
            blade_done.add(is_up); k = 'blade'; cls(p, k)
            ang0 = math.radians(-90 if is_up else 90)
            shape.blade(p, is_up, ang0)
            tgt = up if is_up else low
            tgt.append(p)
            for dk in (120, 240):
                M = T((0, -.7, 0)) @ Matrix.Rotation(math.radians(dk), 4, 'Z') @ T((0, .7, 0))
                q = dup(p, M); cls(q, k); tgt.append(q)
            continue
        elif math.hypot(c[0], c[1]+.7) < 1.2 and a[2] > 2.8: k = 'metal'; slim(p, max(24, int(n*.45)))
        elif n > 2000 and b[2] < .7: k = 'tyre'; slim(p, 420)
        elif a[1] > 1.2 and b[1] < 2 and a[2] > 2.1: k = 'exhaust'
        elif n > 1: slim(p, 220 if n > 2000 else 420 if n > 1000 else max(24, int(n*.5)))
        cls(p, k)
        (up if c[2] > 3.76 and k in ('metal', 'blade') and not (a[2] < 3.3) else low if c[2] > 2.95 and k in ('metal', 'blade') and b[2] < 3.7 else body).append(p)
# the model's own rocket pod: real length, on both inner pylons; its tube, slimmer, makes the missile launchers
big = max(pod, key=tris); holes = [p for p in pod if p is not big]
tube0 = dup(big, Matrix()); slim(tube0, 110); slim(big, 260)
for p in holes: slim(p, 18 if tris(p) < 100 else 90)
podj = join([big]+holes); podj.data.transform(T((0, -.95, 0)) @ S(1, .62, 1) @ T((0, .5, 0))); cls(podj, 'pod'); body.append(podj)
m = dup(podj, S(-1, 1, 1)); cls(m, 'pod'); body.append(m)
a, b = box(tube0); c = (a+b)/2
for sx in (-1, 1):
    for i in range(3):
        for j in range(2):
            t = dup(tube0, T((sx*2.685+(i-1)*.185, -.98, 1.17-j*.19)) @ S(.155/(b[0]-a[0]), 2.55/(b[1]-a[1]), .155/(b[2]-a[2])) @ T(-Vector(c))); cls(t, 'tube'); body.append(t)
bpy.data.objects.remove(tube0)
# the Mi-28's gun barrel, on the right side where the Ka-52 carries it
mi = load(MI)
g = next(o for o in mi if o.name.startswith('gun')); weld(g)
gl = loose(g); keep = [p for p in gl if box(p)[0][0] > -.05 and box(p)[1][0] < .13 and box(p)[1][1] > 2]
for o in [x for x in mi if x is not g]+[p for p in gl if p not in keep]: bpy.data.objects.remove(o)
gun = join(keep); a, b = box(gun); c = (a+b)/2
gun.data.transform(T((-.95, -4.08, 1.25)) @ S(1.15, 1, 1.15) @ Matrix.Rotation(math.pi, 4, 'Z') @ T(-Vector(c))); cls(gun, 'gun'); body.append(gun)

src = {}
def finish(l, name):
    for o in l:
        me = o.data; me.attributes.new('cls', 'FLOAT', 'FACE').data.foreach_set('value', np.full(len(me.polygons), o['c'], 'f'))
        for u in list(me.uv_layers)[1:]: me.uv_layers.remove(u)
        me.uv_layers[0].name = 'old'
        while me.color_attributes: me.color_attributes.remove(me.color_attributes[0])
    o = join(l); o.name = o.data.name = name; act(o); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(38)); print('NODE', name, tris(o), *[np.round(x, 2) for x in box(o)]); return o
obs = [finish(body, 'body'), finish(low, 'rotor_lower'), finish(up, 'rotor_upper')]
# one atlas
bpy.ops.object.select_all(action='DESELECT')
for o in obs:
    o.select_set(True); o.data.uv_layers.new(name='UVMap'); o.data.uv_layers.active = o.data.uv_layers['UVMap']; o.data.uv_layers['UVMap'].active_render = True
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from charts import unwrap
for o in obs:
    b = bmesh.new(); b.from_mesh(o.data); bmesh.ops.triangulate(b, faces=b.faces); b.to_mesh(o.data); b.free()
unwrap(obs, {5: .5, 4: .6, 3: .7, 8: .8, 12: .8, 10: .8})
bpy.ops.wm.save_as_mainfile(filepath=OUT+'/mesh.blend')

# maps for the painter
s = bpy.context.scene; s.render.engine = 'CYCLES'; s.cycles.samples = 1; s.cycles.device = 'CPU'; s.world = bpy.data.worlds.new('w'); s.world.light_settings.distance = .7
img = bpy.data.images.new('bake', N, N, float_buffer=True, alpha=True); img.colorspace_settings.name = 'Non-Color'
orig = {m: next((n.image for n in m.node_tree.nodes if n.type == 'TEX_IMAGE' and any(l.to_socket.name == 'Base Color' for l in n.outputs[0].links)), None) for m in bpy.data.materials if m.node_tree}
def mats(kind):
    for m in orig:
        t = m.node_tree; t.nodes.clear(); o = t.nodes.new('ShaderNodeOutputMaterial'); e = t.nodes.new('ShaderNodeEmission'); t.links.new(e.outputs[0], o.inputs[0]); L = t.links.new; q = e.inputs[0]
        if kind in ('pos', 'nrm'): x = t.nodes.new('ShaderNodeNewGeometry'); L(x.outputs['Position' if kind == 'pos' else 'Normal'], q)
        if kind == 'cls': x = t.nodes.new('ShaderNodeAttribute'); x.attribute_name = 'cls'; L(x.outputs['Fac'], q)
        if kind == 'base' and orig[m]: x = t.nodes.new('ShaderNodeTexImage'); x.image = orig[m]; u = t.nodes.new('ShaderNodeUVMap'); u.uv_map = 'old'; L(u.outputs[0], x.inputs[0]); L(x.outputs[0], q)
        i = t.nodes.new('ShaderNodeTexImage'); i.image = img; t.nodes.active = i
bpy.ops.object.select_all(action='SELECT')
for kind in ('pos', 'nrm', 'cls', 'base', 'ao'):
    mats(kind); s.cycles.samples = 48 if kind == 'ao' else 1
    img.pixels.foreach_set(np.zeros(N*N*4, 'f')); img.update()
    bpy.ops.object.bake(type='AO' if kind == 'ao' else 'EMIT', margin=0 if kind == 'cls' else 6, use_clear=False)
    a = np.empty(N*N*4, 'f'); img.pixels.foreach_get(a); np.save(f'{OUT}/{kind}.npy', a.reshape(N, N, 4)[::-1])
print('DONE', sum(tris(o) for o in obs))
