#!/usr/bin/env python3
"""Reads the Mixamo movements for ludzie.py: python (with bpy) tools/anim/ruchy.py <folder with the unpacked packs> <downloads>/ruchy.npz

For every clip and moment: how far each bone is turned from the T-pose (in the world, y up, the man facing
+z) and where the hips are, as a part of their height. The files themselves are not kept in the repository.
"""
import glob
import os
import sys

import bpy
import numpy as np

A, B, C = 'Rifle_8-Way_Locomotion_Pack/', 'Basic_Shooter_Pack/', 'Shooter_Pack/'
KIERUNKI = {'f': 'forward', 'fl': 'forward left', 'l': 'left', 'bl': 'backward left', 'b': 'backward', 'br': 'backward right', 'r': 'right', 'fr': 'forward right'}
RUCHY = {**{f'walk_{k}': f'{A}walk {v}' for k, v in KIERUNKI.items()}, **{f'creep_{k}': f'{A}walk crouching {v}' for k, v in KIERUNKI.items()},
         'walk_2': B + 'walking', 'run_f': A + 'run forward', 'idle_2': A + 'idle', 'aim_2': A + 'idle aiming', 'crouch_idle_2': A + 'idle crouching', 'crouch_idle_3': A + 'idle crouching aiming',
         'turn_l': A + 'turn 90 left', 'turn_r': A + 'turn 90 right', 'crouch_turn_l': A + 'crouching turn 90 left', 'crouch_turn_r': A + 'crouching turn 90 right',
         'die_front': A + 'death from the front', 'die_back': A + 'death from the back', 'die_right': A + 'death from right', 'die_head': A + 'death from front headshot', 'die_behead': A + 'death from back headshot',
         'die_crouch': A + 'death crouching headshot front', 'die_walk': C + 'walking to dying', 'reload_2': B + 'reloading', 'hit': B + 'hit reaction'}
Z = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0.]])  # Blender's axes -> y up, facing +z

if __name__ == '__main__':
    out = {}
    for n, f in RUCHY.items():
        bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.fbx(filepath=os.path.join(sys.argv[1], f + '.fbx'))
        a = next(o for o in bpy.data.objects if o.type == 'ARMATURE'); s = bpy.context.scene; p, k = (int(x) for x in a.animation_data.action.frame_range); O = np.array(a.matrix_world.to_3x3().normalized()); skala = a.matrix_world.to_scale()[0]
        kosci = [b.name.split(':')[-1] for b in a.pose.bones if 'Hand' not in b.name or b.name.endswith('Hand')]; pb = {b.name.split(':')[-1]: b for b in a.pose.bones}; zero = {b: Z @ O @ np.array(pb[b].bone.matrix_local.to_3x3().normalized()) for b in kosci}
        wys = (Z @ O @ np.array(pb['Hips'].bone.matrix_local.translation))[1] * skala; R, H = [], []
        for t in range(p, k + 1):
            s.frame_set(t); R.append([Z @ O @ np.array(pb[b].matrix.to_3x3().normalized()) @ zero[b].T for b in kosci]); H.append(Z @ np.array(a.matrix_world @ pb['Hips'].matrix.translation) / wys)
        out[n + '/r'] = np.array(R, 'f4'); out[n + '/h'] = np.array(H, 'f4'); out[n + '/k'] = np.array(kosci); print(n, len(R), 'hips', np.round(H[0], 2), np.round(H[-1], 2), round(float(wys), 3), flush=True)
    np.savez_compressed(sys.argv[2], **out)
