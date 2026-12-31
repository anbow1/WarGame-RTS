"""Reshapes the downloaded Ka-52's own parts: longer nacelles, aerofoil wings and tail, rounded pods."""
import bmesh, math, numpy as np
from mathutils import Vector as V
def edit(o, f, weld=0.):
    b = bmesh.new(); b.from_mesh(o.data)
    if weld: bmesh.ops.remove_doubles(b, verts=b.verts, dist=weld)
    f(b); b.normal_update(); b.to_mesh(o.data); b.free(); o.data.update()
def cut(b, co, no, faces=None, clear=False):
    g = faces if faces is not None else list(b.faces); es = {e for f in g for e in f.edges}; vs = {v for f in g for v in f.verts}
    return bmesh.ops.bisect_plane(b, geom=list(vs)+list(es)+list(g), dist=1e-5, plane_co=V(co), plane_no=V(no), clear_outer=clear)
def naca(c): c = min(max(c, 0), 1); return (1.4845*c**.5-.63*c-1.758*c**2+1.4215*c**3-.5075*c**4)/.5   # 0..1, thickest at 30 %
def aerofoil(o, span, chord, thick, half, cuts=(), flap=None, outline=None, weld=.02, spans=()):
    """half(s): half thickness, s = 0..1 along the span; outline(s, c) -> new (span, chord) place"""
    def f(b):
        p = np.array([v.co for v in b.verts]); a0, a1 = p[:, span].min(), p[:, span].max(); L = a1-a0
        e = [p[p[:, span] < a0+.06*L], p[p[:, span] > a1-.06*L]]; lo = [q[:, chord].min() for q in e]; hi = [q[:, chord].max() for q in e]; mid = [(q[:, thick].min()+q[:, thick].max())/2 for q in e]
        lin = lambda t, s: t[0]+(t[1]-t[0])*s
        for c in list(cuts)+([flap-.012, flap, flap+.012] if flap else []):
            q0, q1 = V((0, 0, 0)), V((0, 0, 0)); q0[span], q1[span] = a0, a1; q0[chord] = lo[0]+(hi[0]-lo[0])*c; q1[chord] = lo[1]+(hi[1]-lo[1])*c
            t = V((0, 0, 0)); t[thick] = 1; cut(b, q0, (q1-q0).cross(t).normalized())
        for q in spans:
            q0, n = V((0, 0, 0)), V((0, 0, 0)); q0[span] = a0+L*q; n[span] = 1; cut(b, q0, n)
        for v in b.verts:
            s = (v.co[span]-a0)/L; l, h = lin(lo, s), lin(hi, s); c = (v.co[chord]-l)/(h-l); m = lin(mid, s); d = v.co[thick]-m; k = half(s)*max(naca(c), .05 if c > .5 else 0)
            if flap and abs(c-flap) < .003: k *= .72
            v.co[thick] = m+(k if d > 0 else -k)
            if outline: v.co[span], v.co[chord] = outline(s, min(max(c, 0), 1))
        bmesh.ops.remove_doubles(b, verts=b.verts, dist=.004)
    edit(o, f, weld)
def nacelle(o, sx):
    """short fat engine barrel: rounded-square section, intake lip with a domed filter, exhaust pipe turned out and up"""
    cx, cz, R = .98, 2.22, .48
    st = [  # y, centre x, centre z, half width, half height, squareness  (path runs exhaust -> intake)
        (.62, 1.10, 2.31, .11, .11, 2), (.92, 1.19, 2.36, .16, .16, 2), (.95, 1.20, 2.365, .205, .205, 2), (.90, 1.18, 2.355, .225, .225, 2), (.70, 1.10, 2.31, .25, .25, 2.2),
        (.52, 1.03, 2.26, .36, .35, 2.6), (.36, cx, cz, .45, .45, 3.2), (.20, cx, cz, R, R, 3.6), (-.20, cx, cz, R, R, 3.6),
        (-.22, cx, cz, R+.018, R+.018, 3.6), (-.36, cx, cz, R+.018, R+.018, 3.6), (-.38, cx, cz, R, R, 3.6), (-1.18, cx, cz, R, R, 3.6),
        (-1.20, cx, cz, R+.018, R+.018, 3.6), (-1.34, cx, cz, R+.018, R+.018, 3.6), (-1.36, cx, cz, R, R, 3.6), (-2.40, cx, cz, R, R, 3.6),
        (-2.58, cx, cz, .47, .47, 2.7), (-2.68, cx, cz, .44, .44, 2.3), (-2.69, cx, cz, .41, .41, 2.1), (-2.64, cx, cz, .385, .385, 2), (-2.55, cx, cz, .36, .36, 2),
        (-2.58, cx, cz, .345, .345, 2), (-2.65, cx, cz, .325, .325, 2), (-2.71, cx, cz, .28, .28, 2), (-2.755, cx, cz, .21, .21, 2), (-2.78, cx, cz, .13, .13, 2), (-2.794, cx, cz, .055, .055, 2)]
    def f(b):
        cut(b, (0, -2.25, 0), (0, 1, 0)); bmesh.ops.delete(b, geom=list(b.faces), context='FACES_ONLY')
        rim = [e for e in b.edges if all(abs(v.co.y+2.25) < 1e-3 for v in e.verts)]
        bmesh.ops.delete(b, geom=[e for e in b.edges if e not in set(rim)], context='EDGES'); bmesh.ops.delete(b, geom=[v for v in b.verts if not v.link_edges], context='VERTS')
        bmesh.ops.remove_doubles(b, verts=list(b.verts), dist=.05); bmesh.ops.delete(b, geom=[v for v in b.verts if not v.link_edges], context='VERTS')
        rim = list(b.edges); vs = list(b.verts); c0 = V((cx*sx, 0, cz)); print('NAC rim', len(vs)); ang = {v: math.atan2(v.co.z-c0.z, sx*(v.co.x-c0.x)) for v in vs}
        def place(vv, s):
            y, x0, z0, w, h, e = s
            for v in vv:
                t = ang[v]; c, si = math.cos(t), math.sin(t); k = (abs(c)**e+abs(si)**e)**(-1/e)
                # gently tuck the inner cowl lip back so no sharp corner sticks out next to the hull
                yy = y + (.075 * (-c)**1.5 * min(max((w - .38) / .09, 0.), 1.) if y < -2.54 and c < 0 else 0.)
                v.co = V(((x0+c*k*w)*sx, yy, z0+si*k*h))
        place(vs, st[0]); first = list(rim)
        for s in st[1:]:
            r = bmesh.ops.extrude_edge_only(b, edges=rim)['geom']; new = [g for g in r if isinstance(g, bmesh.types.BMVert)]
            for v in new: u = min(vs, key=lambda q: (q.co-v.co).length_squared); ang[v] = ang[u]
            place(new, s); vs = new; rim = [g for g in r if isinstance(g, bmesh.types.BMEdge) and all(v in set(new) for v in g.verts)]
        # close the dust-filter dome cleanly to a single centre apex (smooth triangle fan)
        r = bmesh.ops.extrude_edge_only(b, edges=rim)['geom']; tip = [g for g in r if isinstance(g, bmesh.types.BMVert)]
        bmesh.ops.pointmerge(b, verts=tip, merge_co=V((cx*sx, -2.80, cz)))
        bmesh.ops.holes_fill(b, edges=first)
        bmesh.ops.recalc_face_normals(b, faces=b.faces)
    edit(o, f, .02)
def hull_x(y, z):
    """half width of the remapped hull at station y, height z"""
    ys, A, LO, HI = PROF; a = np.interp(y, ys, A); lo, hi = np.interp(y, ys, LO), np.interp(y, ys, HI); zc, b = (lo+hi)/2, (hi-lo)/2; w = min(abs(z-zc)/b, .999)
    n = float(_nexp(np.array(y))); n = 2+(n-2)*(.78 if z > zc else 1.15); return a*(1-w**n)**(1/n)
def pod(o, sx):
    def f(b):
        for y in np.linspace(-1.45, .05, 16)[1:-1]: cut(b, (0, y, 0), (0, 1, 0))
        for v in b.verts:
            t = (v.co.y+1.45)/1.5; d = V((v.co.x-3.52*sx, 0, v.co.z-1.62)); R = .2
            r = R*math.sqrt(max(0, 1-((.28-t)/.28)**2)) if t < .28 else R*(1-.5*((t-.62)/.38)**1.6) if t > .62 else R
            if d.length > .02: d = d.normalized()*(max(r, .015) if d.length > .1 or t < .3 else r*d.length/.12)
            v.co = V((3.52*sx+d.x, -1.85+t*2.2, 1.62+d.z))
        bmesh.ops.remove_doubles(b, verts=b.verts, dist=.008)
    edit(o, f, .02)
def fin(o):
    le = lambda z: 5.93+(z-2.6)*.682; te = lambda z: 7.93-(z-2.6)*.153
    def f(b):
        for h in (2.7, 2.85, 3.0, 3.2, 3.4):
            fs = [q for q in b.faces if q.calc_center_median().z > 2.6 and q.calc_center_median().y > 5.6]; cut(b, (0, 0, h), (0, 0, 1), fs)
        # the fin is a shell of its own that dips into the hull: move only its points, leave the spine alone
        seed = min(b.verts, key=lambda v: (v.co-V((.08, 6.8, 3.3))).length); shell = {seed}; st = [seed]
        while st:
            for e in st.pop().link_edges:
                for w in e.verts:
                    if w not in shell and w.co.y < 7.55 and abs(w.co.x) < .135: shell.add(w); st.append(w)
        b.verts.index_update(); FIN_IDX[:] = [v.index for v in shell]
        sp = [v for v in shell if v.co.y < 5.5]; print('FIN shell', len(shell), 'reaches the spine:', len(sp), 'lowest', round(min(v.co.z for v in shell), 2))
        for v in shell:
            z, y = v.co.z, v.co.y; c = (y-le(z))/(te(z)-le(z))
            if z > 4.0: v.co.z -= .10*max(0, (.6-c)/.6)**2*(z-4.0)/.36
            if z < 3.4 and c < .5: v.co.y -= .75*((3.4-max(z, 2.2))/1.1)**2*(1-max(c, 0)/.5)
    edit(o, f)
def endplate(o):
    aerofoil(o, 2, 1, 0, lambda s: .045, cuts=(.03, .08, .16, .3, .5), flap=.70, spans=(.12, .24, .36, .48, .6, .72, .86), outline=lambda s, c: (1.24+1.42*s, (lambda q: 4.05+.52*q**1.3+c*(1.10-.50*q**1.3))(abs(s-.48)/.52)), weld=.012)
def doghouse(o):
    import bpy
    a = np.array([v.co for v in o.data.vertices]); lo, hi = a.min(0), a.max(0)
    edit(o, lambda b: (bmesh.ops.subdivide_edges(b, edges=b.edges, cuts=2, use_grid_fill=True), [bmesh.ops.smooth_vert(b, verts=[v for v in b.verts if v.co.z > lo[2]+.02], factor=.5, use_axis_x=True, use_axis_y=True, use_axis_z=True) for _ in range(5)]), .02)
    def g(b):
        for v in b.verts:
            if v.co.y > -.7: t = (v.co.y+.7)/.52; v.co.y = -.7+t*1.45; v.co.z = 2.58+(v.co.z-2.58)*(1-.45*t*t)
            else: v.co.y = -.7+(v.co.y+.7)*1.35
            v.co.x *= .86; v.co.z -= .16 if v.co.z < 2.625 else .03
    edit(o, g)
# ---- fuselage section: ellipse -> rounded rectangle (superellipse), same width and height per station
FIN_IDX = []; PROF = None
def _co(o):
    a = np.empty(len(o.data.vertices)*3); o.data.vertices.foreach_get('co', a); return a.reshape(-1, 3)
def hull_prof(o, skip=()):
    global PROF
    p = _co(o); m = np.ones(len(p), bool); m[list(skip)] = False; p = p[m]
    ys = np.arange(-6.25, 7.96, .05); a, lo, hi, ok = [], [], [], []
    for yc in ys:
        q = p[np.abs(p[:, 1]-yc) < .06]
        if len(q) < 6: a.append(0); lo.append(0); hi.append(0); ok.append(False); continue
        a.append(np.abs(q[:, 0]).max()); lo.append(q[:, 2].min()); hi.append(q[:, 2].max()); ok.append(True)
    ok = np.array(ok); A = [np.interp(ys, ys[ok], np.array(t)[ok]) for t in (a, lo, hi)]
    A = [np.convolve(np.pad(t, 2, mode='edge'), np.ones(5)/5, 'valid') for t in A]
    PROF = (ys, *A)
def _nexp(y):
    s = lambda t: np.clip(t, 0, 1)**2*(3-2*np.clip(t, 0, 1))
    return np.where(y < -2.8, 2.3+2.2*s((y+5.6)/2.8), 4.5-1.5*s((y-3)/2))
def hull_map(p):
    ys, A, LO, HI = PROF; x, y, z = p[:, 0], p[:, 1], p[:, 2]
    a = np.maximum(np.interp(y, ys, A), .02); zc = (np.interp(y, ys, LO)+np.interp(y, ys, HI))/2; b = np.maximum((np.interp(y, ys, HI)-np.interp(y, ys, LO))/2, .02)
    u, w = x/a, (z-zc)/b; r = np.hypot(u, w); th = np.arctan2(w, u); n = _nexp(y); n = np.where(w > 0, 2+(n-2)*.78, 2+(n-2)*1.15)
    rs = (np.abs(np.cos(th))**n+np.abs(np.sin(th))**n)**(-1/n); k = 1+(rs-1)*np.minimum(1, 1/np.maximum(r, 1e-6))
    inside = (y > ys[0]) & (y < ys[-1]); k = np.where(inside, k, 1)
    fn = np.clip((y + 5.9) / 0.8, 0, 1); fn = fn * fn * (3 - 2 * fn)
    k = 1 + (k - 1) * fn
    return np.stack([u*k*a, y, zc+w*k*b], -1)
def hull(o, skip=()):
    p = _co(o); q = hull_map(p)
    if len(skip): q[list(skip)] = p[list(skip)]
    o.data.vertices.foreach_set('co', q.ravel()); o.data.update()
    if (q[:, 1] < -5.9).sum() > 10:
        def sm(b):
            vs = [v for v in b.verts if v.co.y < -5.92 and not any(e.is_boundary for e in v.link_edges)]
            if vs:
                for _ in range(2):
                    bmesh.ops.smooth_vert(b, verts=vs, factor=.35, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        edit(o, sm)
def blade(o, upper, angle=None):
    """plank -> clean rotor blade: reduce existing blade to clean box outline via convex hull, cut regular span & chord lines,
    map to exact Ka-52 shape. upper turns clockwise seen from above, lower counter-clockwise."""
    m = np.array([0., -.7]); r0, R = .72, 7.25; zr = 4.60 if upper else 3.20
    p0 = _co(o); d0 = p0[:, :2] - m; c0 = d0.mean(0)
    ang = angle if angle is not None else math.atan2(c0[1], c0[0])
    s = np.array([math.cos(ang), math.sin(ang)]); t = np.array([-s[1], s[0]]); L = -t if upper else t
    def f(b):
        # 1. Keep 8 existing verts at the bounding corners and form a clean watertight 6-face slab (zero primitives)
        vs = list(b.verts)
        for v in vs[8:]: bmesh.ops.delete(b, geom=[v], context='VERTS')
        keep = list(b.verts)
        corners = [(r, q, z) for r in (r0, R) for q in (0.0, 1.0) for z in (-0.03, 0.03)]
        for v, co in zip(keep, corners): v.co = V(co)
        bmesh.ops.convex_hull(b, input=keep)
        bmesh.ops.dissolve_limit(b, angle_limit=math.radians(5), use_dissolve_boundaries=False, verts=list(b.verts), edges=list(b.edges))
        # 2. Cut regular span stations (denser on the last 0.65 m) and chord lines (densest at LE & 30% thick)
        for rs in (1.05, 1.35, 1.60, 2.85, 4.10, 5.35, 6.60, 6.82, 7.04):
            cut(b, (rs, 0, 0), (1, 0, 0))
        for cs in (.12, .25, .42, .68):
            cut(b, (0, cs, 0), (0, 1, 0))
        bmesh.ops.remove_doubles(b, verts=b.verts, dist=1e-4)
        # 3. Map (r, c, side) -> exact blade geometry (c=0 leading edge, c=1 trailing edge)
        sm = lambda a, b_, v: min(max((v - a) / (b_ - a), 0.), 1.)**2 * (3 - 2 * min(max((v - a) / (b_ - a), 0.), 1.))
        for v in b.verts:
            r = v.co.x; c = min(max(v.co.y, 0.), 1.); up = v.co.z >= 0
            if r <= 1.05: C = .11; q_le = .055
            elif r < 1.60:
                u_ = sm(1.05, 1.60, r); C = .11 + .42 * u_; q_le = .055 + (.25 * .53 - .055) * u_
            elif r <= 6.60: C = .53; q_le = .25 * .53
            else:
                u_ = (r - 6.60) / (R - 6.60); C = .53 - .23 * u_; q_le = .25 * .53 - .38 * u_
            qn = q_le - c * C
            h_foil = max(C * .06 * naca(c), .0035)
            h_cuff = max(.042 * math.sqrt(max(0., 1. - (2. * c - 1.)**2)), .010)
            if r <= 1.05: half = h_cuff
            elif r < 1.60:
                u_ = sm(1.05, 1.60, r); half = h_cuff * (1 - u_) + h_foil * u_
            else: half = h_foil
            ud = min(max((r - 2.5) / (R - 2.5), 0.), 1.)
            zc = zr + (.095 * (r - r0) - .11 * ud**2 if not upper else .055 * (r - r0) - .15 * ud**2)
            xy = m + r * s + qn * L
            v.co = V((xy[0], xy[1], zc + (half if up else -half)))
        bmesh.ops.remove_doubles(b, verts=b.verts, dist=.0015)
        bmesh.ops.triangulate(b, faces=b.faces)
        bmesh.ops.recalc_face_normals(b, faces=b.faces)
    edit(o, f, .001)
