"""Prepare the infantry soldier GLBs (mesh, single atlas, Mixamo rig, motion clips).

Usage (from the repo root):
  blender -b --python tools/blender/prep_soldier.py -- --faction ru|pl [--stage mesh|rig|all]
          [--out public/models/rts/inf_ru.glb] [--cache C:/tmp/soldier_ru.blend] [--clips idle,run,...]

Stage "mesh": import the downloaded model, drop extra meshes/text, scale to metres (1.8 m, feet at the origin, facing
Blender -Y = glTF +Z), decimate every part to its budget, join to ONE mesh, bake ONE 512x512 base colour atlas from the
original textures, and remap the skin weights onto 22 canonical Mixamo bones (fingers merged into the hand).
Stage "rig": build the Mixamo armature, add the faction's rifle (RIFLES table; its own Rifle bone under the right hand, fitted to the Mixamo rifle-hold
pose), retarget the Mixamo clips (CLIPS table below, one line per clip) and export the GLB (+ asset.extras).

Everything is built from downloaded models only; nothing is made from primitives.
Credits: doctortex (russian soldier), buh (polish soldier + Beryl rifle), both CC BY 4.0; motions from Adobe Mixamo.
"""
import math
import os
import re
import runpy
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
DL = os.path.join(HERE, 'external', 'downloads')
POL_FILE = os.path.join(DL, 'polish_soldier_low_poly.glb')

# ---------------------------------------------------------------------------------------------------------------
# Clip table. One line per clip: (short name, Mixamo fbx file, flags). Flag 'strip' = remove root-motion travel
# (zero Hips horizontal travel, keep the vertical bob). Add a clip = add a line. Missing files are skipped.
CLIPS = [
    ('idle', 'Rifle Idle.fbx', ''),
    ('aim', 'Rifle Aiming Idle.fbx', ''),
    ('walk', 'Rifle Walk.fbx', 'strip'),
    ('run', 'Rifle Run.fbx', 'strip'),
    ('sprint', 'Sprint Forward Right.fbx', 'strip'),
    ('crouch_run', 'Crouched Run.fbx', 'strip'),
    ('fire', 'Firing Rifle.fbx', ''),
    ('fire_move', 'Firing Rifle (1).fbx', 'strip'),
    ('run_fire', 'Shoot Rifle.fbx', 'strip'),
    ('fire_kneel', 'Crouch Rapid Fire.fbx', ''),
    ('fire_prone', 'Prone Firing Rifle.fbx', ''),
    ('crouch_idle', 'Crouch Idle.fbx', ''),
    ('prone_idle', 'Prone Idle.fbx', ''),
    ('fire_launcher', 'Gunplay.fbx', ''),
    ('crawl', 'Crawl Forward.fbx', 'strip'),
    ('stand_to_crouch', 'Stand To Crouch.fbx', ''),
    ('stand_to_kneel', 'Rifle Stand To Kneel.fbx', ''),
    ('kneel_to_stand', 'Rifle Kneel To Stand.fbx', ''),
    ('kneel_to_prone', 'Rifle Kneel To Prone.fbx', ''),
    ('prone_to_kneel', 'Rifle Prone To Kneel.fbx', ''),
    ('prone_to_crouch', 'Prone To Crouch Transition.fbx', ''),
    ('turn', 'Rifle Turn.fbx', ''),
    ('reload', 'Reload.fbx', 'strip'),
    ('throw', 'Throw Grenade.fbx', ''),
    ('die', 'Dying.fbx', ''),
    # 'Dying (1).fbx' is the same motion as 'Dying.fbx' (checked): add ('die2', 'Dying (1).fbx', '') if a variant arrives
]
HOLD_CLIP = 'aim'          # the rifle is fitted to the hands in this clip
LONG_CLIP = 60             # clips longer than this many source frames are sampled at 20 fps (others keep 30)
QUAT_EPS = 0.003           # key reduction tolerance (quaternion components)
LOC_EPS = 0.008            # key reduction tolerance (metres)

FACTIONS = {
    'ru': dict(src='russian_soldier (1).glb', out='inf_ru.glb', title='Russian soldier',
               author='doctortex',
               source='https://sketchfab.com/3d-models/russian-soldier-e9aa211b67264dc086af1d2f4d4e3d84'),
    'pl': dict(src='polish_soldier_low_poly.glb', out='inf_pl.glb', title='Polish soldier (low poly)',
               author='buh',
               source='https://sketchfab.com/3d-models/polish-soldier-low-poly-edbb9f756d0f4414a6426137685cdfb2'),
}
FACTIONS['us'] = dict(src='us_army_soldier.glb', out='inf_us.glb', title='US Army soldier',
                      author='AxiOm (Sketchfab: axi0m)',
                      source='https://sketchfab.com/3d-models/us-army-soldier-ebd2953f0c07432f8267c86e148f9f20')

HEIGHT = 1.8
RIFLE_SCALE = 1.8 / 1.95   # Beryl is modelled for the 1.95 m Polish figure
# Rifle per faction. rot = Z rotation (deg) that turns the model's muzzle to +X (up must be +Z); scale = size factor;
# grip = (fraction of the length from the butt, fraction of the height from the bottom) of the pistol grip.
RIFLES = {
    'beryl': dict(file=POL_FILE, pick=lambda n: n == 'WZ96 Beryl_0', rot=0, scale=RIFLE_SCALE, clean=True,
                  tris=1050, voxel_size=0.0045, symmetry_axis='Y',
                  grip=(0.36, 0.50), credit='WZ96 Beryl by buh (part of the Polish soldier model), CC BY 4.0',
                  url='https://sketchfab.com/3d-models/polish-soldier-low-poly-edbb9f756d0f4414a6426137685cdfb2'),
    'grot': dict(file=os.path.join(DL, 'msbs_grot_a2.glb'), pick=lambda n: True, rot=90, scale=1.0, clean=True,
                 remove_interior=False, tris=1050, voxel_size=0.004,
                 grip=(0.28, 0.33), credit='MSBS Grot A2 by Armored Wave, CC BY 4.0',
                 url='https://sketchfab.com/3d-models/msbs-grot-a2-23d206387e36465fb06cec2e11034d6d'),
    'm4': dict(file=os.path.join(DL, 'classic_m4.glb'),
               pick=lambda n: all(k not in n for k in ('Sling', 'BoltCarrier', 'ChargingHandle')),
               rot=90, scale=1.2, clean=True, tris=1050, dissolve_deg=10, protect_ends=False, symmetry_axis='Y',
               grip=(0.35, 0.25), credit='Classic M4 by Mateusz Wolinski (jeandiz), CC BY 4.0',
               url='https://sketchfab.com/3d-models/classic-m4-a747ebdbb3d941ecb09b459c62865a75'),
}
FACTION_RIFLE = {'ru': 'beryl', 'pl': 'grot', 'us': 'm4'}
RIFLE_TRIS = 900
M4_TRIS = 1050
# Anti-tank launcher per faction. rot = XYZ Euler rotation (deg) turning muzzle to +X and up to +Z;
# grip = (x_frac, [y_frac,] z_frac) of the right-hand grip inside the rotated bounding box.
LAUNCHERS = {
    'rpg7': dict(file=os.path.join(DL, 'rpg-7.glb'), pick=lambda n: True, rot=(0, 0, 90), scale=0.14, clean=True,
                 tris=850, dissolve_deg=8, protect_ends=False,
                 grip=(0.54, 0.50, 0.25), credit='RPG-7 by ArtEast., CC BY 4.0',
                 url='https://sketchfab.com/3d-models/rpg-7-23d13d69b7ab4ea1a438c57ca3a234b4'),
    'carl_gustaf': dict(file=os.path.join(DL, 'carl_gustaf_8.4_cm_recoilless_rifle.glb'),
                        pick=lambda n: n not in ('Object_47', 'Object_49', 'Object_52', 'Object_58'),
                        rot=(0, -90, -90), scale=0.064, clean=True, tris=850, voxel_size=0.005,
                        grip=(0.65, 0.35, 0.25),
                        credit='Carl Gustaf 8.4 cm recoilless rifle by ardickasaretas, Sketchfab Standard',
                        url='https://sketchfab.com/3d-models/carl-gustaf-84-cm-recoilless-rifle-86cc431fcfba44899edb47463abbdf93'),
    'javelin': dict(file=os.path.join(DL, 'fgm-148_javelin_low-poly.glb'),
                    pick=lambda n: n not in ('Object_7', 'Object_8', 'Object_9', 'Object_15'),
                    rot=(19.58, 0, -90), scale=0.78, clean=True, tris=850, voxel_size=0.005,
                    grip=(0.27, 0.66, 0.38),
                    credit='FGM-148 Javelin (Low-Poly) by GoldbergR, CC BY 4.0',
                    url='https://sketchfab.com/3d-models/fgm-148-javelin-low-poly-140a6ed5943b4b668401a46750fb0686'),
}
FACTION_LAUNCHER = {'ru': 'rpg7', 'pl': 'carl_gustaf', 'us': 'javelin'}
LAUNCHER_TRIS = 750
ATLAS = 512

PFX = 'mixamorig:'
CANON = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head']
for _s in ('Left', 'Right'):
    CANON += [_s + n for n in ('Shoulder', 'Arm', 'ForeArm', 'Hand')]
for _s in ('Left', 'Right'):
    CANON += [_s + n for n in ('UpLeg', 'Leg', 'Foot', 'ToeBase')]
PARENT = {'Spine': 'Hips', 'Spine1': 'Spine', 'Spine2': 'Spine1', 'Neck': 'Spine2', 'Head': 'Neck'}
for _s in ('Left', 'Right'):
    PARENT.update({_s + 'Shoulder': 'Spine2', _s + 'Arm': _s + 'Shoulder', _s + 'ForeArm': _s + 'Arm',
                   _s + 'Hand': _s + 'ForeArm', _s + 'UpLeg': 'Hips', _s + 'Leg': _s + 'UpLeg',
                   _s + 'Foot': _s + 'Leg', _s + 'ToeBase': _s + 'Foot'})

# tri budget per source part (after decimation); everything else is dropped
BUDGET = {
    'ru': {'Object_9': 130, 'Object_11': 220, 'Object_13': 300, 'Object_14': 440, 'Object_15': 360,
           'Object_16': 100, 'Object_17': 620},
    'us': {'Object_3': 260, 'Object_4': 110, 'Object_5': 18, 'Object_6': 40, 'Object_7': 150, 'Object_8': 700,
           'Object_9': 27, 'Object_10': 600, 'Object_11': 650},
    'pl': {'n e h 2.001_0': 90, 'pol helmet_0': 330, 'pol gas mask_0': 110, 'pol pants_0': 330,
           'pol bproof_0': 580, 'pol head_0': 90, 'pol jaket_0': 420, 'pol hand_0': 200, 'boot war1_0': 280},
}


def log(*a):
    print('[soldier]', *a, flush=True)


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


# ---------------------------------------------------------------------------------------------------------------
# stage 1: mesh
def select_only(*objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


def bake_world(o):
    """Drop the parent and apply the world transform so vertices are in world metres."""
    mw = o.matrix_world.copy()
    o.parent = None
    o.matrix_world = mw
    for m in list(o.modifiers):
        o.modifiers.remove(m)
    select_only(o)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def joints_ru(arm):
    def bone(n):
        for b in arm.data.bones:
            if re.sub(r'_\d+$', '', b.name) == PFX + n:
                return b
        raise KeyError(n)
    W = arm.matrix_world
    wh = lambda n: W @ bone(n).head_local
    wt = lambda n: W @ bone(n).tail_local
    spec = {}
    for c in CANON:
        spec[c] = [wh(c), wt(c)]
    # leaf bones (HeadTop_End, Toe_End) come out at the origin in this file: extrapolate the end points instead
    spec['Head'][1] = spec['Head'][0] + (spec['Head'][0] - spec['Neck'][0]) * 3.0
    for s in ('Left', 'Right'):
        spec[s + 'Foot'][1] = wh(s + 'ToeBase')
        spec[s + 'ToeBase'][1] = spec[s + 'ToeBase'][0] + (spec[s + 'ToeBase'][0] - spec[s + 'Foot'][0]) * 0.5
    return spec


def joints_pl(arm):
    W = arm.matrix_world
    def b(n):
        return arm.data.bones[n + '_base_soldier1']
    H = lambda n: W @ b(n).head_local
    T = lambda n: W @ b(n).tail_local
    spec = {}
    spec['Hips'] = [T('Bone.001'), H('Bone.002')]
    spec['Spine'] = [H('Bone.002'), T('Bone.002')]
    mid = H('Bone.003').lerp(T('Bone.003'), 0.5)
    spec['Spine1'] = [H('Bone.003'), mid]
    spec['Spine2'] = [mid, T('Bone.003')]
    spec['Neck'] = [H('Bone.004'), T('Bone.004')]
    spec['Head'] = [H('Bone.005'), T('Bone.005')]
    # custom rig bone numbers: (shoulder, arm, forearm, hand, first finger of the hand)
    for s, (bs, ba, bf, bh, bfi) in (('Left', (6, 13, 14, 15, 20)), ('Right', (35, 36, 37, 38, 43))):
        n = lambda i: 'Bone.%03d' % i
        spec[s + 'Shoulder'] = [H(n(bs)), T(n(bs))]
        spec[s + 'Arm'] = [H(n(ba)), T(n(ba))]
        spec[s + 'ForeArm'] = [H(n(bf)), T(n(bf))]
        spec[s + 'Hand'] = [H(n(bh)), T(n(bfi))]
        lo = 0 if s == 'Left' else 3
        spec[s + 'UpLeg'] = [H('Bone.%03d' % (7 + lo)), T('Bone.%03d' % (7 + lo))]
        spec[s + 'Leg'] = [H('Bone.%03d' % (8 + lo)), T('Bone.%03d' % (8 + lo))]
        fh, ft = H('Bone.%03d' % (9 + lo)), T('Bone.%03d' % (9 + lo))
        ball = fh.lerp(ft, 0.5)
        spec[s + 'Foot'] = [fh, ball]
        spec[s + 'ToeBase'] = [ball, ft]
    return spec


def make_weight_map(faction, spec):
    """Return f(source_group, co) -> [(canonical_name, factor)]."""
    if faction == 'ru':
        def f(g, co):
            if g.startswith('RIGID:'):
                return [(g[6:], 1.0)]
            n = re.sub(r'_\d+$', '', g)
            if n == '_rootJoint':
                return [('Hips', 1.0)]
            n = n.replace(PFX, '')
            if re.match(r'(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)', n):
                return [(n[:n.index('Hand') + 4], 1.0)]
            if n == 'HeadTop_End':
                return [('Head', 1.0)]
            m = re.match(r'(Left|Right)Toe_End', n)
            if m:
                return [(m.group(1) + 'ToeBase', 1.0)]
            return [(n, 1.0)] if n in CANON else []
        return f

    if faction == 'us':
        def f(g, co):
            if g.startswith('RIGID:'):
                return [(g[6:], 1.0)]
            return [(g[len(PFX):], 1.0)] if g.startswith(PFX) and g[len(PFX):] in CANON else []
        return f

    names = {'Bone': 'Hips', 'Bone.001': 'Hips', 'base soldier1_rootJoint': 'Hips', 'Bone.002': 'Spine',
             'Bone.004': 'Neck', 'Bone.005': 'Head'}
    for s, arm_ids, lo in (('Left', (6, 13, 14, 15), 0), ('Right', (35, 36, 37, 38), 3)):
        names.update({'Bone.%03d' % arm_ids[0]: s + 'Shoulder', 'Bone.%03d' % arm_ids[1]: s + 'Arm',
                      'Bone.%03d' % arm_ids[2]: s + 'ForeArm', 'Bone.%03d' % arm_ids[3]: s + 'Hand',
                      'Bone.%03d' % (7 + lo): s + 'UpLeg', 'Bone.%03d' % (8 + lo): s + 'Leg'})
    left_f = list(range(16, 35))
    right_f = list(range(39, 58))
    for i in left_f:
        names['Bone.%03d' % i] = 'LeftHand'
    for i in right_f:
        names['Bone.%03d' % i] = 'RightHand'
    spl = spec['Spine1'][0].z, spec['Spine2'][0].z

    def f(g, co):
        if g.startswith('RIGID:'):
            return [(g[6:], 1.0)]
        n = g.replace('_base_soldier1', '')
        if n == 'Bone.003':
            t = min(1.0, max(0.0, (co.z - spl[1] + 0.04) / 0.08))
            return [('Spine1', 1 - t), ('Spine2', t)]
        for s, k in (('Left', 9), ('Right', 12)):
            if n == 'Bone.%03d' % k:
                a, b = spec[s + 'Foot'][0], spec[s + 'ToeBase'][1]
                ax = b - a
                t = (co - a).dot(ax) / ax.length_squared
                t = min(1.0, max(0.0, (t - 0.44) / 0.12))
                return [(s + 'Foot', 1 - t), (s + 'ToeBase', t)]
        return [(names[n], 1.0)] if n in names else []
    return f


# Mixamo-proportioned T-pose joints (head, tail) for a 1.8 m figure facing -Y, taken from the Russian soldier's rig.
MIXAMO_T_SPEC = {'Hips': [[0.0, 0.0, 0.9549], [0.0, 0.0, 1.065]], 'Spine': [[0.0, 0.0131, 1.0642], [0.0, 0.0283, 1.1916]], 'Spine1': [[0.0, 0.0283, 1.1916], [0.0, 0.0457, 1.3373]], 'Spine2': [[0.0, 0.0457, 1.3373], [0.0, 0.0646, 1.4954]], 'Neck': [[0.0, 0.0653, 1.5012], [0.0, 0.0653, 1.5566]], 'Head': [[0.0, 0.0414, 1.5512], [0.0, -0.0301, 1.7012]], 'LeftShoulder': [[0.0672, 0.0656, 1.4803], [0.2004, 0.0661, 1.4386]], 'LeftArm': [[0.2004, 0.0661, 1.4386], [0.4674, 0.0877, 1.4105]], 'LeftForeArm': [[0.4674, 0.0877, 1.4105], [0.7375, 0.0683, 1.4098]], 'LeftHand': [[0.7375, 0.0683, 1.4098], [0.794, 0.0686, 1.405]], 'RightShoulder': [[-0.0672, 0.065, 1.4803], [-0.2004, 0.0644, 1.4386]], 'RightArm': [[-0.2004, 0.0644, 1.4386], [-0.4674, 0.0877, 1.4105]], 'RightForeArm': [[-0.4674, 0.0877, 1.4105], [-0.7375, 0.0691, 1.4098]], 'RightHand': [[-0.7375, 0.0691, 1.4098], [-0.7857, 0.0734, 1.4056]], 'LeftUpLeg': [[0.0977, 0.0018, 0.8941], [0.0932, 0.0334, 0.4863]], 'LeftLeg': [[0.0932, 0.0334, 0.4863], [0.0832, 0.0551, 0.1211]], 'LeftFoot': [[0.0832, 0.0551, 0.1211], [0.089, -0.0905, 0.0229]], 'LeftToeBase': [[0.089, -0.0905, 0.0229], [0.0918, -0.1634, -0.0262]], 'RightUpLeg': [[-0.0977, -0.0049, 0.8941], [-0.0932, 0.0308, 0.4863]], 'RightLeg': [[-0.0932, 0.0308, 0.4863], [-0.0832, 0.0549, 0.1211]], 'RightFoot': [[-0.0832, 0.0549, 0.1211], [-0.089, -0.0889, 0.0229]], 'RightToeBase': [[-0.089, -0.0889, 0.0229], [-0.0918, -0.1608, -0.0262]]}


def prep_us(parts):
    """US soldier file: 4.9 units tall, faces +X, A-pose. Rotate to face -Y, scale to 1.8 m, centre on the torso and
    build a Mixamo skeleton: standard T-pose proportions for spine and legs, arms fitted from shoulder to hand tip."""
    zs = [v.co.z for o in parts for v in o.data.vertices]
    s = HEIGHT / (max(zs) - min(zs))
    M = Matrix.Scale(s, 4) @ Matrix.Rotation(-math.pi / 2, 4, 'Z')
    for o in parts:
        o.data.transform(M)
    zmin = min(v.co.z for o in parts for v in o.data.vertices)
    uni = bpy.data.objects['Object_10']
    ts = [v.co for v in uni.data.vertices if 0.9 < v.co.z - zmin < 1.3]
    cx = sum(v.x for v in ts) / len(ts)
    vest = [v.co for v in bpy.data.objects['Object_11'].data.vertices]
    cy = (min(v.y for v in vest) + max(v.y for v in vest)) / 2
    off = Vector((cx, cy - 0.03, zmin))
    for o in parts:
        o.data.transform(Matrix.Translation(-off))
    allv = [v.co.copy() for o in parts for v in o.data.vertices if 0.4 < v.co.z < 1.4]
    tipL = max(allv, key=lambda c: c.x)
    tipR = min(allv, key=lambda c: c.x)
    spec = {k: [Vector(v[0]), Vector(v[1])] for k, v in MIXAMO_T_SPEC.items()}
    for side, tip in (('Left', tipL), ('Right', tipR)):
        S = spec[side + 'Arm'][0]
        U = tip - S
        e, w = S + U * 0.47, S + U * 0.83
        spec[side + 'Arm'][1] = e.copy()
        spec[side + 'ForeArm'] = [e.copy(), w.copy()]
        spec[side + 'Hand'] = [w.copy(), tip.copy()]
    log('us scale', s, 'tips', tuple(tipL), tuple(tipR))
    return spec


BONE_RADIUS = {'Hips': 0.15, 'Spine': 0.15, 'Spine1': 0.17, 'Spine2': 0.17, 'Neck': 0.05, 'Head': 0.11,
               'Shoulder': 0.06, 'Arm': 0.055, 'ForeArm': 0.045, 'Hand': 0.05, 'UpLeg': 0.08, 'Leg': 0.06,
               'Foot': 0.05, 'ToeBase': 0.04}


def capsule_weights(ob, spec):
    """Fallback skinning when Blender's heat weighting cannot solve the (many shelled) mesh: weight every vertex to
    the nearest bones by distance to the bone capsule, inverse distance to the 3rd power, 4 influences."""
    for g in list(ob.vertex_groups):
        ob.vertex_groups.remove(g)
    groups = {c: ob.vertex_groups.new(name=PFX + c) for c in CANON}
    segs = {}
    for c in CANON:
        h, t = Vector(spec[c][0]), Vector(spec[c][1])
        r = BONE_RADIUS[c.replace('Left', '').replace('Right', '')]
        segs[c] = (h, t - h, max((t - h).length_squared, 1e-8), r)
    for v in ob.data.vertices:
        ds = []
        for c, (h, d, l2, r) in segs.items():
            u = min(1.0, max(0.0, (v.co - h).dot(d) / l2))
            ds.append((max(0.0, (v.co - (h + d * u)).length - r), c))
        ds.sort()
        top = [(1.0 / (dd + 0.012) ** 3, c) for dd, c in ds[:4]]
        tot = sum(w for w, _ in top)
        for w, c in top:
            groups[c].add([v.index], w / tot, 'REPLACE')


def to_emission(mat):
    nt = mat.node_tree
    outs = [n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL']
    pbs = [n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED']
    if not outs or not pbs:
        return
    bc = pbs[0].inputs['Base Color']
    em = nt.nodes.new('ShaderNodeEmission')
    if bc.links:
        nt.links.new(bc.links[0].from_socket, em.inputs['Color'])
    else:
        em.inputs['Color'].default_value = bc.default_value
    for o in outs:
        nt.links.new(em.outputs[0], o.inputs['Surface'])


def make_gunmetal_emission():
    """Clean dark gunmetal grey with mild edge/surface wear for high-frequency rifle meshes."""
    mat = bpy.data.materials.new('rifle_gunmetal_emit')
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission')
    nt.links.new(em.outputs['Emission'], out.inputs['Surface'])

    geom = nt.nodes.new('ShaderNodeNewGeometry')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.50
    ramp.color_ramp.elements[0].color = (0.018, 0.019, 0.021, 1.0)
    ramp.color_ramp.elements[1].position = 0.59
    ramp.color_ramp.elements[1].color = (0.052, 0.054, 0.058, 1.0)
    nt.links.new(geom.outputs['Pointiness'], ramp.inputs['Fac'])

    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 18.0
    noise.inputs['Detail'].default_value = 2.0
    nt.links.new(geom.outputs['Position'], noise.inputs['Vector'])
    nr = nt.nodes.new('ShaderNodeValToRGB')
    nr.color_ramp.elements[0].position = 0.30
    nr.color_ramp.elements[0].color = (0.85, 0.85, 0.85, 1.0)
    nr.color_ramp.elements[1].position = 0.70
    nr.color_ramp.elements[1].color = (1.15, 1.15, 1.15, 1.0)
    nt.links.new(noise.outputs['Fac'], nr.inputs['Fac'])

    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 1.0
    nt.links.new(ramp.outputs['Color'], mix.inputs[6])
    nt.links.new(nr.outputs['Color'], mix.inputs[7])
    nt.links.new(mix.outputs[2], em.inputs['Color'])
    return mat


def decimate(o, target):
    n = tris(o)
    if n <= target:
        return
    m = o.modifiers.new('dec', 'DECIMATE')
    m.decimate_type = 'COLLAPSE'
    m.ratio = target / n
    m.use_collapse_triangulate = True
    select_only(o)
    bpy.ops.object.modifier_apply(modifier=m.name)


def _drop_small_components(bm, obj_name, min_dim=0.015, thin_max=0.025):
    """Delete tiny/thin disconnected components (and top flip-up scope caps on Scope meshes)."""
    bm.verts.ensure_lookup_table()
    seen = set()
    drop_verts = []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack = [v]
        comp = []
        seen.add(v.index)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                ov = e.other_vert(cur)
                if ov.index not in seen:
                    seen.add(ov.index)
                    stack.append(ov)
        cpts = [u.co for u in comp]
        dims = sorted(max(p[i] for p in cpts) - min(p[i] for p in cpts) for i in range(3))
        if dims[2] < min_dim or (dims[0] < 0.003 and dims[2] < thin_max):
            drop_verts.extend(comp)
        elif 'Scope' in obj_name and min(p.z for p in cpts) > 0.080:
            drop_verts.extend(comp)
    if drop_verts:
        bmesh.ops.delete(bm, geom=drop_verts, context='VERTS')


def clean_weapon_part(o, min_dim=0.015, remove_interior=True):
    """Merge split seam verts, drop tiny/internal parts (<1.5 cm, thin lenses, top lens caps), recalc normals, drop interior faces."""
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=2e-4)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=1e-5)
    _drop_small_components(bm, o.name, min_dim=min_dim)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(o.data)
    bm.free()
    if remove_interior:
        select_only(o)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='DESELECT')
        bpy.ops.mesh.select_interior_faces()
        bpy.ops.mesh.delete(type='FACE')
        bpy.ops.object.mode_set(mode='OBJECT')


def decimate_rifle(o, target, dissolve_deg=8, protect_ends=True, symmetry_axis=None, voxel_size=None):
    """Simplify a weapon mesh to target tris via voxel remesh (when watertight closure is needed) or planar dissolve + collapse."""
    import bmesh
    select_only(o)
    if voxel_size:
        m = o.modifiers.new('vox', 'REMESH')
        m.mode = 'VOXEL'
        m.voxel_size = voxel_size
        bpy.ops.object.modifier_apply(modifier=m.name)
    elif dissolve_deg > 0:
        m = o.modifiers.new('diss', 'DECIMATE')
        m.decimate_type = 'DISSOLVE'
        m.angle_limit = math.radians(dissolve_deg)
        bpy.ops.object.modifier_apply(modifier=m.name)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(o.data)
    bm.free()
    me = o.data
    if protect_ends and not voxel_size:
        xs = [v.co.x for v in me.vertices]
        x0, x1 = min(xs), max(xs)
        g = o.vertex_groups.new(name='keep')
        for v in me.vertices:
            t = (v.co.x - x0) / (x1 - x0)
            g.add([v.index], 0.02 if (t > 0.62 or t < 0.14) else 1.0, 'REPLACE')
    m = o.modifiers.new('dec', 'DECIMATE')
    m.decimate_type = 'COLLAPSE'
    m.ratio = min(1.0, target / len(me.polygons))
    if protect_ends and not voxel_size:
        m.vertex_group = 'keep'
    if symmetry_axis:
        m.use_symmetry = True
        m.symmetry_axis = symmetry_axis
    m.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=m.name)
    if 'keep' in o.vertex_groups:
        o.vertex_groups.remove(o.vertex_groups['keep'])
    if symmetry_axis or voxel_size:
        bm = bmesh.new()
        bm.from_mesh(o.data)
        if voxel_size:
            _drop_small_components(bm, o.name, min_dim=0.020, thin_max=0.030)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.to_mesh(o.data)
        bm.free()
    o.data.validate()


def decimate_weapon(o, cfg, default_tris):
    """Decimate a rifle or launcher using per-weapon config thresholds."""
    decimate_rifle(
        o,
        cfg.get('tris', default_tris),
        dissolve_deg=cfg.get('dissolve_deg', 8),
        protect_ends=cfg.get('protect_ends', True),
        symmetry_axis=cfg.get('symmetry_axis'),
        voxel_size=cfg.get('voxel_size'),
    )


def decimate_launcher(o, target):
    """High-poly multi-part launchers (e.g. Carl Gustaf at 47k tris) collapse cleaner directly; simpler ones keep ends."""
    if tris(o) >= 15000:
        decimate(o, target)
    else:
        decimate_rifle(o, target)


def load_weapon(cfg, name, park_pos, prescale=False):
    """Import a weapon GLB, filter parts, join, orient muzzle to +X / up to +Z, and park away from the body."""
    from mathutils import Euler
    objs = import_glb(cfg['file'])
    wparts = [o for o in objs if o.type == 'MESH' and not o.name.startswith('Icosphere') and cfg['pick'](o.name)]
    for o in wparts:
        bake_world(o)
        if prescale and cfg['scale'] != 1.0:
            o.data.transform(Matrix.Scale(cfg['scale'], 4))
        if cfg.get('clean'):
            clean_weapon_part(o, remove_interior=cfg.get('remove_interior', True))
    if len(wparts) > 1:
        select_only(*wparts)
        bpy.ops.object.join()
    w = bpy.context.view_layer.objects.active if len(wparts) > 1 else wparts[0]
    w.name = name
    w.vertex_groups.clear()
    rot = cfg['rot']
    if isinstance(rot, (tuple, list)):
        w.data.transform(Euler([math.radians(a) for a in rot], 'XYZ').to_matrix().to_4x4())
    elif rot:
        w.data.transform(Matrix.Rotation(math.radians(rot), 4, 'Z'))
    pts = [v.co for v in w.data.vertices]
    ctr = Vector(((min(p.x for p in pts) + max(p.x for p in pts)) / 2,
                  (min(p.y for p in pts) + max(p.y for p in pts)) / 2,
                  (min(p.z for p in pts) + max(p.z for p in pts)) / 2))
    w.data.transform(Matrix.Translation(Vector(park_pos) - ctr))
    return w


def stage_mesh(faction, cache):
    cfg = FACTIONS[faction]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    objs = import_glb(os.path.join(DL, cfg['src']))
    spec = None
    if faction != 'us':
        arm = bpy.data.objects[{'ru': 'Object_4', 'pl': 'base soldier1'}[faction]]
        spec = (joints_ru if faction == 'ru' else joints_pl)(arm)
        spec = {k: [v[0].copy(), v[1].copy()] for k, v in spec.items()}

    budget = BUDGET[faction]
    parts = [o for o in objs if o.type == 'MESH' and o.name in budget]
    # rifle and launcher: parked away from the body and each other for atlas baking
    rcfg = RIFLES[FACTION_RIFLE[faction]]
    rifle = load_weapon(rcfg, 'rifle', (6, 0, 1))
    sc['rifle_scale'] = rcfg['scale']
    sc['rifle_grip'] = repr(rcfg['grip'])
    sc['rifle_name'] = FACTION_RIFLE[faction]

    lcfg = LAUNCHERS[FACTION_LAUNCHER[faction]]
    launcher = load_weapon(lcfg, 'launcher', (10, 0, 1), prescale=True)
    sc['launcher_scale'] = 1.0
    sc['launcher_grip'] = repr(lcfg['grip'])
    sc['launcher_name'] = FACTION_LAUNCHER[faction]

    keep = set(parts) | {rifle, launcher}
    for o in parts:
        bake_world(o)
    if faction == 'us':
        spec = prep_us(parts)
    # Russian: the base body only matters for the face; cut everything below the chin
    if faction == 'ru':
        ob = bpy.data.objects['Object_9']
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(v.co.z < 1.48 for v in f.verts)], context='FACES')
        bm.to_mesh(ob.data)
        bm.free()
    for o in list(bpy.data.objects):
        if o not in keep and o.type != 'ARMATURE':
            bpy.data.objects.remove(o)
    for o in list(bpy.data.objects):
        if o.type == 'ARMATURE':
            bpy.data.objects.remove(o)
    # rigid body parts (no skin) -> Head
    for o in (parts if faction != 'us' else []):
        if not o.vertex_groups:
            g = o.vertex_groups.new(name='RIGID:Head')
            g.add(list(range(len(o.data.vertices))), 1.0, 'REPLACE')

    # bake source = copies of the high parts, converted to emission
    hi = []
    for o in parts + [rifle, launcher]:
        d = o.copy()
        d.data = o.data.copy()
        d.name = o.name + '_hi'
        sc.collection.objects.link(d)
        hi.append(d)
    for d in hi:
        if d.name == 'rifle_hi' and FACTION_RIFLE[faction] == 'm4':
            gm = make_gunmetal_emission()
            d.data.materials.clear()
            d.data.materials.append(gm)
            continue
        for m in d.data.materials:
            if m and m.use_nodes:
                to_emission(m)
    # decimate the low parts
    for o in parts:
        decimate(o, budget[o.name])
    decimate_weapon(rifle, rcfg, RIFLE_TRIS)
    decimate_weapon(launcher, lcfg, LAUNCHER_TRIS)
    # Tag weapon vertices after decimation/voxel remesh so the groups survive remeshing.
    for o, bn, tag in ((rifle, 'Rifle', 'RIFLE_TAG'), (launcher, 'Launcher', 'LAUNCHER_TAG')):
        o.vertex_groups.clear()
        o.vertex_groups.new(name='RIGID:' + bn).add(list(range(len(o.data.vertices))), 1.0, 'REPLACE')
        o.vertex_groups.new(name=tag).add(list(range(len(o.data.vertices))), 1.0, 'REPLACE')
    for o in parts + [rifle, launcher]:
        o.name = ('lo_' + o.name)
    log('parts', {o.name: tris(o) for o in parts + [rifle, launcher]})

    # join
    if faction == 'us':
        # no rig in the file: join the body, bind it to the fitted Mixamo skeleton with automatic weights, add weapons
        select_only(*parts)
        bpy.ops.object.join()
        body = bpy.context.view_layer.objects.active
        tmp = build_armature(spec)
        select_only(body, tmp)
        bpy.context.view_layer.objects.active = tmp
        bpy.ops.object.parent_set(type='ARMATURE_AUTO')
        for m in list(body.modifiers):
            body.modifiers.remove(m)
        body.parent = None
        bpy.data.objects.remove(tmp)
        weighted = sum(1 for v in body.data.vertices if any(g.weight > 0 for g in v.groups))
        log('automatic weights cover', weighted, 'of', len(body.data.vertices), 'vertices')
        if weighted < 0.9 * len(body.data.vertices):
            log('heat weighting failed on this mesh -> capsule distance weights')
            capsule_weights(body, spec)
        low = [body, rifle, launcher]
    else:
        low = parts + [rifle, launcher]
    select_only(*low)
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = 'soldier'
    me = ob.data
    for attr in list(me.color_attributes):
        me.color_attributes.remove(attr)
    # weights -> canonical
    wm = make_weight_map(faction, spec)
    gnames = {g.index: g.name for g in ob.vertex_groups}
    data = []
    rifle_idx = []
    launcher_idx = []
    for v in me.vertices:
        d = {}
        for g in v.groups:
            gn = gnames[g.group]
            if gn == 'RIFLE_TAG':
                rifle_idx.append(v.index)
            elif gn == 'LAUNCHER_TAG':
                launcher_idx.append(v.index)
            elif g.weight > 0:
                for cn, fct in wm(gn, v.co):
                    if fct > 0:
                        d[cn] = d.get(cn, 0) + g.weight * fct
        data.append(d)
    ob.vertex_groups.clear()
    groups = {c: ob.vertex_groups.new(name=PFX + c) for c in CANON}
    groups['Rifle'] = ob.vertex_groups.new(name='Rifle')
    groups['Launcher'] = ob.vertex_groups.new(name='Launcher')
    # vertices that lost every weight in the decimation: copy from the nearest weighted vertex
    from mathutils.kdtree import KDTree
    good = [i for i, d in enumerate(data) if sum(d.values()) > 1e-6]
    kd = KDTree(len(good))
    for j, i in enumerate(good):
        kd.insert(me.vertices[i].co, j)
    kd.balance()
    bad = 0
    for i, d in enumerate(data):
        if sum(d.values()) <= 1e-6:
            bad += 1
            data[i] = dict(data[good[kd.find(me.vertices[i].co)[1]]])
    for v, d in zip(me.vertices, data):
        items = sorted(d.items(), key=lambda x: -x[1])[:4]
        s = sum(w for _, w in items)
        for n, w in items:
            groups[n].add([v.index], w / s, 'REPLACE')
    log('verts without weights:', bad)
    for p in me.polygons:
        p.use_smooth = True

    # one material + atlas
    for i in range(len(me.materials)):
        me.materials.pop()
    mat = bpy.data.materials.new('soldier')
    mat.use_nodes = True
    nt = mat.node_tree
    img = bpy.data.images.new('soldier_atlas', ATLAS, ATLAS)
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = img
    nt.nodes.active = tex
    me.materials.append(mat)
    # UV
    for uv in list(me.uv_layers):
        me.uv_layers.remove(uv)
    me.uv_layers.new(name='UVMap')
    select_only(ob)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(80), island_margin=0.004, area_weight=0.6)
    bpy.ops.uv.pack_islands(margin=0.004, rotate=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    if FACTION_RIFLE[faction] == 'm4':
        # Isolate M4 rifle UVs into a clean right-hand strip [0.91, 0.99] so body/Javelin islands cannot bleed in
        r_set = set(rifle_idx)
        uv_data = me.uv_layers.active.data
        for poly in me.polygons:
            in_rifle = all(vi in r_set for vi in poly.vertices)
            for li in poly.loop_indices:
                u, v = uv_data[li].uv
                if in_rifle:
                    uv_data[li].uv = (0.91 + 0.08 * u, 0.02 + 0.96 * v)
                else:
                    uv_data[li].uv = (0.88 * u, v)
    # bake
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 16
    bk = sc.render.bake
    bk.use_selected_to_active = True
    bk.cage_extrusion = 0.02
    bk.max_ray_distance = 0.05
    bk.margin = 8
    bk.margin_type = 'EXTEND'
    bk.use_clear = True
    select_only(*hi, ob)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.bake(type='EMIT')
    if FACTION_RIFLE[faction] == 'm4':
        # Fill any missed rays in the isolated rifle UV strip [0.90, 1.0] with clean dark gunmetal
        import numpy as np
        px = np.array(img.pixels[:], dtype=np.float32).reshape(ATLAS, ATLAS, 4)
        x0 = int(0.90 * ATLAS)
        strip = px[:, x0:, :3]
        lit = strip.max(axis=2) > 0.05
        if lit.any():
            fill = np.median(strip[lit], axis=0)
            strip[~lit] = fill
            px[:, x0:, :3] = strip
            img.pixels.foreach_set(px.ravel())
    for d in hi:
        bpy.data.objects.remove(d)
    # use the atlas as the base colour
    pb = [n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'][0]
    nt.links.new(tex.outputs['Color'], pb.inputs['Base Color'])
    pb.inputs['Roughness'].default_value = 0.9
    pb.inputs['Metallic'].default_value = 0.0
    img.pack()

    # normalise: feet on z=0, height 1.8 (body only), hips at x=0,y=0 (weapons keep their own scale in stage rig)
    ob.vertex_groups.new(name='RIFLE').add(rifle_idx, 1.0, 'REPLACE')
    ob.vertex_groups.new(name='LAUNCHER').add(launcher_idx, 1.0, 'REPLACE')
    wset = set(rifle_idx) | set(launcher_idx)
    zs = [v.co.z for v in me.vertices if v.index not in wset]
    zmin, zmax = min(zs), max(zs)
    s = HEIGHT / (zmax - zmin)
    hips = spec['Hips'][0]
    off = Vector((hips.x, hips.y, zmin))
    for v in me.vertices:
        v.co = (v.co - off) * s
    for k in spec:
        spec[k] = [(spec[k][0] - off) * s, (spec[k][1] - off) * s]
    log('body scale', s, 'tris', tris(ob))
    sc['joints'] = repr({k: [list(v[0]), list(v[1])] for k, v in spec.items()})
    sc['body_scale'] = s
    sc['faction'] = faction
    os.makedirs(os.path.dirname(cache), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=cache)
    log('mesh cache saved', cache)


# ---------------------------------------------------------------------------------------------------------------
# stage 2: rig + clips
def build_armature(spec, rifle_bone=False, launcher_bone=False):
    arm_data = bpy.data.armatures.new('Armature')
    arm = bpy.data.objects.new('Armature', arm_data)
    bpy.context.scene.collection.objects.link(arm)
    select_only(arm)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = {}
    for c in CANON:
        h, t = [Vector(x) for x in spec[c]]
        if (t - h).length < 1e-3:
            t = h + Vector((0, 0, 0.02))
        e = arm_data.edit_bones.new(PFX + c)
        e.head, e.tail, e.roll = h, t, 0.0
        eb[c] = e
    for c, p in PARENT.items():
        eb[c].parent = eb[p]
    for flag, bname in ((rifle_bone, 'Rifle'), (launcher_bone, 'Launcher')):
        if flag:
            # weapon bones share RightHand's rest frame so they follow the hand unless a clip says otherwise
            h, t = [Vector(x) for x in spec['RightHand']]
            e = arm_data.edit_bones.new(bname)
            e.head, e.tail, e.roll = h, t, 0.0
            e.parent = eb['RightHand']
    bpy.ops.object.mode_set(mode='OBJECT')
    return arm


def rdp(times, vecs, eps):
    n = len(times)
    keep = [0, n - 1]
    stack = [(0, n - 1)]
    while stack:
        a, b = stack.pop()
        worst, wi = 0.0, -1
        for i in range(a + 1, b):
            t = (times[i] - times[a]) / (times[b] - times[a])
            d = max(abs(vecs[i][k] - (vecs[a][k] + (vecs[b][k] - vecs[a][k]) * t)) for k in range(len(vecs[i])))
            if d > worst:
                worst, wi = d, i
        if worst > eps:
            keep.append(wi)
            stack += [(a, wi), (wi, b)]
    return sorted(set(keep))


class Retargeter:
    def __init__(self, arm):
        self.arm = arm
        self.rest = {c: arm.data.bones[PFX + c].matrix_local.copy() for c in CANON}
        self.src_rest = None

    def load_source(self, path):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.fbx(filepath=path)
        new = [o for o in bpy.data.objects if o not in before]
        src = [o for o in new if o.type == 'ARMATURE'][0]
        for o in new:
            if o is not src and o.type != 'ARMATURE':
                bpy.data.objects.remove(o)
        return src

    def prepare(self, src):
        """Reference (T-pose) rotation of every target bone: target rest rotated so its direction equals the source's."""
        W = src.matrix_world
        self.src_rest = {}
        self.ref = {}
        for c in CANON:
            sm = W @ src.data.bones[PFX + c].matrix_local
            sq = sm.to_quaternion()
            self.src_rest[c] = sq.to_matrix()
            tm = self.rest[c]
            dt = tm.to_quaternion().to_matrix() @ Vector((0, 1, 0))
            ds = sq.to_matrix() @ Vector((0, 1, 0))
            q = dt.rotation_difference(ds).to_matrix()
            self.ref[c] = q @ tm.to_quaternion().to_matrix()
            if os.environ.get('SOLDIER_DEBUG') and c in ('Head', 'Neck', 'LeftToeBase'):
                log('Q', c, 'dt', tuple(dt), 'ds', tuple(ds), 'qangle', math.degrees(q.to_quaternion().angle))
        self.s_hips_rest = (W @ src.data.bones[PFX + 'Hips'].matrix_local).translation.copy()
        # lowest joint height of each skeleton at rest (the foot joints sit above the sole)
        self.s_min_rest = min((W @ src.data.bones[PFX + c].matrix_local).translation.z for c in CANON)
        self.t_min_rest = min(self.rest[c].translation.z for c in CANON)
        self.k = self.rest['Hips'].translation.z / self.s_hips_rest.z

    def fk(self, rots, hip_t):
        """Parent-first forward kinematics. rots: arm-space rotation per bone. Returns pose matrices + basis."""
        pose, basis = {}, {}
        for c in CANON:
            p = PARENT.get(c)
            if p is None:
                rel = self.rest[c]
                pp = Matrix.Identity(4)
                t = hip_t
            else:
                rel = self.rest[p].inverted() @ self.rest[c]
                pp = pose[p]
                t = (pp @ rel).translation
            m = Matrix.Translation(t) @ rots[c].to_4x4()
            pose[c] = m
            basis[c] = rel.inverted() @ pp.inverted() @ m
        return pose, basis

    def sample(self, src, frames, strip, flip_check=True):
        sc = bpy.context.scene
        W = src.matrix_world
        S = []
        for fr in frames:
            sc.frame_set(int(math.floor(fr)), subframe=fr - math.floor(fr))
            rot, head = {}, {}
            for c in CANON:
                m = W @ src.pose.bones[PFX + c].matrix
                rot[c] = m.to_quaternion().to_matrix()
                head[c] = m.translation.copy()
            S.append((rot, head))
        hd = [self.k * (h['Hips'] - self.s_hips_rest) for _, h in S]
        if strip:
            d = Vector((hd[-1].x - hd[0].x, hd[-1].y - hd[0].y, 0))
            lat_mean = 0.0
            if d.length > 0.2:
                u = d.normalized()
                lat = Vector((-u.y, u.x, 0))
                lat_mean = sum(h.dot(lat) for h in hd) / len(hd)
                for i, h in enumerate(hd):
                    z = h.z
                    hd[i] = lat * (h.dot(lat) - lat_mean) + Vector((0, 0, z))
            else:
                for i, h in enumerate(hd):
                    hd[i] = Vector((0, 0, h.z))
        out = []
        for (rot, head), h in zip(S, hd):
            rots = {c: rot[c] @ self.src_rest[c].inverted() @ self.ref[c] for c in CANON}
            base_t = self.rest['Hips'].translation + h
            pose, _ = self.fk(rots, base_t)
            tmin = min(m.translation.z for m in pose.values())
            smin = min(v.z for v in head.values())
            # keep the lowest joint at the same relative height as the source (feet stay on the ground)
            base_t = base_t + Vector((0, 0, self.k * (smin - self.s_min_rest) + self.t_min_rest - tmin))
            pose, basis = self.fk(rots, base_t)
            out.append((pose, basis))
        if os.environ.get('SOLDIER_DEBUG'):
            log('basis angles frame0', {c: round(math.degrees(out[0][1][c].to_quaternion().angle), 1) for c in CANON})
        return out


AIM_SHOULDER = ('aim', 'fire_launcher', 'fire', 'fire_kneel', 'fire_move', 'run_fire')


def drop_weapon_basis(RH, samples_n, dt, K, G, ground_z=0.14):
    """Weapon drop trajectory for the death clip: follows hand until fd, then falls flat to ground_z."""
    I = Matrix.Identity(4)
    fd = max(3, int(0.15 * samples_n))
    W0 = RH[fd] @ K
    R0 = W0.to_quaternion().to_matrix()
    pG = W0 @ G
    v0 = (RH[fd].translation - RH[fd - 3].translation) / (3 * dt)
    v0 = Vector((v0.x, v0.y, 0.0)) * 0.5
    a0 = R0 @ Vector((1, 0, 0))
    ah = Vector((a0.x, a0.y, 0.0))
    ah = ah.normalized() if ah.length > 1e-4 else Vector((1, 0, 0))
    sh = Vector((0, 0, 1)).cross(ah)
    Rf = Matrix(((ah.x, sh.x, 0), (ah.y, sh.y, 0), (ah.z, sh.z, 1)))
    q0, qf = R0.to_quaternion(), Rf.to_quaternion()
    out = [I.copy() for _ in range(fd)]
    landed = None
    for i in range(fd, samples_n):
        tau = (i - fd) * dt
        dp = v0 * tau + Vector((0, 0, -0.5 * 9.8 * tau * tau))
        if landed is None and pG.z + dp.z < ground_z:
            landed = Vector((dp.x, dp.y, ground_z - pG.z))
        if landed is not None:
            dp = landed
        Rd = q0.slerp(qf, min(1.0, tau / 0.4)).to_matrix() @ R0.inverted()
        D = Matrix.Translation(dp) @ Matrix.Translation(pG) @ Rd.to_4x4() @ Matrix.Translation(-pG)
        out.append(RH[i].inverted() @ (D @ W0 @ K.inverted()))
    return out


def launcher_basis(rt, name, samples, dt):
    """Local transform of the Launcher bone per frame:
    - aim / fire_launcher / firing clips: grip in right hand, tube along forward line of sight over right shoulder.
    - die: dropped onto the ground like the rifle.
    - idle / walk / run / others: slung diagonally across the back on Spine2 without clipping."""
    n = len(samples)
    I = Matrix.Identity(4)
    if rt.LK is None:
        return [I.copy() for _ in range(n)]
    RH = [sm[0]['RightHand'] for sm in samples]
    if name == 'die':
        return drop_weapon_basis(RH, n, dt, rt.LK, rt.LG, ground_z=0.19)
    if name in AIM_SHOULDER:
        if name == HOLD_CLIP:
            return [I.copy() for _ in range(n)]
        LH = [sm[0]['LeftHand'] for sm in samples]
        Ki = rt.LK.inverted()
        out = []
        for i in range(n):
            pR = RH[i] @ Vector((0, PALM, 0))
            pL = LH[i] @ Vector((0, PALM, 0))
            d = pL - pR
            horiz = max(0.2, math.hypot(d.x, d.y))
            pitch = max(-0.2, min(0.25, d.z / horiz))
            a = Vector((0, -1, pitch)).normalized()
            s = Vector((0, 0, 1)).cross(a).normalized()
            u = a.cross(s)
            R = Matrix(((a.x, s.x, u.x), (a.y, s.y, u.y), (a.z, s.z, u.z)))
            Wl = Matrix.Translation(pR) @ (R.to_4x4() @ Matrix.Scale(rt.Lsf, 4)) @ Matrix.Translation(-rt.LG)
            out.append(RH[i].inverted() @ Wl @ Ki)
        return out
    # Slung diagonally across the back (behind backpack/vest, right shoulder down to left hip)
    S2 = [sm[0]['Spine2'] for sm in samples]
    a = Vector((-0.45, 0.0, 0.89)).normalized()
    u = Vector((0.0, 1.0, 0.0))
    s = u.cross(a).normalized()
    u = a.cross(s)
    R = Matrix(((a.x, s.x, u.x), (a.y, s.y, u.y), (a.z, s.z, u.z)))
    W_slung = Matrix.Translation(Vector((-0.04, 0.26, 1.24))) @ (R.to_4x4() @ Matrix.Scale(rt.Lsf, 4)) @ Matrix.Translation(-rt.LC)
    S2_inv = rt.rest['Spine2'].inverted()
    Ki = rt.LK.inverted()
    return [RH[i].inverted() @ (S2[i] @ S2_inv @ W_slung) @ Ki for i in range(n)]


def compact_animations(path):
    """The glTF exporter resamples every bone at every frame. Rewrite the animations with redundant keys dropped
    (Ramer-Douglas-Peucker per channel), identical accessors shared, one buffer view per clip, and all unused
    accessors / buffer views removed, so the file stays small."""
    import array
    import json
    import struct
    b = open(path, 'rb').read()
    jl, _ = struct.unpack('<II', b[12:20])
    j = json.loads(b[20:20 + jl])
    bo = 20 + jl
    bl, _ = struct.unpack('<II', b[bo:bo + 8])
    binc = b[bo + 8:bo + 8 + bl]
    acc, bvs = j['accessors'], j['bufferViews']
    NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}

    def read(i):
        a = acc[i]
        bv = bvs[a['bufferView']]
        nc = NC[a['type']]
        off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        arr = array.array('f')
        arr.frombytes(binc[off:off + a['count'] * nc * 4])
        return [tuple(arr[k * nc:(k + 1) * nc]) for k in range(a['count'])]

    # 1. keep every non-animation accessor (mesh attributes, indices, inverse bind matrices)
    keep_acc = []
    for m in j['meshes']:
        for pr in m['primitives']:
            keep_acc += list(pr['attributes'].values())
            if 'indices' in pr:
                keep_acc.append(pr['indices'])
            for t in pr.get('targets', []):
                keep_acc += list(t.values())
    for sk in j.get('skins', []):
        if 'inverseBindMatrices' in sk:
            keep_acc.append(sk['inverseBindMatrices'])
    keep_acc = sorted(set(keep_acc))
    new_bin = bytearray()
    new_bvs, new_acc = [], []
    bv_map = {}

    def copy_bv(i):
        if i not in bv_map:
            bv = bvs[i]
            while len(new_bin) % 4:
                new_bin.append(0)
            nb = dict(bv)
            nb['byteOffset'] = len(new_bin)
            new_bin.extend(binc[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']])
            new_bvs.append(nb)
            bv_map[i] = len(new_bvs) - 1
        return bv_map[i]

    acc_map = {}
    for i in keep_acc:
        a = dict(acc[i])
        a['bufferView'] = copy_bv(a['bufferView'])
        new_acc.append(a)
        acc_map[i] = len(new_acc) - 1
    for im in j.get('images', []):
        if 'bufferView' in im:
            im['bufferView'] = copy_bv(im['bufferView'])
    for m in j['meshes']:
        for pr in m['primitives']:
            pr['attributes'] = {k: acc_map[v] for k, v in pr['attributes'].items()}
            if 'indices' in pr:
                pr['indices'] = acc_map[pr['indices']]
            for t in pr.get('targets', []):
                for k in t:
                    t[k] = acc_map[t[k]]
    for sk in j.get('skins', []):
        if 'inverseBindMatrices' in sk:
            sk['inverseBindMatrices'] = acc_map[sk['inverseBindMatrices']]

    # 2. animations
    cache = {}
    for an in j.get('animations', []):
        blob = bytearray()
        share = {}

        def add(data, count, typ, extra=None):
            key = (bytes(data), typ)
            if key in share:
                return share[key]
            while len(blob) % 4:
                blob.append(0)
            a = {'bufferView': None, 'byteOffset': len(blob), 'componentType': 5126, 'count': count, 'type': typ}
            if extra:
                a.update(extra)
            blob.extend(data)
            new_acc.append(a)
            share[key] = len(new_acc) - 1
            return share[key]

        pend = []
        for sm in an['samplers']:
            ck = (sm['input'], sm['output'])
            t = [x[0] for x in read(sm['input'])]
            v = read(sm['output'])
            path_ = [c['target']['path'] for c in an['channels'] if an['samplers'][c['sampler']] is sm][0]
            eps = QUAT_EPS if path_ == 'rotation' else LOC_EPS
            keep = rdp(t, v, eps) if len(t) > 2 else list(range(len(t)))
            tt = [t[k] for k in keep]
            vv = [v[k] for k in keep]
            sm['input'] = add(array.array('f', tt).tobytes(), len(tt), 'SCALAR', {'min': [tt[0]], 'max': [tt[-1]]})
            sm['output'] = add(array.array('f', [x for q in vv for x in q]).tobytes(), len(vv),
                               'VEC4' if len(vv[0]) == 4 else 'VEC3')
        while len(new_bin) % 4:
            new_bin.append(0)
        new_bvs.append({'buffer': 0, 'byteOffset': len(new_bin), 'byteLength': len(blob)})
        new_bin.extend(blob)
        bvi = len(new_bvs) - 1
        for a in new_acc:
            if a['bufferView'] is None:
                a['bufferView'] = bvi
    j['accessors'], j['bufferViews'] = new_acc, new_bvs
    while len(new_bin) % 4:
        new_bin.append(0)
    j['buffers'][0]['byteLength'] = len(new_bin)
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    binb = bytes(new_bin)
    out = b[:8] + struct.pack('<I', 12 + 8 + len(js) + 8 + len(binb)) + struct.pack('<II', len(js), 0x4E4F534A) + js
    out += struct.pack('<II', len(binb), 0x004E4942) + binb
    open(path, 'wb').write(out)


def keyframe_weapon(arm, bname, frames_out, basis_list):
    pb = arm.pose.bones[bname]
    pb.rotation_mode = 'QUATERNION'
    prev = None
    for i, m in enumerate(basis_list):
        q = m.to_3x3().normalized().to_quaternion()
        if prev is not None and q.dot(prev) < 0:
            q.negate()
        prev = q
        pb.rotation_quaternion = q
        pb.location = m.translation
        pb.keyframe_insert('rotation_quaternion', frame=frames_out[i], group=bname)
        pb.keyframe_insert('location', frame=frames_out[i], group=bname)


def keyframe_clip(arm, name, frames_out, samples, rifle_basis_list, launcher_basis_list=None):
    """samples: list of basis dicts; frames_out: frame number per sample."""
    ad = arm.animation_data_create()
    act = bpy.data.actions.new(name)
    ad.action = act
    n = len(samples)
    for c in CANON:
        bn = PFX + c
        qs, locs = [], []
        prev = None
        for basis in (s[1] for s in samples):
            q = basis[c].to_quaternion()
            if prev is not None and q.dot(prev) < 0:
                q.negate()
            prev = q
            qs.append(tuple(q))
            locs.append(tuple(basis[c].translation))
        pb = arm.pose.bones[bn]
        pb.rotation_mode = 'QUATERNION'
        for i in range(n):
            pb.rotation_quaternion = qs[i]
            pb.keyframe_insert('rotation_quaternion', frame=frames_out[i], group=bn)
        if c == 'Hips':
            for i in range(n):
                pb.location = locs[i]
                pb.keyframe_insert('location', frame=frames_out[i], group=bn)
    keyframe_weapon(arm, 'Rifle', frames_out, rifle_basis_list)
    if launcher_basis_list is not None:
        keyframe_weapon(arm, 'Launcher', frames_out, launcher_basis_list)
    ad.action = None
    act.use_fake_user = True
    tr = ad.nla_tracks.new()
    tr.name = name
    st = tr.strips.new(name, int(frames_out[0]), act)
    st.name = name
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
    return act


def fit_rifle(ob, rt, pose):
    """Move the RIFLE vertices (grouped rigidly on the right hand) into the hold pose, then back to rest space."""
    sc = bpy.context.scene
    arm = rt.arm
    me = ob.data
    ridx = ob.vertex_groups['RIFLE'].index
    verts = [v for v in me.vertices if any(g.group == ridx and g.weight > 0.5 for g in v.groups)]
    xs = [v.co.x for v in verts]
    ys = [v.co.y for v in verts]
    zs = [v.co.z for v in verts]
    L = max(xs) - min(xs)
    H = max(zs) - min(zs)
    gfx, gfz = ast_eval(sc['rifle_grip'])
    G = Vector((min(xs) + gfx * L, (min(ys) + max(ys)) / 2, min(zs) + gfz * H))
    bl = lambda c: (arm.data.bones[PFX + c].tail_local - arm.data.bones[PFX + c].head_local).length
    palm = lambda c: pose[c] @ Vector((0, PALM, 0))
    pR, pL = palm('RightHand'), palm('LeftHand')
    a = (pL - pR).normalized()
    s = Vector((0, 0, 1)).cross(a).normalized()
    u = a.cross(s)
    R = Matrix(((a.x, s.x, u.x), (a.y, s.y, u.y), (a.z, s.z, u.z)))
    sf = sc['rifle_scale'] / sc['body_scale']
    hold = Matrix.Translation(pR + Vector(GRIP_OFF)) @ (R.to_4x4() @ Matrix.Scale(sf, 4)) @ Matrix.Translation(-G)
    pr = [(hold @ v.co - pR).dot(a) for v in verts]
    log('rifle along axis from right palm: min', min(pr), 'max', max(pr), 'left palm at', (pL - pR).dot(a), 'pR', tuple(pR), 'pL', tuple(pL))
    to_rest = rt.rest['RightHand'] @ pose['RightHand'].inverted()
    M = to_rest @ hold
    for v in verts:
        v.co = M @ v.co
    rt.K = pose['RightHand'].inverted() @ hold      # rifle geometry (before the move) -> right hand bone frame
    rt.G = G
    rt.sf = sf
    rt.fwd = Vector((a.x, a.y, 0)).normalized()
    log('rifle fitted; length', L * sc['rifle_scale'], 'hand distance', (pL - pR).length)


def fit_launcher(ob, rt, pose):
    """Move the LAUNCHER vertices into the shoulder-aim hold pose, then back to RightHand rest space."""
    sc = bpy.context.scene
    me = ob.data
    lidx = ob.vertex_groups['LAUNCHER'].index
    verts = [v for v in me.vertices if any(g.group == lidx and g.weight > 0.5 for g in v.groups)]
    xs = [v.co.x for v in verts]
    ys = [v.co.y for v in verts]
    zs = [v.co.z for v in verts]
    L, W, H = max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)
    gp = ast_eval(sc['launcher_grip'])
    gfx, gfy, gfz = (gp[0], 0.5, gp[1]) if len(gp) == 2 else gp
    G = Vector((min(xs) + gfx * L, min(ys) + gfy * W, min(zs) + gfz * H))
    C = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, (min(zs) + max(zs)) / 2))
    pR = pose['RightHand'] @ Vector((0, PALM, 0))
    a = Vector((0, -1, 0.08)).normalized()
    s = Vector((0, 0, 1)).cross(a).normalized()
    u = a.cross(s)
    R = Matrix(((a.x, s.x, u.x), (a.y, s.y, u.y), (a.z, s.z, u.z)))
    sf = sc['launcher_scale'] / sc['body_scale']
    hold = Matrix.Translation(pR) @ (R.to_4x4() @ Matrix.Scale(sf, 4)) @ Matrix.Translation(-G)
    to_rest = rt.rest['RightHand'] @ pose['RightHand'].inverted()
    M = to_rest @ hold
    for v in verts:
        v.co = M @ v.co
    rt.LK = pose['RightHand'].inverted() @ hold
    rt.LG = G
    rt.LC = C
    rt.Lsf = sf
    log('launcher fitted; length', L * sc['launcher_scale'])


def ast_eval(t):
    import ast
    return ast.literal_eval(t)


PALM = 0.075      # grip centre: this far along the hand bone from the wrist
GRIP_OFF = (0.0, 0.0, 0.0)


def export_for_mixamo(ob, path):
    """Fallback for the Mixamo website auto-rigger: the clean decimated body (no weapons, no rig) in its rest pose."""
    sc = bpy.context.scene
    d = ob.copy()
    d.data = ob.data.copy()
    sc.collection.objects.link(d)
    bm = bmesh.new()
    bm.from_mesh(d.data)
    lay = bm.verts.layers.deform.verify()
    gis = {d.vertex_groups[k].index for k in ('RIFLE', 'LAUNCHER') if k in d.vertex_groups}
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if any(gi in v[lay] for gi in gis)], context='VERTS')
    bm.to_mesh(d.data)
    bm.free()
    d.vertex_groups.clear()
    d.name = 'soldier_for_mixamo'
    select_only(d)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.fbx(filepath=path, use_selection=True, path_mode='COPY', embed_textures=True,
                             add_leaf_bones=False)
    bpy.data.objects.remove(d)
    log('fallback mesh for Mixamo', path)


LOW_READY = ('idle', 'walk', 'run', 'sprint', 'crouch_idle', 'crouch_run', 'turn', 'reload')
LOW_ANGLE = 38.0     # muzzle down angle at low ready, degrees
LOW_PULL = 0.4       # fraction of the grip's sideways offset (from the hips) removed


def rifle_basis(rt, name, samples, dt):
    """Local transform of the Rifle bone per frame (identity = follows the right hand).
    throw: the rifle stays slung on the chest (fixed to Spine2 as at the start). die: the soldier lets go a little
    after the start, the rifle falls under gravity, tips flat and stays on the ground."""
    n = len(samples)
    I = Matrix.Identity(4)
    if rt.K is None or name not in ('throw', 'die') + LOW_READY:
        return [I.copy() for _ in range(n)]
    RH = [sm[0]['RightHand'] for sm in samples]
    if name in LOW_READY:
        # rifle carried at low ready: fixed to the chest (Spine2), grip at the mean right palm position pulled
        # towards the body centre, muzzle forward and down
        S2 = [sm[0]['Spine2'] for sm in samples]
        L = Vector()
        for i in range(n):
            L += S2[i].inverted() @ (samples[i][0]['RightHand'] @ Vector((0, PALM, 0)))
        p = S2[0] @ (L / n)
        ang = math.radians(LOW_ANGLE)
        a = rt.fwd * math.cos(ang) - Vector((0, 0, math.sin(ang)))
        sv = Vector((0, 0, 1)).cross(a).normalized()
        uv = a.cross(sv)
        hp = samples[0][0]['Hips'].translation
        p = p - LOW_PULL * (p - hp).dot(sv) * sv
        R = Matrix(((a.x, sv.x, uv.x), (a.y, sv.y, uv.y), (a.z, sv.z, uv.z)))
        Wr = Matrix.Translation(p) @ (R.to_4x4() @ Matrix.Scale(rt.sf, 4)) @ Matrix.Translation(-rt.G)
        Ki = rt.K.inverted()
        return [RH[i].inverted() @ (S2[i] @ S2[0].inverted() @ Wr) @ Ki for i in range(n)]
    if name == 'throw':
        S2 = [sm[0]['Spine2'] for sm in samples]
        return [RH[i].inverted() @ (S2[i] @ S2[0].inverted() @ RH[0]) for i in range(n)]
    fd = max(3, int(0.15 * n))
    W0 = RH[fd] @ rt.K
    R0 = W0.to_quaternion().to_matrix()
    pG = W0 @ rt.G
    v0 = (RH[fd].translation - RH[fd - 3].translation) / (3 * dt)
    v0 = Vector((v0.x, v0.y, 0.0)) * 0.5
    a0 = R0 @ Vector((1, 0, 0))
    ah = Vector((a0.x, a0.y, 0.0))
    ah = ah.normalized() if ah.length > 1e-4 else Vector((1, 0, 0))
    sh = Vector((0, 0, 1)).cross(ah)
    Rf = Matrix(((ah.x, sh.x, 0), (ah.y, sh.y, 0), (ah.z, sh.z, 1)))
    q0, qf = R0.to_quaternion(), Rf.to_quaternion()
    out = [I.copy() for _ in range(fd)]
    landed = None
    for i in range(fd, n):
        tau = (i - fd) * dt
        dp = v0 * tau + Vector((0, 0, -0.5 * 9.8 * tau * tau))
        if landed is None and pG.z + dp.z < 0.13:
            landed = Vector((dp.x, dp.y, 0.13 - pG.z))
        if landed is not None:
            dp = landed
        Rd = q0.slerp(qf, min(1.0, tau / 0.4)).to_matrix() @ R0.inverted()
        D = Matrix.Translation(dp) @ Matrix.Translation(pG) @ Rd.to_4x4() @ Matrix.Translation(-pG)
        out.append(RH[i].inverted() @ (D @ W0 @ rt.K.inverted()))
    return out


AIM_SHOULDER = ('aim', 'fire_launcher', 'fire', 'fire_kneel', 'fire_move', 'run_fire')


def drop_weapon_basis(RH, samples_n, dt, K, G, ground_z=0.14):
    """Weapon drop trajectory for the death clip: follows hand until fd, then falls flat to ground_z."""
    I = Matrix.Identity(4)
    fd = max(3, int(0.15 * samples_n))
    W0 = RH[fd] @ K
    R0 = W0.to_quaternion().to_matrix()
    pG = W0 @ G
    v0 = (RH[fd].translation - RH[fd - 3].translation) / (3 * dt)
    v0 = Vector((v0.x, v0.y, 0.0)) * 0.5
    a0 = R0 @ Vector((1, 0, 0))
    ah = Vector((a0.x, a0.y, 0.0))
    ah = ah.normalized() if ah.length > 1e-4 else Vector((1, 0, 0))
    sh = Vector((0, 0, 1)).cross(ah)
    Rf = Matrix(((ah.x, sh.x, 0), (ah.y, sh.y, 0), (ah.z, sh.z, 1)))
    q0, qf = R0.to_quaternion(), Rf.to_quaternion()
    out = [I.copy() for _ in range(fd)]
    landed = None
    for i in range(fd, samples_n):
        tau = (i - fd) * dt
        dp = v0 * tau + Vector((0, 0, -0.5 * 9.8 * tau * tau))
        if landed is None and pG.z + dp.z < ground_z:
            landed = Vector((dp.x, dp.y, ground_z - pG.z))
        if landed is not None:
            dp = landed
        Rd = q0.slerp(qf, min(1.0, tau / 0.4)).to_matrix() @ R0.inverted()
        D = Matrix.Translation(dp) @ Matrix.Translation(pG) @ Rd.to_4x4() @ Matrix.Translation(-pG)
        out.append(RH[i].inverted() @ (D @ W0 @ K.inverted()))
    return out


def launcher_basis(rt, name, samples, dt):
    """Local transform of the Launcher bone per frame:
    - aim / fire_launcher / firing clips: grip in right hand, tube along forward line of sight over right shoulder.
    - die: dropped onto the ground like the rifle.
    - idle / walk / run / others: slung diagonally across the back on Spine2 without clipping."""
    n = len(samples)
    I = Matrix.Identity(4)
    if rt.LK is None:
        return [I.copy() for _ in range(n)]
    RH = [sm[0]['RightHand'] for sm in samples]
    if name == 'die':
        return drop_weapon_basis(RH, n, dt, rt.LK, rt.LG, ground_z=0.19)
    if name in AIM_SHOULDER:
        if name == HOLD_CLIP:
            return [I.copy() for _ in range(n)]
        LH = [sm[0]['LeftHand'] for sm in samples]
        Ki = rt.LK.inverted()
        out = []
        for i in range(n):
            pR = RH[i] @ Vector((0, PALM, 0))
            pL = LH[i] @ Vector((0, PALM, 0))
            d = pL - pR
            horiz = max(0.2, math.hypot(d.x, d.y))
            pitch = max(-0.2, min(0.25, d.z / horiz))
            a = Vector((0, -1, pitch)).normalized()
            s = Vector((0, 0, 1)).cross(a).normalized()
            u = a.cross(s)
            R = Matrix(((a.x, s.x, u.x), (a.y, s.y, u.y), (a.z, s.z, u.z)))
            Wl = Matrix.Translation(pR) @ (R.to_4x4() @ Matrix.Scale(rt.Lsf, 4)) @ Matrix.Translation(-rt.LG)
            out.append(RH[i].inverted() @ Wl @ Ki)
        return out
    # Slung diagonally across the back (behind backpack/vest, right shoulder down to left hip)
    S2 = [sm[0]['Spine2'] for sm in samples]
    a = Vector((-0.45, 0.0, 0.89)).normalized()
    u = Vector((0.0, 1.0, 0.0))
    s = u.cross(a).normalized()
    u = a.cross(s)
    R = Matrix(((a.x, s.x, u.x), (a.y, s.y, u.y), (a.z, s.z, u.z)))
    W_slung = Matrix.Translation(Vector((-0.04, 0.26, 1.24))) @ (R.to_4x4() @ Matrix.Scale(rt.Lsf, 4)) @ Matrix.Translation(-rt.LC)
    S2_inv = rt.rest['Spine2'].inverted()
    Ki = rt.LK.inverted()
    return [RH[i].inverted() @ (S2[i] @ S2_inv @ W_slung) @ Ki for i in range(n)]


FLOOR = {'fire_prone': 'all', 'prone_idle': 'all', 'crawl': 'all',
         'kneel_to_prone': 'low', 'prone_to_kneel': 'low', 'prone_to_crouch': 'low'}


def floor_fix(ob, rt, name, samples):
    """Lowest skinned body vertex of prone poses -> z = 0.005 (the joint-based foot rule leaves them ~4 cm low).
    'all': one constant offset for the whole clip; 'low': per frame, faded in as the hips go below 0.45."""
    me = ob.data
    gn = {g.index: g.name for g in ob.vertex_groups}
    ver = []
    for v in list(me.vertices)[::3]:
        w = {gn[g.group][len(PFX):]: g.weight for g in v.groups if gn[g.group].startswith(PFX)}
        if w and not any(gn[g.group] in ('Rifle', 'Launcher') and g.weight > 0.5 for g in v.groups):
            ver.append((v.co.copy(), w))
    inv = {c: rt.rest[c].inverted() for c in CANON}
    mins = []
    for pose, _ in samples:
        M = {c: pose[c] @ inv[c] for c in CANON}
        mins.append(min(sum((M[c] @ co).z * wt for c, wt in w.items()) / sum(w.values()) for co, w in ver))
    mode = FLOOR[name]
    out = []
    base = min(mins)
    for (pose, basis), mz in zip(samples, mins):
        if mode == 'all':
            d = 0.005 - base
        else:
            hz = pose['Hips'].translation.z
            wgt = max(0.0, min(1.0, (0.45 - hz) / 0.2))
            d = (0.005 - mz) * wgt
        T = Matrix.Translation((0, 0, d))
        pose = {c: T @ m for c, m in pose.items()}
        basis = dict(basis)
        basis['Hips'] = rt.rest['Hips'].inverted() @ pose['Hips']
        out.append((pose, basis))
    log('floor fix', name, 'lowest vertex before', round(base, 3), 'offset', round(0.005 - base, 3))
    return out


AIM_SHOULDER = ('aim', 'fire_launcher', 'fire', 'fire_kneel', 'fire_move', 'run_fire')


def drop_weapon_basis(RH, samples_n, dt, K, G, ground_z=0.14):
    """Weapon drop trajectory for the death clip: follows hand until fd, then falls flat to ground_z."""
    I = Matrix.Identity(4)
    fd = max(3, int(0.15 * samples_n))
    W0 = RH[fd] @ K
    R0 = W0.to_quaternion().to_matrix()
    pG = W0 @ G
    v0 = (RH[fd].translation - RH[fd - 3].translation) / (3 * dt)
    v0 = Vector((v0.x, v0.y, 0.0)) * 0.5
    a0 = R0 @ Vector((1, 0, 0))
    ah = Vector((a0.x, a0.y, 0.0))
    ah = ah.normalized() if ah.length > 1e-4 else Vector((1, 0, 0))
    sh = Vector((0, 0, 1)).cross(ah)
    Rf = Matrix(((ah.x, sh.x, 0), (ah.y, sh.y, 0), (ah.z, sh.z, 1)))
    q0, qf = R0.to_quaternion(), Rf.to_quaternion()
    out = [I.copy() for _ in range(fd)]
    landed = None
    for i in range(fd, samples_n):
        tau = (i - fd) * dt
        dp = v0 * tau + Vector((0, 0, -0.5 * 9.8 * tau * tau))
        if landed is None and pG.z + dp.z < ground_z:
            landed = Vector((dp.x, dp.y, ground_z - pG.z))
        if landed is not None:
            dp = landed
        Rd = q0.slerp(qf, min(1.0, tau / 0.4)).to_matrix() @ R0.inverted()
        D = Matrix.Translation(dp) @ Matrix.Translation(pG) @ Rd.to_4x4() @ Matrix.Translation(-pG)
        out.append(RH[i].inverted() @ (D @ W0 @ K.inverted()))
    return out


def launcher_basis(rt, name, samples, dt):
    """Local transform of the Launcher bone per frame:
    - aim / fire_launcher / firing clips: grip in right hand, tube along forward line of sight over right shoulder.
    - die: dropped onto the ground like the rifle.
    - idle / walk / run / others: slung diagonally across the back on Spine2 without clipping."""
    n = len(samples)
    I = Matrix.Identity(4)
    if rt.LK is None:
        return [I.copy() for _ in range(n)]
    RH = [sm[0]['RightHand'] for sm in samples]
    if name == 'die':
        return drop_weapon_basis(RH, n, dt, rt.LK, rt.LG, ground_z=0.19)
    if name in AIM_SHOULDER:
        if name == HOLD_CLIP:
            return [I.copy() for _ in range(n)]
        LH = [sm[0]['LeftHand'] for sm in samples]
        Ki = rt.LK.inverted()
        out = []
        for i in range(n):
            pR = RH[i] @ Vector((0, PALM, 0))
            pL = LH[i] @ Vector((0, PALM, 0))
            d = pL - pR
            horiz = max(0.2, math.hypot(d.x, d.y))
            pitch = max(-0.2, min(0.25, d.z / horiz))
            a = Vector((0, -1, pitch)).normalized()
            s = Vector((0, 0, 1)).cross(a).normalized()
            u = a.cross(s)
            R = Matrix(((a.x, s.x, u.x), (a.y, s.y, u.y), (a.z, s.z, u.z)))
            Wl = Matrix.Translation(pR) @ (R.to_4x4() @ Matrix.Scale(rt.Lsf, 4)) @ Matrix.Translation(-rt.LG)
            out.append(RH[i].inverted() @ Wl @ Ki)
        return out
    # Slung diagonally across the back (behind backpack/vest, right shoulder down to left hip)
    S2 = [sm[0]['Spine2'] for sm in samples]
    a = Vector((-0.45, 0.0, 0.89)).normalized()
    u = Vector((0.0, 1.0, 0.0))
    s = u.cross(a).normalized()
    u = a.cross(s)
    R = Matrix(((a.x, s.x, u.x), (a.y, s.y, u.y), (a.z, s.z, u.z)))
    W_slung = Matrix.Translation(Vector((-0.04, 0.26, 1.24))) @ (R.to_4x4() @ Matrix.Scale(rt.Lsf, 4)) @ Matrix.Translation(-rt.LC)
    S2_inv = rt.rest['Spine2'].inverted()
    Ki = rt.LK.inverted()
    return [RH[i].inverted() @ (S2[i] @ S2_inv @ W_slung) @ Ki for i in range(n)]


LOD_BODY_TRIS = 330
LOD_VOXEL = 0.035
LOD_RIFLE_TRIS = 110


def make_lod(ob, arm):
    """Far LOD: body + rifle decimated separately (weights and UVs carried through), same armature and material."""
    import bmesh
    rid = ob.vertex_groups['Rifle'].index
    objs = []
    for part, target in (('body', LOD_BODY_TRIS), ('rifle', LOD_RIFLE_TRIS)):
        o = ob.copy()
        o.data = ob.data.copy()
        o.modifiers.clear()
        bpy.context.scene.collection.objects.link(o)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        lay = bm.verts.layers.deform.verify()
        kill = [v for v in bm.verts if (v[lay].get(rid, 0.0) > 0.5) == (part == 'body')]
        bmesh.ops.delete(bm, geom=kill, context='VERTS')
        bm.to_mesh(o.data)
        bm.free()
        t = len(o.data.polygons)
        select_only(o)
        if part == 'body':
            # voxel remesh = clean closed solid, collapse it, then pull UVs and skin weights back from the real body
            src = o
            tg = src.copy()
            tg.data = src.data.copy()
            bpy.context.scene.collection.objects.link(tg)
            for g in list(tg.vertex_groups):
                tg.vertex_groups.remove(g)
            for uv in list(tg.data.uv_layers)[1:]:
                tg.data.uv_layers.remove(uv)
            uvname = tg.data.uv_layers[0].name
            tg.data.uv_layers.remove(tg.data.uv_layers[0])
            select_only(tg)
            rm = tg.modifiers.new('r', 'REMESH')
            rm.mode = 'VOXEL'
            rm.voxel_size = LOD_VOXEL
            bpy.ops.object.modifier_apply(modifier=rm.name)
            dm = tg.modifiers.new('d', 'DECIMATE')
            dm.use_collapse_triangulate = True
            dm.ratio = min(1.0, target / max(1, tris(tg)))
            bpy.ops.object.modifier_apply(modifier=dm.name)
            tg.data.uv_layers.new(name=uvname)
            dt = tg.modifiers.new('t', 'DATA_TRANSFER')
            dt.object = src
            dt.use_vert_data = True
            dt.data_types_verts = {'VGROUP_WEIGHTS'}
            dt.vert_mapping = 'POLYINTERP_NEAREST'
            bpy.ops.object.datalayout_transfer(modifier=dt.name)
            bpy.ops.object.modifier_apply(modifier=dt.name)
            # one flat UV per triangle: the real body's UV at the nearest point to the triangle centre
            from mathutils.bvhtree import BVHTree
            from mathutils.interpolate import poly_3d_calc
            bvh = BVHTree.FromObject(src, bpy.context.evaluated_depsgraph_get())
            suv = src.data.uv_layers[uvname].data
            tuv = tg.data.uv_layers[uvname].data
            for poly in tg.data.polygons:
                cen = poly.center
                _, _, pi, _ = bvh.find_nearest(cen)
                sp = src.data.polygons[pi]
                vco = [src.data.vertices[vi].co for vi in sp.vertices]
                w = poly_3d_calc(vco, cen)
                uvv = Vector((0, 0))
                for wi, li in zip(w, sp.loop_indices):
                    uvv += wi * suv[li].uv
                for li in poly.loop_indices:
                    tuv[li].uv = uvv
            bpy.data.objects.remove(src)
            o = tg
            t = len(o.data.polygons)
            objs.append(o)
            log('lod part', part, 'to', tris(o))
            continue
        if True:
            dm = o.modifiers.new('diss', 'DECIMATE')
            dm.decimate_type = 'DISSOLVE'
            dm.angle_limit = math.radians(35 if part == 'rifle' else 20)
            bpy.ops.object.modifier_apply(modifier=dm.name)
            bm = bmesh.new()
            bm.from_mesh(o.data)
            bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=0.022 if part == 'rifle' else 0.02)
            bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=1e-5)
            bmesh.ops.triangulate(bm, faces=bm.faces[:])
            bm.to_mesh(o.data)
            bm.free()
            t = len(o.data.polygons)
        md = o.modifiers.new('d', 'DECIMATE')
        md.use_collapse_triangulate = True
        md.ratio = min(1.0, target / t)
        if part == 'rifle':
            # protect both ends along the rifle axis (muzzle, stock) so the silhouette survives
            vs = [v.co for v in o.data.vertices]
            c = sum(vs, Vector()) / len(vs)
            pa = max(vs, key=lambda q: (q - c).length)
            pb = max(vs, key=lambda q: (q - pa).length)
            ax = (pb - pa)
            L2 = ax.length_squared
            g = o.vertex_groups.new(name='keep')
            for v in o.data.vertices:
                tt = (v.co - pa).dot(ax) / L2
                g.add([v.index], 0.02 if (tt < 0.12 or tt > 0.88) else 1.0, 'REPLACE')
            md.vertex_group = 'keep'
        bpy.ops.object.modifier_apply(modifier=md.name)
        if 'keep' in o.vertex_groups:
            o.vertex_groups.remove(o.vertex_groups['keep'])
        if tris(o) > target * 1.15:
            md = o.modifiers.new('d2', 'DECIMATE')
            md.use_collapse_triangulate = True
            md.ratio = target / tris(o)
            bpy.ops.object.modifier_apply(modifier=md.name)
        log('lod part', part, 'from', t, 'to', tris(o))
        objs.append(o)
    select_only(*objs)
    bpy.ops.object.join()
    lod = bpy.context.view_layer.objects.active
    lod.name = 'lod'
    lod.data.name = 'lod'
    select_only(lod)
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
    lod.parent = arm
    m = lod.modifiers.new('Armature', 'ARMATURE')
    m.object = arm
    lod.data.validate()
    log('lod tris', tris(lod))
    return lod


def split_weapon_mesh(ob, kill_group, remove_groups):
    """Remove vertices belonging to kill_group and clean up temporary weapon vertex groups."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    lay = bm.verts.layers.deform.verify()
    ki = ob.vertex_groups[kill_group].index
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v[lay].get(ki, 0.0) > 0.5], context='VERTS')
    bm.to_mesh(ob.data)
    bm.free()
    for gname in remove_groups:
        if gname in ob.vertex_groups:
            ob.vertex_groups.remove(ob.vertex_groups[gname])


def stage_rig(faction, cache, out, clip_filter):
    import ast
    cfg = FACTIONS[faction]
    bpy.ops.wm.open_mainfile(filepath=cache)
    sc = bpy.context.scene
    spec = {k: [Vector(v[0]), Vector(v[1])] for k, v in ast.literal_eval(sc['joints']).items()}
    ob = bpy.data.objects['soldier']
    if faction in ('pl', 'us'):
        export_for_mixamo(ob, os.path.join(HERE, 'out', {'pl': 'polish', 'us': 'us'}[faction] + '_soldier_for_mixamo.fbx'))
    arm = build_armature(spec, rifle_bone=True, launcher_bone=True)
    rt = Retargeter(arm)
    rt.K = rt.G = None
    rt.LK = rt.LG = rt.LC = None
    sc.render.fps = 30
    bpy.context.preferences.edit.keyframe_new_interpolation_type = 'LINEAR'

    table = [c for c in CLIPS if os.path.exists(os.path.join(DL, c[1])) and (not clip_filter or c[0] in clip_filter)]
    hold_entry = [c for c in CLIPS if c[0] == HOLD_CLIP][0]
    table = [hold_entry] + [c for c in table if c[0] != HOLD_CLIP]
    made = {}
    hold_done = False
    skipped = []
    for name, fbx, flags in table:
        src = rt.load_source(os.path.join(DL, fbx))
        ac = src.animation_data.action
        f0, f1 = int(round(ac.frame_range[0])), int(round(ac.frame_range[1]))
        n = f1 - f0 + 1
        if rt.src_rest is None:
            rt.prepare(src)
        step = 1.5 if n > LONG_CLIP else 1.0
        frames = []
        f = float(f0)
        while f < f1 + 1e-6:
            frames.append(f)
            f += step
        if frames[-1] < f1 - 1e-6:
            frames.append(float(f1))
        samples = rt.sample(src, frames, 'strip' in flags)
        if name == HOLD_CLIP and not hold_done:
            pose_mid = samples[len(samples) // 2][0]
            fit_rifle(ob, rt, pose_mid)
            fit_launcher(ob, rt, pose_mid)
            hold_done = True
        if name in FLOOR:
            samples = floor_fix(ob, rt, name, samples)
        out_frames = [1 + (fr - f0) for fr in frames]
        if not clip_filter or name in clip_filter:
            dt = step / 30.0
            keyframe_clip(arm, name, out_frames, samples,
                          rifle_basis(rt, name, samples, dt),
                          launcher_basis(rt, name, samples, dt))
            made[name] = (len(frames), 30.0 / step)
        # clean source
        bpy.data.objects.remove(src)
        for a in list(bpy.data.actions):
            if a.users == 0 and not a.use_fake_user:
                bpy.data.actions.remove(a)
        log('clip', name, 'source frames', n, 'out keys', len(frames))

    # split into rifle soldier ("soldier_<faction>") and anti-tank soldier ("at"), sharing one skin and material
    at = ob.copy()
    at.data = ob.data.copy()
    sc.collection.objects.link(at)
    split_weapon_mesh(ob, 'LAUNCHER', ('RIFLE', 'LAUNCHER', 'Launcher'))
    split_weapon_mesh(at, 'RIFLE', ('RIFLE', 'LAUNCHER', 'Rifle'))
    arm.name = 'Armature'
    ob.name = 'soldier_' + faction
    at.name = 'at'
    at.data.name = 'at'
    for mesh_ob in (ob, at):
        mesh_ob.parent = arm
        m = mesh_ob.modifiers.new('Armature', 'ARMATURE')
        m.object = arm
    lod = make_lod(ob, arm)

    os.makedirs(os.path.dirname(out), exist_ok=True)
    select_only(ob, lod, at, arm)
    kwargs = dict(filepath=out, export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
                  export_image_format='JPEG', export_jpeg_quality=88, export_cameras=False, export_lights=False,
                  export_animations=True, export_animation_mode='NLA_TRACKS', export_force_sampling=False, export_optimize_animation_size=True,
                  export_skins=True, export_morph=False, export_extras=False)
    try:
        bpy.ops.export_scene.gltf(**kwargs)
    except TypeError as e:
        log('export option rejected:', e)
        raise
    compact_animations(out)
    # asset.extras via the shared helper
    import json
    extras = {'title': cfg['title'], 'author': cfg['author'], 'license': 'CC-BY-4.0', 'source': cfg['source'],
              'rifle': RIFLES[FACTION_RIFLE[faction]]['credit'] + ' ' + RIFLES[FACTION_RIFLE[faction]]['url'],
              'launcher': LAUNCHERS[FACTION_LAUNCHER[faction]]['credit'] + ' ' + LAUNCHERS[FACTION_LAUNCHER[faction]]['url'],
              'motion': 'Adobe Mixamo (mixamo.com) animations, retargeted'}
    old = sys.argv
    sys.argv = ['glb_set_extras.py', out, json.dumps(extras)]
    runpy.run_path(os.path.join(HERE, 'glb_set_extras.py'), run_name='__main__')
    sys.argv = old
    log('exported', out, os.path.getsize(out), 'bytes; clips', made)


def main():
    a = sys.argv[sys.argv.index('--') + 1:]
    opt = {'--stage': 'all', '--out': None, '--cache': None, '--clips': ''}
    faction = None
    i = 0
    while i < len(a):
        if a[i] == '--faction':
            faction = a[i + 1]
        else:
            opt[a[i]] = a[i + 1]
        i += 2
    out = opt['--out'] or os.path.join(ROOT, 'public', 'models', 'rts', FACTIONS[faction]['out'])
    cache = opt['--cache'] or os.path.join(HERE, 'out', 'soldier_%s_mesh.blend' % faction)
    clips = [c for c in opt['--clips'].split(',') if c]
    if opt['--stage'] in ('mesh', 'all'):
        stage_mesh(faction, cache)
    if opt['--stage'] in ('rig', 'all'):
        stage_rig(faction, cache, out, clips)


main()
