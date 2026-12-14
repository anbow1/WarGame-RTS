"""Per-model overrides for tag.py (everything not listed here is fully automatic).

ramps: list of dict(select=<fn(pos, tri, lab) -> vertex mask>, hinge=<fn(pos, mask) -> (y, z)>, angle=<rad>)
"""
import math
import numpy as np
from animlib import island_stats

# mbt_k2, ifv_borsuk, art_krab use the baked non-tiling polish_camo atlas rather than a repeating track strip
TR = 'mbt_west mbt_east ifv_west ifv_east art_msta art_paladin art_chosta'.split()
CFG = {n: {'tracks': True} for n in TR}


def box_ramp(lo, hi, maxw=9.0):
    """Ramp = every triangle island whose bbox centre lies in [lo, hi] (x,y,z) and is at most maxw wide in x.
    Hinge = lowest edge of the biggest such island (axis local X); opens until the free edge touches the ground."""
    lo = np.array(lo); hi = np.array(hi)

    def select(pos, tri, lab):
        ids = []
        for s in island_stats(pos, tri, lab):
            c = (s['lo'] + s['hi']) / 2
            if np.all(c >= lo) and np.all(c <= hi) and (s['hi'][0] - s['lo'][0]) <= maxw:
                ids.append(s['id'])
        return np.isin(lab, ids)

    def build(pos, tri, lab):
        m = select(pos, tri, lab)
        P = pos[m]
        y0 = P[:, 1].min()
        z0 = P[P[:, 1] < y0 + 0.05][:, 2].mean()
        length = np.hypot(P[:, 1].max() - y0, 0.0) or 1.0
        ang = math.pi / 2 + math.asin(min(0.95, y0 / length))
        return m, (float(y0), float(z0)), float(ang)
    return build


for n, args in {
    'apc_stryker': ((-0.75, 0.7, 2.9), (0.75, 2.0, 3.35)),
    'mortar_stryker': ((-0.75, 0.7, 2.9), (0.75, 2.0, 3.35)),
    'ifv_west': ((-0.8, 0.5, 2.7), (0.8, 2.2, 3.2)),
    'ifv_borsuk': ((-0.65, 0.6, 2.9), (0.65, 1.95, 3.5), 1.3),
}.items():
    CFG.setdefault(n, {})['ramp'] = box_ramp(*args)

# false positives found while checking the debug renders
CFG.setdefault('mlrs_homar', {})['drop_wheels'] = [(0.78, -0.70, None)]    # box-shaped equipment on the left side
CFG.setdefault('aa_narew', {})['drop_wheels'] = [(0.89, -3.15, None)]      # round plate near the cab, x 0.14..0.78
