#!/usr/bin/env python3
"""Asks the Godot project where each tree, bush and fern stands and keeps it in dane/las/miejsca.npz,
so that the forest is the same in every engine. Usage: zapisz-miejsca.py path/to/godot"""
import os, struct, subprocess, sys, tempfile
import numpy as np
import miejsca

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
with tempfile.TemporaryDirectory() as t:
    p = os.path.join(t, 'miejsca.bin'); subprocess.run([sys.argv[1], '--headless', '--path', os.path.join(ROOT, 'godot'), '--', '--miejsca=' + p, '--cicho'], check=True, timeout=300); b = open(p, 'rb').read()
o = 4; surowe = {}
for _ in range(struct.unpack_from('<I', b)[0]):
    n = struct.unpack_from('<I', b, o)[0]; nazwa = b[o + 4:o + 4 + n].decode(); o += 4 + n; ile = struct.unpack_from('<I', b, o)[0]; o += 4; surowe[nazwa] = np.frombuffer(b, '<f4', ile * 15, o).reshape(-1, 15); o += ile * 60
assert o + 512 * 512 == len(b); w = {'maska': np.frombuffer(b, 'u1', 512 * 512, o).reshape(512, 512), 'nazwy': np.array(list(surowe))}
# the game's trees are known already: only their kind is written down; the rest goes in whole
d = miejsca.drzewa(); nr = {(x.tobytes(), z.tobytes()): i for i, (x, z) in enumerate(d[:, [0, 2]])}; assert len(nr) == len(d); g = np.full(len(d), 255, 'u1')
for i, (n, a) in enumerate(surowe.items()):
    q = np.array([nr.get((x.tobytes(), z.tobytes()), -1) for x, z in a[:, [0, 2]]], int); g[q[q >= 0]] = i; r = a[q < 0]
    if len(r): w[n + '_p'] = r[:, :3]; w[n + '_m'] = r[:, 3:].astype('<f2')
assert g.max() < 255; w['gatunek'] = g; np.savez_compressed(miejsca.NPZ, **w)
# read back and compared with what Godot said
kl = lambda a: a[np.lexsort((a[:, 2], a[:, 0]))]
for n, (P, B, K) in miejsca.wczytaj()[0].items():
    e = np.abs(kl(np.concatenate([P, B.transpose(0, 2, 1).reshape(-1, 9), K], 1)) - kl(surowe[n].astype('f8'))).max(); print(n, len(P), 'różnica %.4f' % e); assert e < 0.01
print(os.path.getsize(miejsca.NPZ) // 1024, 'KB')
