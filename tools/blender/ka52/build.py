"""Ka-52: lighter mesh, weapons, one UV atlas, and the maps the painter needs.  blender -b -P build.py -- ka52.glb heli_bulat.glb outdir"""
import bpy, bmesh, sys, math
import numpy as np
from mathutils import Vector, Matrix
SRC, MI, OUT = sys.argv[sys.argv.index('--')+1:][:3]; N = 2048
CLS = dict(paint=1, glass=2, tyre=3, metal=4, blade=5, exhaust=6, pod=7, tube=8, gun=9, star=10, eye=11, other=12, nac=13, cab=14)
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
low, up, body, pod, glass_src = [], [], [], [], []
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
        if name == 'Object_4' and n in (2592, 2544, 232) and a[2] > 1.65 and b[2] < 2.65 and a[1] > -4.72 and b[1] < -2.90 and abs(c[0]) < 0.92: bpy.data.objects.remove(p); continue  # old canopy frames: replaced by real bisected frames
        if name == 'Object_8' and n >= 200:
            cls(p, 'glass'); p['grole'] = 'side' if n > 4000 else 'top'; glass_src.append(p); continue
        if name == 'Object_17':
            cls(p, 'glass'); p['grole'] = 'ws'; glass_src.append(p); continue
        k = 'other'
        if name == 'Object_8': k = 'eye'; slim(p, 420)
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
# ---- canopy: clean single-layer glass, real bisected frames, hull hole, and side-by-side cockpit from heli_bulat.glb
from mathutils.bvhtree import BVHTree
from mathutils.geometry import intersect_point_line

def _orient_out(bm, center=Vector((0, -3.45, 1.50))):
    """Orient every face individually outward from center (safe for disconnected frame strips)."""
    bm.normal_update()
    for f in bm.faces:
        if f.normal.dot(f.calc_center_median() - center) < 0:
            f.normal_flip()
    bm.normal_update()

def _bisect_keep(bm, co, no, keep_sign, subset=None):
    """Bisect faces (all or subset) by plane (co, no) and delete faces on the opposite side of keep_sign."""
    g = list(subset) if subset is not None else list(bm.faces)
    if not g: return
    es = {e for f in g for e in f.edges}; vs = {v for f in g for v in f.verts}
    no = Vector(no).normalized(); co = Vector(co)
    bmesh.ops.bisect_plane(bm, geom=list(vs)+list(es)+g, dist=1e-5, plane_co=co, plane_no=no, clear_outer=False, clear_inner=False)
    bm.normal_update()
    kill = [f for f in (g if subset is not None else bm.faces) if f.is_valid and (f.calc_center_median() - co).dot(no) * keep_sign < -1e-6]
    if subset is not None:
        # also check newly created faces near plane whose bbox overlaps the original subset region
        pass
    if kill: bmesh.ops.delete(bm, geom=kill, context='FACES')

def _seg_dist(p, a, b):
    ab = b - a; l2 = ab.length_squared
    if l2 < 1e-12: return (p - a).length
    t = max(0.0, min(1.0, (p - a).dot(ab) / l2))
    return (p - (a + ab * t)).length

def _cut_iso_distance(bm, verts_d, iso=0.045):
    """Triangulate bm and cleanly split every triangle crossing verts_d[v] == iso."""
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    uv_lay = bm.loops.layers.uv.active
    split_v = {}
    def get_split(e):
        if e in split_v: return split_v[e]
        v0, v1 = e.verts; d0, d1 = verts_d[v0], verts_d[v1]
        t = (iso - d0) / (d1 - d0)
        t = max(1e-4, min(1.0 - 1e-4, t))
        co = v0.co.lerp(v1.co, t)
        nv = bm.verts.new(co)
        verts_d[nv] = iso
        split_v[e] = nv
        return nv
    cross_faces = []
    for f in list(bm.faces):
        ds = [verts_d[v] for v in f.verts]
        if min(ds) < iso - 1e-6 and max(ds) > iso + 1e-6:
            cross_faces.append(f)
    for f in cross_faces:
        if not f.is_valid: continue
        vs = list(f.verts)
        if len(vs) != 3: continue
        uvs = [l[uv_lay].uv.copy() for l in f.loops] if uv_lay else None
        mat_i = f.material_index
        inside = [verts_d[v] < iso for v in vs]
        if sum(inside) == 1:
            tip = inside.index(True)
        else:
            tip = inside.index(False)
        a, b, c = vs[tip], vs[(tip+1)%3], vs[(tip+2)%3]
        e_ab = next(e for e in f.edges if a in e.verts and b in e.verts)
        e_ac = next(e for e in f.edges if a in e.verts and c in e.verts)
        p_ab = get_split(e_ab); p_ac = get_split(e_ac)
        def interp_uv(i0, i1, nv):
            if not uv_lay: return None
            d0, d1 = verts_d[vs[i0]], verts_d[vs[i1]]
            t = max(0.0, min(1.0, (iso - d0) / (d1 - d0))) if abs(d1-d0) > 1e-9 else 0.5
            return uvs[i0].lerp(uvs[i1], t)
        u_ab = interp_uv(tip, (tip+1)%3, p_ab)
        u_ac = interp_uv(tip, (tip+2)%3, p_ac)
        bm.faces.remove(f)
        for tri_vs, tri_uvs in (
            ((a, p_ab, p_ac), (uvs[tip], u_ab, u_ac) if uv_lay else None),
            ((p_ab, b, c), (u_ab, uvs[(tip+1)%3], uvs[(tip+2)%3]) if uv_lay else None),
            ((p_ab, c, p_ac), (u_ab, uvs[(tip+2)%3], u_ac) if uv_lay else None),
        ):
            if len({tri_vs[0], tri_vs[1], tri_vs[2]}) < 3: continue
            try:
                nf = bm.faces.new(tri_vs)
                nf.material_index = mat_i
                if uv_lay and tri_uvs:
                    for l, u in zip(nf.loops, tri_uvs): l[uv_lay].uv = u
            except ValueError:
                pass
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

def build_canopy(glass_src, body):
    # Separate cleanly by explicit role (never by tri count — ws has more tris than top!)
    sides = [o for o in glass_src if o.get('grole') == 'side']
    tops = [o for o in glass_src if o.get('grole') == 'top']
    ws = next(o for o in glass_src if o.get('grole') == 'ws')
    print('CANOPY parts:', [(o.get('grole'), tris(o), np.round(box(o)[0],3).tolist(), np.round(box(o)[1],3).tolist()) for o in glass_src])

    # Trim overlaps cleanly before joining:
    # - ws vs top/side at y = -4.12
    # - top outer straight edge at |x| = 0.610
    # - side trimmed under top (y > -4.12, |x| < 0.610) and under ws (y < -4.12, |x| < 0.555)
    Y_SEAM = -4.12
    X_TOP = 0.610
    X_WS = 0.555

    def prep_bm(o, orient=True):
        b = bmesh.new(); b.from_mesh(o.data)
        bmesh.ops.remove_doubles(b, verts=b.verts, dist=1e-4)
        if orient: _orient_out(b)
        return b

    # WS
    bw = prep_bm(ws)
    _bisect_keep(bw, (0, Y_SEAM, 0), (0, 1, 0), -1)
    bw.normal_update()
    bw.to_mesh(ws.data); bw.free(); ws.data.update()

    # TOP (left & right)
    top_inner_verts = []
    for o in tops:
        sx = 1 if box(o)[0][0] + box(o)[1][0] > 0 else -1
        bt = prep_bm(o)
        _bisect_keep(bt, (0, Y_SEAM, 0), (0, 1, 0), 1)
        _bisect_keep(bt, (sx * X_TOP, 0, 0), (sx, 0, 0), -1)
        bt.normal_update(); bt.to_mesh(o.data); bt.free(); o.data.update()

    # SIDE (left & right)
    for o in sides:
        sx = 1 if box(o)[0][0] + box(o)[1][0] > 0 else -1
        bs = prep_bm(o)
        # Bisect along Y_SEAM, X_TOP, X_WS globally (no holes introduced), then drop overlapped faces
        for co, no in (((0, Y_SEAM, 0), (0, 1, 0)), ((sx*X_TOP, 0, 0), (sx, 0, 0)), ((sx*X_WS, 0, 0), (sx, 0, 0))):
            bmesh.ops.bisect_plane(bs, geom=list(bs.verts)+list(bs.edges)+list(bs.faces), dist=1e-5, plane_co=Vector(co), plane_no=Vector(no))
        kill = []
        for f in bs.faces:
            fc = f.calc_center_median()
            if fc.y > Y_SEAM and abs(fc.x) < X_TOP - 1e-4: kill.append(f)
            elif fc.y < Y_SEAM and abs(fc.x) < X_WS - 1e-4: kill.append(f)
        if kill: bmesh.ops.delete(bs, geom=kill, context='FACES')
        bs.normal_update(); bs.to_mesh(o.data); bs.free(); o.data.update()

    # Collect open boundary edges BEFORE joining so border frames follow exact canopy & windscreen outlines
    # (Skip the inner centre edges of top at |x| < 0.075 — handled by centre post & bridge)
    border_segs = []
    for o in sides + tops + [ws]:
        b = bmesh.new(); b.from_mesh(o.data)
        for e in b.edges:
            if len(e.link_faces) == 1:
                p0, p1 = e.verts[0].co.copy(), e.verts[1].co.copy()
                mid = (p0 + p1) * 0.5
                if o in tops and abs(mid.x) < 0.075 and mid.y > Y_SEAM + 0.02: continue
                if o in sides and abs(mid.x) < 0.075 and mid.y > Y_SEAM + 0.02: continue
                # Keep top/side outer edges & ws perimeter (including y=Y_SEAM brow edge)
                if o in sides and abs(abs(mid.x) - X_TOP) < 0.015 and mid.y > Y_SEAM + 0.02: continue
                border_segs.append((p0, p1))
        b.free()

    # Keep a joined copy of ALL cleaned shell (before bisecting out frames) to define the exact hull hole
    shell = join(glass_src)
    weld(shell, 2e-4)
    bm = bmesh.new(); bm.from_mesh(shell.data)
    _orient_out(bm)

    # Bridge the top centre gap (|x| = 0.060, y = -4.12..-2.95) using existing boundary verts (zero primitives)
    inner_l = [e for e in bm.edges if len(e.link_faces) == 1 and -0.075 < (e.verts[0].co.x+e.verts[1].co.x)/2 < -0.04 and (e.verts[0].co.y+e.verts[1].co.y)/2 > Y_SEAM - 0.01]
    inner_r = [e for e in bm.edges if len(e.link_faces) == 1 and 0.04 < (e.verts[0].co.x+e.verts[1].co.x)/2 < 0.075 and (e.verts[0].co.y+e.verts[1].co.y)/2 > Y_SEAM - 0.01]
    if inner_l and inner_r:
        bmesh.ops.bridge_loops(bm, edges=inner_l + inner_r)
        _orient_out(bm)

    # Save exact hole-cutter BVH & outer boundary segments of the full shell
    hole_bm = bm.copy()
    def _seam(e):   # where two panes meet: not the edge of the opening
        m = (e.verts[0].co + e.verts[1].co) / 2; f = e.link_faces[0]; t = (e.verts[1].co - e.verts[0].co).normalized()
        out = t.cross(f.normal); out = out if out.dot(m - f.calc_center_median()) > 0 else -out
        return hole_bvh.find_nearest(m + out.normalized()*.03)[3] < .008
    bmesh.ops.triangulate(hole_bm, faces=list(hole_bm.faces))
    hole_bvh = BVHTree.FromBMesh(hole_bm)
    hole_bsegs = [(e.verts[0].co.copy(), e.verts[1].co.copy()) for e in hole_bm.edges if len(e.link_faces) == 1 and not _seam(e)]
    hole_bm.free()

    # Compute vertex distances to border segments for exact 4.5 cm outer border cut
    d_border = {}
    for v in bm.verts:
        p = v.co
        d_border[v] = min(_seg_dist(p, a, b) for a, b in border_segs) if border_segs else 9.0

    # Cut straight frame lines with bmesh bisects
    planes = [
        ((0, -3.40 - 0.032, 0), (0, 1, 0), None),
        ((0, -3.40 + 0.032, 0), (0, 1, 0), None),
        ((0, -2.93 - 0.028, 0), (0, 1, 0), None),
        ((0, -2.93 + 0.028, 0), (0, 1, 0), None),
        ((0, Y_SEAM - 0.025, 0), (0, 1, 0), None),
        ((0, Y_SEAM + 0.025, 0), (0, 1, 0), None),
        ((-0.055, 0, 0), (1, 0, 0), None),
        ((+0.055, 0, 0), (1, 0, 0), None),
        ((0, 0, 1.865), (0, 0, 1), 'rear'),
        ((0, 0, 2.30), (0, 0, 1), 'rear'),
    ]
    # Also cut clean vertical seam strip along |x| = X_TOP so top/side join is covered by a crisp 5 cm rib
    planes += [
        ((X_TOP - 0.030, 0, 0), (1, 0, 0), 'rear'),
        ((X_TOP + 0.030, 0, 0), (1, 0, 0), 'rear'),
        ((-X_TOP - 0.030, 0, 0), (1, 0, 0), 'rear'),
        ((-X_TOP + 0.030, 0, 0), (1, 0, 0), 'rear'),
    ]
    for co, no, filt in planes:
        if filt == 'rear':
            g = [f for f in bm.faces if f.calc_center_median().y > Y_SEAM]
        elif filt == 'upper':
            g = [f for f in bm.faces if f.calc_center_median().y > Y_SEAM and f.calc_center_median().z > 2.30]
        else:
            g = list(bm.faces)
        if not g: continue
        es = {e for f in g for e in f.edges}; vs = {v for f in g for v in f.verts}
        res = bmesh.ops.bisect_plane(bm, geom=list(vs)+list(es)+g, dist=1e-5, plane_co=Vector(co), plane_no=Vector(no))
        for el in res['geom_cut']:
            if isinstance(el, bmesh.types.BMVert) and el not in d_border:
                p = el.co
                d_border[el] = min(_seg_dist(p, a, b) for a, b in border_segs) if border_segs else 9.0

    # Ensure every vertex has d_border
    for v in bm.verts:
        if v not in d_border:
            d_border[v] = min(_seg_dist(v.co, a, b) for a, b in border_segs) if border_segs else 9.0

    # Exact iso-contour cut at 4.5 cm from border segments
    _cut_iso_distance(bm, d_border, iso=0.045)
    # Remove microscopic/zero-length slivers created by close bisect planes before splitting
    bmesh.ops.dissolve_degenerate(bm, dist=5e-4, edges=list(bm.edges))
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=1.5e-3)
    bm.normal_update()
    for v in bm.verts:
        if v not in d_border:
            d_border[v] = min(_seg_dist(v.co, a, b) for a, b in border_segs) if border_segs else 9.0

    # Classify frame vs glass faces ON bm (before copying, so d_border BMVert keys match!)
    fr_lay = bm.faces.layers.int.new('is_fr')
    n_border_fr = 0
    for f in bm.faces:
        c = f.calc_center_median()
        ax = abs(c.x)
        db_avg = sum(d_border.get(v, 9.0) for v in f.verts) / len(f.verts)
        fr = False
        if db_avg < 0.045:
            fr = True; n_border_fr += 1
        elif ax < 0.055: fr = True
        elif abs(c.y - Y_SEAM) < 0.025: fr = True
        elif c.y > Y_SEAM:
            if abs(c.y + 3.40) < 0.032: fr = True
            elif abs(c.y + 2.93) < 0.028: fr = True
            elif c.z < 1.865: fr = True
            elif abs(ax - X_TOP) < 0.030: fr = True
        f[fr_lay] = 1 if fr else 0
    print('FRAMES classified: border=', n_border_fr, 'total=', sum(f[fr_lay] for f in bm.faces), 'of', len(bm.faces))

    frame_bm = bm.copy()
    glass_bm = bm.copy()
    bm.free()

    fr_f = frame_bm.faces.layers.int['is_fr']
    fr_g = glass_bm.faces.layers.int['is_fr']
    bmesh.ops.delete(frame_bm, geom=[f for f in frame_bm.faces if f[fr_f] == 0], context='FACES')
    bmesh.ops.delete(glass_bm, geom=[f for f in glass_bm.faces if f[fr_g] == 1], context='FACES')

    # Clean glass: weld, remove degenerate edges & tiny shards, orient outward (NO collapse decimator spikes!)
    bmesh.ops.dissolve_degenerate(glass_bm, dist=1e-3, edges=list(glass_bm.edges))
    bmesh.ops.remove_doubles(glass_bm, verts=list(glass_bm.verts), dist=2.5e-3)
    bmesh.ops.delete(glass_bm, geom=[f for f in glass_bm.faces if f.calc_area() < 1e-6], context='FACES')
    _orient_out(glass_bm)
    # Remove any isolated tiny glass component (< 15 faces) and rear slivers behind y=-2.93
    seen = set()
    for v in list(glass_bm.verts):
        if v in seen: continue
        st = [v]; comp = {v}; seen.add(v)
        while st:
            u = st.pop()
            for e in u.link_edges:
                w = e.other_vert(u)
                if w not in seen: seen.add(w); comp.add(w); st.append(w)
        fs = [f for f in glass_bm.faces if f.verts[0] in comp]
        if len(fs) < 15 or all(f.calc_center_median().y > -2.93 for f in fs):
            bmesh.ops.delete(glass_bm, geom=fs, context='FACES')
    bmesh.ops.delete(glass_bm, geom=[v for v in glass_bm.verts if not v.link_faces], context='VERTS')
    bmesh.ops.dissolve_limit(glass_bm, angle_limit=math.radians(5.0), use_dissolve_boundaries=False, verts=list(glass_bm.verts), edges=list(glass_bm.edges))
    bmesh.ops.triangulate(glass_bm, faces=list(glass_bm.faces))
    bmesh.ops.recalc_face_normals(glass_bm, faces=list(glass_bm.faces))
    _orient_out(glass_bm)

    # Build frame outer offset (+6 mm) and inner return lip (-8 mm along outward normal) so frames read solid
    bmesh.ops.dissolve_degenerate(frame_bm, dist=1e-3, edges=list(frame_bm.edges))
    bmesh.ops.remove_doubles(frame_bm, verts=list(frame_bm.verts), dist=2e-3)
    bmesh.ops.delete(frame_bm, geom=[f for f in frame_bm.faces if f.calc_area() < 1e-6], context='FACES')
    # the posts do not quite reach the brow bar: a piece of each, moved on, lies under the joint
    for x0 in (0, X_TOP, -X_TOP):
        fs = [f for f in frame_bm.faces if abs(f.calc_center_median().x - x0) < (.056 if x0 == 0 else .031) and -4.07 < f.calc_center_median().y < -3.95]
        zs = lambda y: np.mean([v.co.z for v in sorted((v for v in frame_bm.verts if abs(v.co.x - x0) < .06), key=lambda v: abs(v.co.y - y))[:6]])
        z = (zs(-4.075) + zs(-4.165)) / 2
        new = [v for v in bmesh.ops.duplicate(frame_bm, geom=fs)['geom'] if isinstance(v, bmesh.types.BMVert)]
        c = sum((v.co for v in new), Vector()) / len(new)
        for v in new: v.co += Vector((0, Y_SEAM - c.y, z - .003 - c.z))
    _orient_out(frame_bm)
    # Compute smooth outward vertex normal strictly away from interior centre (never flips inward!)
    ctr = Vector((0, -3.45, 1.50))
    orig_nrm = {}
    for v in frame_bm.verts:
        n = sum((f.normal for f in v.link_faces), Vector())
        if n.length < 1e-6: n = v.co - ctr
        n.normalize()
        if n.dot(v.co - ctr) < 0: n = -n
        orig_nrm[v] = n
        v.co += n * 0.006
    # Planar dissolve BEFORE extruding lip keeps frame strips razor straight and super lean!
    bmesh.ops.dissolve_limit(frame_bm, angle_limit=math.radians(7.0), use_dissolve_boundaries=False, verts=list(frame_bm.verts), edges=list(frame_bm.edges))
    bmesh.ops.triangulate(frame_bm, faces=list(frame_bm.faces))
    frame_bm.normal_update()

    # Export glass object (clean planar-dissolved mesh, zero collapse spikes!)
    g_mesh = bpy.data.meshes.new('glass')
    glass_bm.to_mesh(g_mesh); glass_bm.free()
    glass_obj = bpy.data.objects.new('glass', g_mesh)
    bpy.context.scene.collection.objects.link(glass_obj)
    glass_obj['c'] = CLS['glass']
    # Remove any old material/UV/color attrs on glass; assign clean glass material
    glass_obj.data.materials.clear()
    gmat = bpy.data.materials.new('glass'); gmat.use_nodes = True
    gb = gmat.node_tree.nodes['Principled BSDF']
    gb.inputs['Base Color'].default_value = (0.05, 0.075, 0.07, 1.0)
    gb.inputs['Alpha'].default_value = 0.38
    gb.inputs['Metallic'].default_value = 0.0
    gb.inputs['Roughness'].default_value = 0.06
    gmat.use_backface_culling = False
    if hasattr(gmat, 'surface_render_method'): gmat.surface_render_method = 'BLENDED'
    glass_obj.data.materials.append(gmat)
    act(glass_obj)
    bpy.ops.object.shade_smooth()
    print('GLASS node ready:', tris(glass_obj), *[np.round(x, 3) for x in box(glass_obj)])

    # Return frame object separately so cut_hull_hole NEVER deletes frame faces!
    frame_bm.to_mesh(shell.data); frame_bm.free(); shell.data.update()
    shell.data.materials.clear()
    pm = next((m for m in bpy.data.materials if m.name.startswith('ka52_paint')), None)
    if pm: shell.data.materials.append(pm)
    cls(shell, 'paint')
    print('FRAMES ready:', tris(shell))

    return glass_obj, shell, hole_bvh, hole_bsegs

def cut_hull_hole(body_obs, hole_bvh, hole_bsegs):
    """Subdivide only hull paint faces straddling the glass opening outline until <2.5 cm, then delete covered faces."""
    def is_covered(p):
        loc, nrm, idx, d = hole_bvh.find_nearest(p)
        if loc is None or d > 0.15: return False
        db = min(_seg_dist(loc, a, b) for a, b in hole_bsegs) if hole_bsegs else 9.0
        # Stay well inside the 4.5 cm outer border frame so ZERO sawtooth edge ever peeks out!
        return db > (.022 if p.y < -4.12 else .014)

    removed = 0
    for o in body_obs:
        if o['c'] != CLS['paint']: continue
        a, b = box(o)
        if b[1] < -4.75 or a[1] > -2.70 or b[2] < 1.65 or a[0] > 0.95 or b[0] < -0.95: continue
        bm = bmesh.new(); bm.from_mesh(o.data)
        bmesh.ops.triangulate(bm, faces=list(bm.faces))
        for _ in range(5):
            strad_edges = set()
            for f in bm.faces:
                fc = f.calc_center_median()
                if fc.y < -4.75 or fc.y > -2.70 or fc.z < 1.65 or abs(fc.x) > 0.96: continue
                cov = [is_covered(v.co) for v in f.verts]
                if any(cov) and not all(cov):
                    for e in f.edges:
                        if e.calc_length() > 0.014: strad_edges.add(e)
            if not strad_edges: break
            bmesh.ops.subdivide_edges(bm, edges=list(strad_edges), cuts=1, use_grid_fill=True)
            bmesh.ops.triangulate(bm, faces=list(bm.faces))
        kill = []
        for f in bm.faces:
            fc = f.calc_center_median()
            if fc.y < -4.75 or fc.y > -2.70 or fc.z < 1.65 or abs(fc.x) > 0.96: continue
            if is_covered(fc):
                kill.append(f)
        if kill:
            removed += len(kill)
            bmesh.ops.delete(bm, geom=kill, context='FACES')
        near = {v for v in bm.verts if -4.8 < v.co.y < -2.6 and v.co.z > 1.6 and not v.is_boundary}
        bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(2.5), use_dissolve_boundaries=False, verts=list(near), edges=[e for e in bm.edges if e.verts[0] in near and e.verts[1] in near])
        bmesh.ops.triangulate(bm, faces=list(bm.faces))
        bm.to_mesh(o.data); bm.free(); o.data.update()
    print('HOLE removed hull faces:', removed)

def line_cabin(body_obs):
    """A dark lining: copies of the hull skin round the cockpit, 12 mm further in, so that no camouflage shows inside."""
    out = []
    for o in body_obs:
        if o['c'] != CLS['paint']: continue
        a, b = box(o)
        if b[1] < -4.75 or a[1] > -2.70 or b[2] < 1.65 or a[0] > 0.95 or b[0] < -0.95: continue
        bm = bmesh.new(); bm.from_mesh(o.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if not (-4.75 < f.calc_center_median().y < -2.45 and f.calc_center_median().z > 1.35 and abs(f.calc_center_median().x) < 0.95)], context='FACES')
        if len(bm.faces) < 200: bm.free(); continue
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.012)
        _orient_out(bm); n = {v: v.normal.copy() for v in bm.verts}
        for v in bm.verts: v.co -= n[v]*.012
        me = bpy.data.meshes.new('lining'); bm.to_mesh(me); bm.free(); [me.materials.append(m) for m in o.data.materials]
        q = bpy.data.objects.new('lining', me); bpy.context.scene.collection.objects.link(q); slim(q, 900); cls(q, 'cab'); out.append(q); print('LINING', tris(q), len(o.data.polygons))
    body_obs.extend(out)

def build_cockpit(mi_objs, body):
    """Take rear pilot tub from heli_bulat.glb node body material inter, cut canopy frames, place twice side by side."""
    src = next(o for o in mi_objs if o.name == 'body')
    inter_idx = next(i for i, m in enumerate(src.data.materials) if m and m.name == 'inter')
    bm = bmesh.new(); bm.from_mesh(src.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index != inter_idx], context='FACES')
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=5e-4)
    # Keep only rear (pilot) tub (y < 2.02)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().y > 2.02], context='FACES')

    # Connected components: delete canopy arch rails and tiny microscopic bolts/knobs (< 35 faces)
    seen = set(); kill_fs = set()
    for v in bm.verts:
        if v in seen: continue
        st = [v]; comp = {v}; seen.add(v)
        while st:
            u = st.pop()
            for e in u.link_edges:
                w = e.other_vert(u)
                if w not in seen: seen.add(w); comp.add(w); st.append(w)
        fs = [f for f in bm.faces if f.verts[0] in comp]
        if not fs: continue
        co = np.array([x.co[:] for x in comp])
        lo, hi = co.min(0), co.max(0)
        # Canopy arch rails (above sill, spanning rear to front)
        if lo[2] > 3.0 and hi[1] - lo[1] > 0.5:
            kill_fs.update(fs)
        # Keep big structural parts (tub, seat, headrest, panel, coaming, rails); drop tiny knobs/screws/buttons
        elif len(fs) < 35 and not (lo[0] > -0.22 and hi[0] < 0.22 and hi[2] > 2.95 and lo[1] < 1.1):
            kill_fs.update(fs)

    # Also cut away canopy frames & front teal glazing overhang from the main tub shell
    for f in bm.faces:
        if f in kill_fs: continue
        c = f.calc_center_median()
        ax = abs(c.x)
        # Front teal glazing overhang above coaming
        if c.y > 1.80 and c.z > 2.75: kill_fs.add(f)
        # Side canopy frames above sill (keep rear wall y<0.93, seat |x|<0.27 & y<1.55, panel y>1.55 & z<3.16)
        elif c.z > 2.74 and c.y > 0.93 and c.y < 1.60 and ax > 0.27: kill_fs.add(f)
        # Top canopy roof bars above headrest & panel
        elif c.z > 3.23 and c.y > 0.92: kill_fs.add(f)
        elif c.z > 3.16 and c.y > 1.55: kill_fs.add(f)
        elif c.z > 3.24: kill_fs.add(f)
        # Rear corner frame ears jutting sideways at top
        elif c.z > 3.05 and ax > 0.34: kill_fs.add(f)

    if kill_fs:
        bmesh.ops.delete(bm, geom=list(kill_fs), context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')

    # Keep only inter material slot on the new mesh
    inter_mat = src.data.materials[inter_idx]
    for f in bm.faces: f.material_index = 0
    me = bpy.data.meshes.new('cab_proto')
    bm.to_mesh(me); bm.free()
    me.materials.append(inter_mat)
    cab0 = bpy.data.objects.new('cab_proto', me)
    bpy.context.scene.collection.objects.link(cab0)
    # Remove any other objects from heli_bulat.glb
    for o in mi_objs: bpy.data.objects.remove(o)

    # Decimate single tub gently (planar dissolve first to avoid spiky triangles!)
    act(cab0); dm = cab0.modifiers.new('p', 'DECIMATE'); dm.decimate_type = 'DISSOLVE'; dm.angle_limit = math.radians(5.0); dm.use_dissolve_boundaries = False
    bpy.ops.object.modifier_apply(modifier='p')
    b = bmesh.new(); b.from_mesh(cab0.data); bmesh.ops.triangulate(b, faces=b.faces); b.to_mesh(cab0.data); b.free()
    slim(cab0, 1400)
    print('CAB single tub tris =', tris(cab0))

    # Center local X, orient nose from +Y -> -Y (rotate 180 deg around Z)
    a, b = box(cab0)
    xc = (a[0] + b[0]) * 0.5
    # In bulat: rear wall ~0.83, seat ~0.95..1.54, panel ~1.70, floor ~2.24, headrest top ~3.22
    # Target in ka52: x = +-0.40, headrest top ~2.45 (12cm below glass ~2.57), rear wall ~ -2.86, panel ~ -3.82
    sx_s, sy_s, sz_s = 0.82, 1.05, 0.88
    # Pivot at (xc, 0.90, 3.22) -> after 180 deg Z rot, y=0.90 -> target -2.90, z=3.22 -> target 2.45
    M_base = T((0, -2.90, 2.45)) @ S(sx_s, sy_s, sz_s) @ Matrix.Rotation(math.pi, 4, 'Z') @ T((-xc, -0.90, -3.22))
    for side in (-1, 1):
        q = dup(cab0, T((side * 0.39, 0, 0)) @ M_base)
        cls(q, 'cab')
        body.append(q)

    # Reuse the tub's rear bulkhead (no primitives!) to close the view backwards & downwards cleanly
    bm_w = bmesh.new(); bm_w.from_mesh(cab0.data)
    bmesh.ops.delete(bm_w, geom=[f for f in bm_w.faces if f.calc_center_median().y > 0.96], context='FACES')
    me_w = bpy.data.meshes.new('cab_back'); bm_w.to_mesh(me_w); bm_w.free(); me_w.materials.append(inter_mat)
    back = bpy.data.objects.new('cab_back', me_w); bpy.context.scene.collection.objects.link(back)
    back.data.transform(T((0, -2.82, 2.44)) @ S(1.90, 0.8, 0.96) @ Matrix.Rotation(math.pi, 4, 'Z') @ T((-xc, -0.90, -3.22)))
    cls(back, 'cab'); body.append(back)

    # Reuse a slice of the tub's floor/lower tray (kept strictly inside hull, behind windscreen nose) to seal downwards
    bm_f = bmesh.new(); bm_f.from_mesh(cab0.data)
    bmesh.ops.delete(bm_f, geom=[f for f in bm_f.faces if f.calc_center_median().z > 2.42], context='FACES')
    if len(bm_f.faces):
        me_f = bpy.data.meshes.new('cab_floor'); bm_f.to_mesh(me_f); bm_f.free(); me_f.materials.append(inter_mat)
        flr = bpy.data.objects.new('cab_floor', me_f); bpy.context.scene.collection.objects.link(flr)
        # Keep front edge behind y=-4.18 and floor z ~ 1.66 so it never pokes through nose or windscreen!
        flr.data.transform(T((0, -3.50, 1.66)) @ S(1.85, 1.15, 0.5) @ Matrix.Rotation(math.pi, 4, 'Z') @ T((-xc, -1.40, -2.30)))
        cls(flr, 'cab'); body.append(flr)
        print('CAB floor box:', *[np.round(x, 3) for x in box(flr)])
    else:
        bm_f.free()

    bpy.data.objects.remove(cab0)
    print('COCKPIT placed: total cab tris =', sum(tris(o) for o in body if o['c'] == CLS['cab']))

glass_obj, frames_obj, hole_bvh, hole_bsegs = build_canopy(glass_src, body)
cut_hull_hole(body, hole_bvh, hole_bsegs)
line_cabin(body)
body.append(frames_obj)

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
# the Mi-28's gun barrel, on the right side where the Ka-52 carries it; rear pilot tub for cockpit
mi = load(MI)
g = next(o for o in mi if o.name.startswith('gun')); weld(g)
gl = loose(g); keep = [p for p in gl if box(p)[0][0] > -.05 and box(p)[1][0] < .13 and box(p)[1][1] > 2]
mi_rest = [x for x in mi if x is not g]
for o in [p for p in gl if p not in keep]: bpy.data.objects.remove(o)
gun = join(keep); a, b = box(gun); c = (a+b)/2
gun.data.transform(T((-.95, -4.08, 1.25)) @ S(1.15, 1, 1.15) @ Matrix.Rotation(math.pi, 4, 'Z') @ T(-Vector(c))); cls(gun, 'gun'); body.append(gun)
build_cockpit(mi_rest, body)

src = {}
def finish(l, name):
    for o in l:
        me = o.data; me.attributes.new('cls', 'FLOAT', 'FACE').data.foreach_set('value', np.full(len(me.polygons), o['c'], 'f'))
        if not me.uv_layers: me.uv_layers.new(name='old')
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
unwrap(obs, {5: .5, 4: .6, 3: .7, 8: .8, 12: .8, 10: .8, 14: .6})
bpy.ops.wm.save_as_mainfile(filepath=OUT+'/mesh.blend')

# maps for the painter (exclude glass from atlas and AO bake!)
glass_obj.hide_render = True; glass_obj.select_set(False)
s = bpy.context.scene; s.render.engine = 'CYCLES'; s.cycles.samples = 1; s.cycles.device = 'CPU'; s.world = bpy.data.worlds.new('w'); s.world.light_settings.distance = .7
img = bpy.data.images.new('bake', N, N, float_buffer=True, alpha=True); img.colorspace_settings.name = 'Non-Color'
orig = {m: next((n.image for n in m.node_tree.nodes if n.type == 'TEX_IMAGE' and any(l.to_socket.name == 'Base Color' for l in n.outputs[0].links)), None) for m in bpy.data.materials if m.node_tree and m.name != 'glass'}
def mats(kind):
    for m in orig:
        t = m.node_tree; t.nodes.clear(); o = t.nodes.new('ShaderNodeOutputMaterial'); e = t.nodes.new('ShaderNodeEmission'); t.links.new(e.outputs[0], o.inputs[0]); L = t.links.new; q = e.inputs[0]
        if kind in ('pos', 'nrm'): x = t.nodes.new('ShaderNodeNewGeometry'); L(x.outputs['Position' if kind == 'pos' else 'Normal'], q)
        if kind == 'cls': x = t.nodes.new('ShaderNodeAttribute'); x.attribute_name = 'cls'; L(x.outputs['Fac'], q)
        if kind == 'base' and orig[m]: x = t.nodes.new('ShaderNodeTexImage'); x.image = orig[m]; u = t.nodes.new('ShaderNodeUVMap'); u.uv_map = 'old'; L(u.outputs[0], x.inputs[0]); L(x.outputs[0], q)
        i = t.nodes.new('ShaderNodeTexImage'); i.image = img; t.nodes.active = i
bpy.ops.object.select_all(action='DESELECT')
for o in obs: o.select_set(True)
bpy.context.view_layer.objects.active = obs[0]
for kind in ('pos', 'nrm', 'cls', 'base', 'ao'):
    mats(kind); s.cycles.samples = 48 if kind == 'ao' else 1
    img.pixels.foreach_set(np.zeros(N*N*4, 'f')); img.update()
    bpy.ops.object.bake(type='AO' if kind == 'ao' else 'EMIT', margin=0 if kind == 'cls' else 6, use_clear=False)
    a = np.empty(N*N*4, 'f'); img.pixels.foreach_get(a); np.save(f'{OUT}/{kind}.npy', a.reshape(N, N, 4)[::-1])
print('DONE', sum(tris(o) for o in obs) + tris(glass_obj))
