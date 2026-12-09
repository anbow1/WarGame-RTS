"""python tools/blender/glb_set_extras.py <file.glb> <json-extras> : write asset.extras into a GLB."""
import json, struct, sys
p, extras = sys.argv[1], json.loads(sys.argv[2])
b = open(p, 'rb').read()
jl, _ = struct.unpack('<II', b[12:20])
j = json.loads(b[20:20 + jl])
rest = b[20 + jl:]
j.setdefault('asset', {})['extras'] = extras
js = json.dumps(j, separators=(',', ':')).encode()
js += b' ' * (-len(js) % 4)
out = b[:8] + struct.pack('<I', 12 + 8 + len(js) + len(rest)) + struct.pack('<II', len(js), 0x4E4F534A) + js + rest
open(p, 'wb').write(out)
