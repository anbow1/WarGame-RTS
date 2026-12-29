#!/usr/bin/env python3
"""Makes godot/clouds.bin, the noise clouds are cut from (sky.gdshader): a cube of 96 cells that repeats
in every direction, two bytes a cell, gzip. First the billows, then the frayed edges.
    python3 tools/godot/chmury.py        needs numpy and scipy; the result is kept in git
"""
import gzip
import numpy as np
from scipy.spatial import cKDTree

N = 96
rng = np.random.default_rng(7)
axis = (np.arange(N) + 0.5) / N
P = np.stack(np.meshgrid(axis, axis, axis, indexing="ij"), -1).reshape(-1, 3)


def cells(n):
    """1 at one of n^3 scattered points, 0 far from all: round heads of cloud."""
    q = (np.stack(np.meshgrid(*[np.arange(n)] * 3, indexing="ij"), -1).reshape(-1, 3) + rng.random((n**3, 3))) / n
    d, _ = cKDTree(q % 1.0, boxsize=1.0).query(P)
    return 1 - np.clip(d * n / 1.1, 0, 1).reshape(N, N, N)


def smooth(n):
    """gradient noise with n cells a side"""
    g = rng.normal(size=(n, n, n, 3))
    g /= np.linalg.norm(g, axis=-1, keepdims=True)
    x = P * n
    i = np.floor(x).astype(int)
    f = x - i
    w = f * f * f * (f * (f * 6 - 15) + 10)
    out = np.zeros(len(P))
    for c in np.ndindex(2, 2, 2):
        c = np.array(c)
        k = (i + c) % n
        out += np.einsum("ij,ij->i", g[k[:, 0], k[:, 1], k[:, 2]], f - c) * np.prod(np.where(c, w, 1 - w), 1)
    return out.reshape(N, N, N)


def level(a):
    lo, hi = np.percentile(a, [0.5, 99.5])
    return np.clip((a - lo) / (hi - lo), 0, 1)


soft = level(smooth(4) + smooth(8) * 0.5 + smooth(16) * 0.25 + smooth(32) * 0.12)
heads = cells(4) * 0.625 + cells(8) * 0.25 + cells(16) * 0.125
fray = cells(12) * 0.6 + cells(24) * 0.4
billows = level(soft * 0.55 + level(heads) * 0.45)
both = np.stack([billows, level(fray)], -1)
raw = (both * 255 + 0.5).astype(np.uint8).tobytes()
open("godot/clouds.bin", "wb").write(gzip.compress(raw, 9, mtime=0))
print(len(raw), "->", len(gzip.compress(raw, 9, mtime=0)))
