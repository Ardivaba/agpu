#!/usr/bin/env python3
"""Writes fixture/pack.zip: a model with its material library, two textures, a sound and a readme, in three folders.
Run once: `python3 fixture/make.py` (the archive is committed; the times are fixed so it comes out the same)."""
import math
import os
import struct
import zipfile
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
WHEN = (2026, 11, 28, 0, 0, 0)


def png(size, light, dark):
    rows = b"".join(b"\0" + b"".join(bytes(light if (x // 2 + y // 2) % 2 else dark) for x in range(size)) for y in range(size))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))


def wav():
    samples = bytes(128 + round(50 * math.sin(2 * math.pi * 550 * i / 8000)) for i in range(800))
    return (b"RIFF" + struct.pack("<I", 36 + len(samples)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 8000, 1, 8)
            + b"data" + struct.pack("<I", len(samples)) + samples)


CRATE = b"""# a unit cube
mtllib crate.mtl
v -0.5 -0.5 -0.5\nv 0.5 -0.5 -0.5\nv 0.5 0.5 -0.5\nv -0.5 0.5 -0.5
v -0.5 -0.5 0.5\nv 0.5 -0.5 0.5\nv 0.5 0.5 0.5\nv -0.5 0.5 0.5
usemtl wood
f 1 2 3 4\nf 5 8 7 6\nf 1 5 6 2\nf 2 6 7 3\nf 3 7 8 4\nf 5 1 4 8
"""
MTL = b"newmtl wood\nKd 0.6 0.4 0.2\nmap_Kd ../textures/wood.png\n"

FILES = [
    ("models/crate.obj", CRATE),
    ("models/crate.mtl", MTL),
    ("textures/wood.png", png(8, (150, 100, 50), (110, 70, 30))),
    ("textures/stone.png", png(8, (140, 140, 140), (90, 90, 95))),
    ("sounds/thud.wav", wav()),
    ("readme.txt", b"A tiny pack for the zip source: a crate with its material, two textures, a sound.\n"),
]

target = os.path.join(HERE, "pack.zip")
with zipfile.ZipFile(target + ".tmp", "w", zipfile.ZIP_DEFLATED) as archive:
    for name, data in FILES:
        info = zipfile.ZipInfo(name, WHEN)
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o644 << 16
        archive.writestr(info, data)
os.replace(target + ".tmp", target)
print("wrote %s (%d files)" % (target, len(FILES)))
