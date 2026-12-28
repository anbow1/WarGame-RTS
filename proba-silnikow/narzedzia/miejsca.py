"""Where each tree, bush and fern stands: dane/las/miejsca.npz + dane/drzewa_*.f32 -> {name: (places n x 3, bases n x 3 x 3 (columns), colours n x 3)}, forest picture."""
import os
import numpy as np

DANE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'dane'); NPZ = os.path.join(DANE, 'las', 'miejsca.npz'); RZEDY = ('swierk1', 'swierk2', 'brzoza')


def drzewa(): return np.concatenate([np.fromfile(os.path.join(DANE, 'drzewa_%s.f32' % n), '<f4').reshape(-1, 9) for n in RZEDY])


def ustaw(d, mlody):
    """The same sums as in godot/las.gd (zbuduj)."""
    h = np.mod(d[:, 0].astype('f8') * 12.9898 + d[:, 2].astype('f8') * 78.233, 1.0); s = np.where(mlody, 1.7 + h * 0.6, 1.0); sx = d[:, 4] * s; c, q = np.cos(d[:, 3]), np.sin(d[:, 3]); B = np.zeros((len(d), 3, 3))
    B[:, 0, 0] = c * sx; B[:, 2, 0] = -q * sx; B[:, 1, 1] = d[:, 5] * s; B[:, 0, 2] = q * sx; B[:, 2, 2] = c * sx; j = (0.86 + h * 0.28)[:, None]
    return d[:, :3].astype('f8'), B, j * d[:, 6:9] / [1.38, 1.36, 1.1]


def wczytaj():
    z = np.load(NPZ); nazwy = [str(n) for n in z['nazwy']]; d = drzewa(); g = z['gatunek']; w = {}
    for i, n in enumerate(nazwy):
        P, B, K = ustaw(d[g == i], n == 'mlody')
        if n + '_p' in z: m = z[n + '_m'].astype('f8'); P = np.concatenate([P, z[n + '_p']]); B = np.concatenate([B, m[:, :9].reshape(-1, 3, 3).transpose(0, 2, 1)]); K = np.concatenate([K, m[:, 9:]])
        w[n] = (P, B, K)
    return w, z['maska']
