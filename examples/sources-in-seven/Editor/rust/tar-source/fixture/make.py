#!/usr/bin/env python3
"""Writes fixture/pack.tar: files of four types in three folders, among them config/settings.toml (the Python
toml-importer's end-to-end test imports it through this source). Run once: `python3 fixture/make.py` (the archive is
committed; times and owners are fixed so that it comes out the same every time)."""
import io
import math
import os
import struct
import tarfile
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))


def png(size, light, dark):
    rows = b"".join(b"\0" + b"".join(bytes(light if (x // 2 + y // 2) % 2 else dark) for x in range(size)) for y in range(size))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))


def wav():
    samples = bytes(128 + round(50 * math.sin(2 * math.pi * 330 * i / 8000)) for i in range(800))
    return (b"RIFF" + struct.pack("<I", 36 + len(samples)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 8000, 1, 8)
            + b"data" + struct.pack("<I", len(samples)) + samples)


SETTINGS = b'''# game settings, imported to JSON by the toml-importer
title = "Frontier"
max_players = 8

[spawn]
position = [0.0, 1.5, -4.0]
weapons = ["axe", "bow"]
'''

FILES = [
    ("config/settings.toml", SETTINGS),
    ("textures/wood.png", png(8, (150, 100, 50), (110, 70, 30))),
    ("textures/stone.png", png(8, (140, 140, 140), (90, 90, 95))),
    ("sounds/hit.wav", wav()),
    ("readme.txt", b"A tiny pack for the tar source: two textures, a sound, a settings file.\n"),
]

target = os.path.join(HERE, "pack.tar")
with tarfile.open(target + ".tmp", "w", format=tarfile.USTAR_FORMAT) as archive:
    for name, data in FILES:
        info = tarfile.TarInfo(name)
        info.size, info.mtime, info.mode, info.uid, info.gid, info.uname, info.gname = len(data), 1795824000, 0o644, 0, 0, "", ""
        archive.addfile(info, io.BytesIO(data))
os.replace(target + ".tmp", target)
print("wrote %s (%d files)" % (target, len(FILES)))
