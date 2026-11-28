#!/usr/bin/env python3
"""Writes fixture/Tiny.Pack.1.0.0.nupkg: a NuGet package as `dotnet pack` lays one out (nuspec at the root, the OPC
parts, content files in two folders). Run once: `python3 fixture/make.py` (the package is committed; the times are
fixed so that it comes out the same every time)."""
import math
import os
import struct
import zipfile
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
WHEN = (2026, 11, 28, 0, 0, 0)


def png_checker(size=8):
    rows = b"".join(b"\0" + b"".join(bytes([0xE8 if (x + y) % 2 else 0x30] * 3) for x in range(size)) for y in range(size))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    header = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")


def wav_beep():
    samples = bytes(128 + round(60 * math.sin(2 * math.pi * 440 * i / 8000)) for i in range(800))
    return (b"RIFF" + struct.pack("<I", 36 + len(samples)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 8000, 1, 8)
            + b"data" + struct.pack("<I", len(samples)) + samples)


NUSPEC = """<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">
  <metadata>
    <id>Tiny.Pack</id>
    <version>1.0.0</version>
    <authors>A&amp;GPU examples</authors>
    <license type="expression">CC0-1.0</license>
    <description>A tiny asset pack for the nupkg source's tests.</description>
  </metadata>
</package>
"""
CONTENT_TYPES = """<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" /><Default Extension="nuspec" ContentType="application/octet" /><Default Extension="png" ContentType="application/octet" /><Default Extension="wav" ContentType="application/octet" /><Default Extension="txt" ContentType="application/octet" /></Types>
"""
RELS = """<?xml version="1.0" encoding="utf-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.microsoft.com/packaging/2010/07/manifest" Target="/Tiny.Pack.nuspec" Id="R1" /></Relationships>
"""

FILES = [
    ("_rels/.rels", RELS.encode()),
    ("Tiny.Pack.nuspec", NUSPEC.encode()),
    ("content/textures/checker.png", png_checker()),
    ("content/textures/checker-fine.png", png_checker(16)),
    ("content/sounds/beep.wav", wav_beep()),
    ("content/readme.txt", b"Tiny.Pack: a checker texture and a beep.\n"),
    ("[Content_Types].xml", CONTENT_TYPES.encode()),
]

target = os.path.join(HERE, "Tiny.Pack.1.0.0.nupkg")
with zipfile.ZipFile(target + ".tmp", "w", zipfile.ZIP_DEFLATED) as package:
    for name, data in FILES:
        info = zipfile.ZipInfo(name, WHEN)
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o644 << 16
        package.writestr(info, data)
os.replace(target + ".tmp", target)
print("wrote %s (%d files)" % (target, len(FILES)))
