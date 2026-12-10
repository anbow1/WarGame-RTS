"""Writes a measured per-file `albedo` into the sidecar JSONs so the loader's gain (TARGET_ALBEDO / albedo, 1..2.5)
brings every file to one rendered luminance.

    node tools/paint/lineup.mjs http://localhost:5199/tools/paint/lineup.html <outDir> <tag>
    python -I tools/paint/calibrate.py <outDir>/<tag>_table.json [target=0.09]

Per file: needed gain = current gain * target / measured luminance. Inside 1..2.5 it becomes albedo = 0.22 / gain.
Outside that range the albedo is pinned at the end of the range and the file is listed (repaint it, or use `bright`).
Files whose models.json entry has `bright` are skipped.
"""
import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
MODELS = os.path.join(ROOT, 'public', 'models', 'rts')
TARGET_ALBEDO = 0.22

rows = json.load(open(sys.argv[1]))
target = float(sys.argv[2]) if len(sys.argv) > 2 else 0.09
manifest = json.load(open(os.path.join(MODELS, 'models.json')))

per_file = {}
for r in rows:
    e = manifest.get(r['key'])
    if not e:
        continue
    per_file.setdefault(e['file'], []).append((r, e))

for f, lst in sorted(per_file.items()):
    if any('bright' in e for _, e in lst):
        print(f'{f}: has bright, skipped')
        continue
    lum = sum(r['lum'] for r, _ in lst) / len(lst)
    gain = lst[0][0]['gain']
    need = gain * target / lum
    k = min(2.5, max(1.0, need))
    side = os.path.join(MODELS, f.rsplit('.', 1)[0] + '.json')
    data = json.load(open(side)) if os.path.exists(side) else {}
    data['albedo'] = round(TARGET_ALBEDO / k, 4)
    json.dump(data, open(side, 'w'), indent=1)
    note = '' if abs(k - need) < 1e-9 else f'   OUT OF RANGE: wanted gain {need:.2f}'
    print(f'{f}: lum {lum:.3f} gain {gain:.2f} -> {k:.2f} (albedo {data["albedo"]}){note}')
