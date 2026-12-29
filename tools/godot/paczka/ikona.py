#!/usr/bin/env python3
"""Puts a PNG of at most 256 x 256 into a Windows icon.   ikona.py in.png out.ico"""
import struct, sys
png = open(sys.argv[1], 'rb').read()
w, h = struct.unpack('>II', png[16:24])
assert max(w, h) <= 256, 'the picture is too big for an icon'
open(sys.argv[2], 'wb').write(struct.pack('<HHH', 0, 1, 1) + struct.pack('<BBBBHHII', w % 256, h % 256, 0, 0, 1, 32, len(png), 22) + png)
