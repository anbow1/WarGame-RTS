"""The browser's light copy of what tools/godot/brud.py found: godot/wear/*.bin -> public/models/rts/wear/*.bin
   python3 tools/godot/brud_www.py   (after brud.py; needs only Python itself; the strike jets are left out)
   zlib, for every primitive of the file in order: uint32 corners, then one byte a corner = 64 * kind + openness 0..63,
   kind 0 = not to be painted, 1 = window pane, 2 = field paint. Read by src/rts/render/vehicleWear.ts"""
import glob, os, struct, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', '..', 'public', 'models', 'rts', 'wear')
os.makedirs(OUT, exist_ok=True); total = 0
for path in sorted(glob.glob(os.path.join(HERE, '..', '..', 'godot', 'wear', '*.bin'))):
    if os.path.basename(path).startswith('jet_'): continue
    wear = zlib.decompress(open(path, 'rb').read()); at = 0; out = bytearray()
    while at < len(wear):
        corners, tris = struct.unpack_from('<2I', wear, at); at += 8
        free = wear[at:at + corners]; paint = wear[at + corners:at + 2 * corners]; at += 2 * corners + tris
        out += struct.pack('<I', corners) + bytes((p // 127) * 64 + round(f * 63 / 255) for f, p in zip(free, paint))
    data = zlib.compress(bytes(out), 9); total += len(data)
    with open(os.path.join(OUT, os.path.basename(path)), 'wb') as f: f.write(data)
print('%.0f kB' % (total / 1000))
