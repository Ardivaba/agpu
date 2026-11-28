#!/usr/bin/env python3
"""Writes fixture/tiny-assets-1.0.0.jar: a Java archive with a manifest (title, version, licence), a class file (left
out by the source) and resources in two folders. Run once: `python3 fixture/make.py` (the archive is committed; the
times are fixed so that it comes out the same every time)."""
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
    samples = bytes(128 + round(50 * math.sin(2 * math.pi * 660 * i / 8000)) for i in range(800))
    return (b"RIFF" + struct.pack("<I", 36 + len(samples)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 8000, 1, 8)
            + b"data" + struct.pack("<I", len(samples)) + samples)


MANIFEST = (b"Manifest-Version: 1.0\r\nImplementation-Title: tiny-assets\r\nImplementation-Version: 1.0.0\r\n"
            b"Bundle-License: CC0-1.0\r\nCreated-By: A&GPU examples\r\n\r\n")

FILES = [
    ("META-INF/MANIFEST.MF", MANIFEST),
    ("dev/example/Tiny.class", b"\xca\xfe\xba\xbe\x00\x00\x00\x41"),
    ("assets/textures/wood.png", png(8, (150, 100, 50), (110, 70, 30))),
    ("assets/textures/stone.png", png(8, (140, 140, 140), (90, 90, 95))),
    ("assets/sounds/ding.wav", wav()),
    ("assets/readme.txt", b"tiny-assets: two textures and a sound, packed as a Java archive.\n"),
]

target = os.path.join(HERE, "tiny-assets-1.0.0.jar")
with zipfile.ZipFile(target + ".tmp", "w", zipfile.ZIP_DEFLATED) as jar:
    for name, data in FILES:
        info = zipfile.ZipInfo(name, WHEN)
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o644 << 16
        jar.writestr(info, data)
os.replace(target + ".tmp", target)
print("wrote %s (%d files)" % (target, len(FILES)))
