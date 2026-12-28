#!/usr/bin/env python3
"""Downloads the originals for the forest from Poly Haven (CC0), about 2 GB.
  python3 pobierz-las.py <folder for models> <folder for ground photos>
"""
import hashlib, json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
MODELE, ZIEMIA = sys.argv[1:3]
MASKI = {'fir_tree_01': ('twig_alpha', 'fir_tree_01_twig'), 'pine_tree_01': ('twig_alpha', 'pine_tree_01_twig'), 'tree_small_02': ('leaves_alpha', 'tree_small_02_leaves'), 'jacaranda_tree': ('leaves_alpha', 'jacaranda_tree_leaves'), 'fir_sapling_medium': ('twigs_alpha', 'fir_sapling_medium_twigs'), 'island_tree_01': ('leaves_alpha', 'island_tree_01_leaves'), 'island_tree_02': ('leaves_alpha', 'island_tree_02_leaves'), 'fern_02': ('Alpha', 'fern_02'), 'shrub_02': ('Alpha', 'shrub_02'), 'grass_medium_01': ('Alpha', 'grass_medium_01'), 'grass_medium_02': ('Alpha', 'grass_medium_02'), 'tree_stump_01': None, 'dead_tree_trunk': None, 'boulder_01': None}


def plik(p, f):
    ok = lambda: os.path.exists(p) and hashlib.md5(open(p, 'rb').read()).hexdigest() == f['md5']
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if not ok(): subprocess.run(['curl', '-sSL', '--retry', '3', '-o', p, f['url']], check=True)
    if not ok(): raise SystemExit('bad checksum ' + p)


def spis(k): return json.loads(subprocess.run(['curl', '-s', 'https://api.polyhaven.com/files/' + k], capture_output=True, text=True, check=True).stdout)


def model(k):
    d = spis(k); f = d['gltf']['1k']['gltf']; b = os.path.join(MODELE, k); plik(f'{b}/{k}.gltf', f)
    for p, i in f['include'].items():
        assert '..' not in p; plik(f'{b}/{p}', i)
    if MASKI[k]: m = d[MASKI[k][0]]['1k']; plik(f'{b}/textures/{MASKI[k][1]}_ALFA.png', m['png'])
    print(k, flush=True)


with ThreadPoolExecutor(5) as e: list(e.map(model, MASKI))
for k in ('forrest_ground_01', 'forrest_ground_03'):
    d = spis(k)
    for m in ('Diffuse', 'nor_gl'): plik(f'{ZIEMIA}/{k}_{m}.jpg', d[m]['2k']['jpg'])
