#!/usr/bin/env python3
"""Cuts the battle sounds in public/sounds from recordings of the FSD50K collection.

Usage: python3 make_sounds.py <folder with the clips as <freesound id>.wav> [<output folder>]
The clips are at huggingface.co/datasets/Fhrozen/FSD50k (clips/dev). Only CC0 and CC BY recordings
are used; authors and licences are in public/sounds/CREDITS.md. Needs numpy and ffmpeg.
"""
import os
import subprocess
import sys

import numpy as np

SR = 32000
# a loop is written with this much of itself repeated at both ends (s): the game loops inside it,
# so the silence an MP3 encoder adds is never heard (LOOP_PAD_S in src/rts/render/soundBank.ts)
PAD = 0.15


def load(src: str, clip: str) -> np.ndarray:
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', os.path.join(src, clip + '.wav'), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def band(x: np.ndarray, lo: float, hi: float) -> np.ndarray:
    f = np.fft.rfftfreq(len(x), 1 / SR)
    g = np.ones_like(f)
    if lo > 0:
        g *= 1 / np.sqrt(1 + (lo / np.maximum(f, 1e-3)) ** 6)
    if hi > 0:
        g *= 1 / np.sqrt(1 + (f / hi) ** 6)
    return np.fft.irfft(np.fft.rfft(x) * g, len(x))


def piece(src, clip, a, b, rate=1.0, lo=25, hi=0, out=0.25, fade_in=0.002) -> np.ndarray:
    x = load(src, clip)
    x = x[int(a * SR):int(b * SR)]
    if rate != 1.0:
        n = int(len(x) / rate)
        x = np.interp(np.arange(n) * rate, np.arange(len(x)), x)
    x = band(x, lo, hi)
    k = max(1, int(fade_in * SR))
    x[:k] *= np.linspace(0, 1, k)
    k = min(len(x), int(out * SR))
    x[-k:] *= np.cos(np.linspace(0, np.pi / 2, k)) ** 2
    return x


def level(x: np.ndarray, db: float) -> np.ndarray:
    """Brings the loudest 50 ms to `db` and rounds off the peaks that stick out."""
    w = SR // 20
    n = max(1, len(x) // w)
    rms = np.sqrt((x[:n * w].reshape(n, -1) ** 2).mean(1).max()) if len(x) >= w else np.sqrt((x ** 2).mean())
    x = x * (10 ** (db / 20) / max(rms, 1e-6))
    return np.where(np.abs(x) < 0.7, x, np.sign(x) * (0.7 + 0.28 * np.tanh((np.abs(x) - 0.7) / 0.28)))


def mix(*parts) -> np.ndarray:
    out = np.zeros(max(int(at * SR) + len(x) for x, _, at in parts))
    for x, g, at in parts:
        i = int(at * SR)
        out[i:i + len(x)] += x * g
    return out


def loop(x: np.ndarray, cross=0.4) -> np.ndarray:
    k = int(cross * SR)
    t = np.linspace(0, np.pi / 2, k)
    body = x[:-k].copy()
    body[:k] = body[:k] * np.sin(t) + x[-k:] * np.cos(t)
    p = int(PAD * SR)
    return np.concatenate([body[-p:], body, body[:p]])


def write(folder, name, x, kbps):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-map_metadata', '-1',
                    '-c:a', 'libmp3lame', '-b:a', f'{kbps}k', os.path.join(folder, name + '.mp3')],
                   input=x.astype(np.float32).tobytes(), check=True)


def main():
    src = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '../../public/sounds')
    os.makedirs(out, exist_ok=True)
    c = lambda clip, a, b, **k: piece(src, clip, a, b, **k)
    low = c('212594', 0.0, 1.6, hi=160, out=0.9)
    low /= np.abs(low).max()
    unit = lambda x: x / np.abs(x).max()
    shots = {
        # tank guns, with the ground's thump under the crack
        'gun1': (mix((unit(c('67527', 0, 2.4, out=0.9)), 1, 0), (low, 0.5, 0)), -9),
        'gun2': (mix((unit(c('187767', 0.14, 2.5, out=0.9)), 1, 0), (low, 0.5, 0)), -9),
        'gun3': (mix((unit(c('67524', 0, 2.2, out=0.9)), 1, 0), (low, 0.5, 0)), -9),
        'howitzer1': (mix((unit(c('239137', 5.1, 6.9, out=0.6)), 1, 0), (low, 0.6, 0)), -8),
        'howitzer2': (mix((unit(c('239137', 3.07, 5.0, out=0.6)), 1, 0), (low, 0.6, 0)), -8),
        'mortar1': (c('426161', 0.02, 1.6, out=0.6), -11),
        'mortar2': (c('426162', 0, 1.4, out=0.6), -11),
        'cannon1': (c('162258', 0, 0.8, out=0.4), -11),
        'cannon2': (c('67580', 3.02, 3.32, out=0.2), -11),
        'cannon3': (c('67581', 3.35, 3.7, out=0.25), -11),
        'aagun1': (c('67561', 1.87, 2.0, out=0.09), -12),
        'mg1': (c('67571', 0, 0.46, out=0.12), -14),
        'mg2': (c('67572', 0, 0.4, out=0.12), -14),
        'mg3': (c('67582', 0, 0.72, out=0.2), -14),
        'mg4': (c('417686', 0.49, 2.3, out=0.7), -14),
        'rifle1': (c('161969', 0, 1.85, out=0.3), -14),
        'rifle2': (c('67593', 0, 1.45, out=0.25), -14),
        'rifle3': (c('67593', 3.72, 5.55, out=0.4), -14),
        'hmg1': (c('160355', 0.6, 2.5, out=0.4), -13),
        'hmg2': (c('239138', 1.13, 2.4, out=0.5), -13),
        'rocket1': (mix((unit(c('426162', 0, 0.6, out=0.4, hi=900)), 0.7, 0), (unit(c('276291', 6.6, 8.6, out=1.7, fade_in=0.04)), 1, 0.01)), -13),
        'rocket2': (mix((unit(c('81455', 0, 0.5, out=0.3)), 0.7, 0), (unit(c('238955', 0.3, 2.3, out=1.2)), 1, 0.01)), -13),
        'blast1': (c('426164', 0, 1.5, out=0.5), -12),
        'blast2': (c('426163', 0.02, 1.8, out=0.6), -12),
        'blast3': (c('426167', 0.0, 1.8, out=0.6), -12),
        'shell1': (mix((unit(c('174281', 0.04, 1.9, out=0.8)), 1, 0), (low, 0.6, 0)), -9),
        'shell2': (mix((unit(c('182431', 0, 1.6, out=0.8)), 1, 0), (low, 0.4, 0)), -9),
        'shell3': (mix((unit(c('162265', 0, 1.8, out=0.7)), 1, 0), (low, 0.5, 0)), -9),
        'bomb1': (c('182797', 0.5, 4.9, out=2.0), -7),
        'wreck1': (mix((unit(c('189778', 4.1, 6.6, out=1.0)), 1, 0), (low, 0.7, 0)), -9),
        'wreck2': (mix((unit(c('162261', 0, 2.3, out=0.8)), 1, 0), (low, 0.5, 0)), -9),
        # hammer on armour plate, slowed down
        'clang1': (mix((unit(c('386113', 0, 0.35, rate=0.62, out=0.4)), 1, 0), (unit(c('67470', 0, 0.8, out=0.5)), 0.6, 0)), -15),
        'clang2': (mix((unit(c('386119', 0, 0.5, rate=0.7, out=0.5)), 1, 0), (unit(c('67470', 0, 0.8, out=0.5)), 0.6, 0)), -15),
        # a house coming down: a blast with debris, then toy bricks played at a third of the speed
        'collapse1': (mix((unit(c('390182', 0, 1.6, out=1.0)), 0.8, 0), *[(unit(c('398507', 0.08, 0.5, rate=r, hi=1800, out=0.5)), g, t)
                          for r, g, t in ((0.34, 0.6, 0.25), (0.28, 0.7, 0.6), (0.38, 0.55, 1.05), (0.3, 0.5, 1.5), (0.42, 0.35, 2.1))]), -12),
        'jet1': (c('189644', 0, 5.7, out=1.6, fade_in=0.5), -10),
        'jet2': (c('431473', 2.6, 8.7, out=1.8, fade_in=0.8), -10),
        'thunder1': (c('394071', 1.9, 6.5, out=2.0), -12),
        'thunder2': (c('414064', 0.7, 5.6, out=2.0, lo=30), -13),
    }
    loops = {
        'tank': (c('187676', 0.1, 4.7, out=0.0001), -16),
        'truck': (c('54909', 0.3, 4.2, out=0.0001), -18),
        'heli': (c('184412', 0.1, 4.6, out=0.0001), -13),
        'fire': (c('400409', 7.6, 12.2, lo=90, out=0.0001), -22),
        'rain': (c('323427', 0.5, 5.5, lo=120, out=0.0001), -20),
        'wind': (c('162252', 1, 7.5, lo=40, out=0.0001), -20),
        'birds': (c('427085', 2.5, 9.5, lo=900, out=0.0001), -26),
        'crickets': (c('195617', 1, 5.5, lo=1500, out=0.0001), -28),
    }
    voices = {'roger1': '67656', 'roger2': '67655', 'roger3': '67662', 'positive1': '67651', 'engaging1': '67644', 'wounded1': '67639', 'standby1': '67665'}
    total = 0.0
    for name, (x, db) in shots.items():
        write(out, name, level(x, db), 64)
        total += len(x) / SR
    for name, (x, db) in loops.items():
        write(out, name, level(loop(x), db), 56)
        total += len(x) / SR
    for name, clip in voices.items():
        x = load(src, clip)
        write(out, 'us_' + name, level(piece(src, clip, 0, len(x) / SR, lo=250, out=0.05), -14), 48)
        total += len(x) / SR
    size = sum(os.path.getsize(os.path.join(out, f)) for f in os.listdir(out) if f.endswith('.mp3'))
    print(f'{len(shots) + len(loops) + len(voices)} files, {total:.0f} s, {size / 1024:.0f} kB')


main()
