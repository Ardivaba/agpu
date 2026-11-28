#!/usr/bin/env python3
"""Builds the test package of this library, `Editor/python/unitypackage/fixture/demo.unitypackage`, from content made
here (CC0) plus two FBX files of agpu-importers-common's own fixture (also ours): python3 tests/make_fixture.py

A .unitypackage is a gzip tar of folders named by GUID, each with `pathname`, `asset`, `asset.meta` and sometimes
`preview.png`. GUIDs here are the MD5 of the asset's path, so the package is the same on every build.
Also writes fixture/raw/ (the loose files of a few assets, for importer conformance). Standard library only.
"""
import gzip
import hashlib
import io
import math
import os
import struct
import tarfile
import wave
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "Editor", "python", "unitypackage", "fixture")
COMMON = os.path.join(HERE, "..", "..", "agpu-importers-common", "Editor", "python", "common-importers", "fixture")


def guid(path):
    return hashlib.md5(path.encode()).hexdigest()


def png(width, height, pixel):
    rows = b"".join(b"\0" + bytes(c for x in range(width) for c in pixel(x, y)) for y in range(height))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))


def beep():
    data = io.BytesIO()
    with wave.open(data, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(22050)
        w.writeframes(b"".join(struct.pack("<h", int(9000 * math.sin(2 * math.pi * 660 * i / 22050))) for i in range(4410)))
    return data.getvalue()


A = "Assets/Demo/"
WOOD, WOOD_N, GLOW = guid(A + "Textures/wood.png"), guid(A + "Textures/wood_n.png"), guid(A + "Textures/glow.png")
CRATE, WORM = guid(A + "Models/crate.fbx"), guid(A + "Models/worm.fbx")
M_WOOD, M_GLASS, M_GLOW = guid(A + "Materials/Wood.mat"), guid(A + "Materials/Glass.mat"), guid(A + "Materials/Glow.mat")
SHADER = guid(A + "Shaders/Custom.shadergraph")

HEAD = "%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n"


def material(name, shader, textures, floats, colors, keywords=""):
    lines = [HEAD + "--- !u!21 &2100000", "Material:", "  serializedVersion: 6", "  m_Name: " + name, "  m_Shader: " + shader,
             "  m_ShaderKeywords: " + keywords, "  m_CustomRenderQueue: -1", "  stringTagMap: {}", "  m_SavedProperties:",
             "    serializedVersion: 3", "    m_TexEnvs:"]
    for prop, (ref, scale) in textures.items():
        lines += ["    - %s:" % prop, "        m_Texture: " + ref, "        m_Scale: {x: %g, y: %g}" % scale, "        m_Offset: {x: 0, y: 0}"]
    lines.append("    m_Floats:")
    lines += ["    - %s: %g" % item for item in floats.items()]
    lines.append("    m_Colors:")
    lines += ["    - %s: {r: %g, g: %g, b: %g, a: %g}" % ((prop,) + value) for prop, value in colors.items()]
    return "\n".join(lines) + "\n"


def tex(g):
    return "{fileID: 2800000, guid: %s, type: 3}" % g


def game_object(file_id, name, components, active=1):
    return ("--- !u!1 &%d\nGameObject:\n  m_Component:\n%s  m_Name: %s\n  m_IsActive: %d\n"
            % (file_id, "".join("  - component: {fileID: %d}\n" % c for c in components), name, active))


def transform(file_id, owner, position=(0, 0, 0), rotation=(0, 0, 0, 1), scale=(1, 1, 1), father=0, children=()):
    return ("--- !u!4 &%d\nTransform:\n  m_GameObject: {fileID: %d}\n  m_LocalRotation: {x: %g, y: %g, z: %g, w: %g}\n"
            "  m_LocalPosition: {x: %g, y: %g, z: %g}\n  m_LocalScale: {x: %g, y: %g, z: %g}\n  m_Children:%s\n  m_Father: {fileID: %d}\n"
            % ((file_id, owner) + tuple(rotation) + tuple(position) + tuple(scale)
               + ("".join("\n  - {fileID: %d}" % c for c in children) if children else " []", father)))


def mesh_filter(file_id, owner, mesh):
    return "--- !u!33 &%d\nMeshFilter:\n  m_GameObject: {fileID: %d}\n  m_Mesh: %s\n" % (file_id, owner, mesh)


def renderer(file_id, owner, materials, kind="MeshRenderer", class_id=23, extra=""):
    return ("--- !u!%d &%d\n%s:\n  m_GameObject: {fileID: %d}\n  m_Enabled: 1\n  m_Materials:\n%s%s"
            % (class_id, file_id, kind, owner, "".join("  - {fileID: 2100000, guid: %s, type: 2}\n" % m for m in materials), extra))


def crate_pair():
    """Two crates and two things that must not appear: an inactive crate and one of Unity's built-in cubes."""
    mesh = "{fileID: 4300000, guid: %s, type: 3}" % CRATE
    s = math.sqrt(0.5)
    return (HEAD
            + game_object(100, "CratePair", [400]) + transform(400, 100, children=[401, 402, 403, 404])
            + game_object(101, "Cube", [401, 3301, 2301]) + transform(401, 101, father=400)
            + mesh_filter(3301, 101, mesh) + renderer(2301, 101, [M_WOOD])
            # the second: 2 m to the right (Unity's +x), turned a quarter about y, half the size, in glass
            + game_object(102, "Cube (1)", [402, 3302, 2302]) + transform(402, 102, (2, 0.25, 0), (0, s, 0, s), (0.5, 0.5, 0.5), father=400)
            + mesh_filter(3302, 102, mesh) + renderer(2302, 102, [M_GLASS])
            + game_object(103, "Hidden", [403, 3303, 2303], active=0) + transform(403, 103, (0, 5, 0), father=400)
            + mesh_filter(3303, 103, mesh) + renderer(2303, 103, [M_WOOD])
            + game_object(104, "Builtin", [404, 3304, 2304, 6504]) + transform(404, 104, (0, 9, 0), father=400)
            + mesh_filter(3304, 104, "{fileID: 10202, guid: 0000000000000000e000000000000000, type: 0}") + renderer(2304, 104, [M_WOOD])
            + "--- !u!65 &6504\nBoxCollider:\n  m_GameObject: {fileID: 104}\n  m_Size: {x: 1, y: 1, z: 1}\n")


def worm():
    """A skinned character: the mesh of worm.fbx on its bones, dressed in the Glow material."""
    return (HEAD
            + game_object(100, "Worm", [400, 9500]) + transform(400, 100, children=[401, 402])
            + "--- !u!95 &9500\nAnimator:\n  m_GameObject: {fileID: 100}\n  m_Avatar: {fileID: 9000000, guid: %s, type: 3}\n" % WORM
            + game_object(101, "Rig", [401]) + transform(401, 101, father=400)
            + game_object(102, "Worm", [402, 13700]) + transform(402, 102, father=400)
            + renderer(13700, 102, [M_GLOW], "SkinnedMeshRenderer", 137,
                       "  m_Mesh: {fileID: 4300000, guid: %s, type: 3}\n  m_Bones:\n  - {fileID: 401}\n  m_RootBone: {fileID: 401}\n" % WORM))


def meta(g, importer="DefaultImporter", body=""):
    return "fileFormatVersion: 2\nguid: %s\n%s:\n%s  userData: \n" % (g, importer, body)


def read(name):
    with open(os.path.join(COMMON, name), "rb") as f:
        return f.read()


def assets():
    """[(path, asset bytes or None for a folder, meta text, preview bytes or None)]"""
    preview = png(8, 8, lambda x, y: (200, 120, 40, 255) if (x + y) % 2 else (90, 50, 20, 255))
    wood = png(16, 16, lambda x, y: (150 + (x * 7 + y * 3) % 40, 100 + (x * 5) % 30, 60, 255))
    normal = png(8, 8, lambda x, y: (128, 128, 255, 255))
    glow = png(8, 8, lambda x, y: (255, 200, 0, 255) if x in (3, 4) else (0, 0, 0, 255))
    model = lambda names: "  serializedVersion: 21\n  fileIDToRecycleName:\n%s  meshes:\n    globalScale: 1\n    useFileScale: 1\n  animationType: 2\n" % \
        "".join("    %d: %s\n" % item for item in names.items())
    items = [(A.rstrip("/"), None, None, None)]
    for folder in ("Textures", "Models", "Materials", "Prefabs", "Sounds", "Shaders"):
        items.append((A + folder, None, None, None))
    items += [
        (A + "Textures/wood.png", wood, meta(WOOD, "TextureImporter", "  textureType: 0\n"), wood),
        (A + "Textures/wood_n.png", normal, meta(WOOD_N, "TextureImporter", "  textureType: 1\n"), None),
        (A + "Textures/glow.png", glow, meta(GLOW, "TextureImporter", "  textureType: 0\n"), None),
        (A + "Models/crate.fbx", read("cube.fbx"), meta(CRATE, "ModelImporter", model({100000: "Cube", 4300000: "Cube"})), preview),
        (A + "Models/worm.fbx", read("worm.fbx"), meta(WORM, "ModelImporter", model({4300000: "Worm"})), None),
        (A + "Shaders/Custom.shadergraph", b'{"m_SGVersion": 3, "note": "a stand-in for a custom shader"}\n', meta(SHADER, "ScriptedImporter"), None),
        # Unity's Standard shader: albedo x colour, a normal map, a tiled base texture
        (A + "Materials/Wood.mat", material("Wood", "{fileID: 46, guid: 0000000000000000f000000000000000, type: 0}",
                                            {"_MainTex": (tex(WOOD), (2, 2)), "_BumpMap": (tex(WOOD_N), (1, 1)), "_OcclusionMap": (tex(WOOD), (1, 1))},
                                            {"_Glossiness": 0.3, "_Metallic": 0, "_Mode": 0, "_BumpScale": 1},
                                            {"_Color": (1, 1, 1, 1), "_EmissionColor": (0, 0, 0, 1)}).encode(), meta(M_WOOD, "NativeFormatImporter"), preview),
        # URP Lit, transparent, two-sided
        (A + "Materials/Glass.mat", material("Glass", "{fileID: 4800000, guid: 933532a4fcc9baf4fa0491de14d08ed7, type: 3}", {},
                                             {"_Smoothness": 0.9, "_Metallic": 0.1, "_Surface": 1, "_Cull": 0},
                                             {"_BaseColor": (0.2, 0.5, 1, 0.4)}).encode(), meta(M_GLASS, "NativeFormatImporter"), None),
        # a custom shader graph with the property names asset packs use, emission switched on, brighter than 1
        (A + "Materials/Glow.mat", material("Glow", "{fileID: -6465566751694194690, guid: %s, type: 3}" % SHADER,
                                            {"_Albedo_Map": (tex(WOOD), (1, 1)), "_Emission_Map": (tex(GLOW), (1, 1)), "_Normal_Map": (tex(WOOD_N), (1, 1)),
                                             "_Wind_Noise": (tex(GLOW), (1, 1))},
                                            {"_Smoothness": 0.2, "_Metallic": 0, "_Enable_Emission": 1, "_AlphaClip": 1, "_Alpha_Clip_Threshold": 0.3},
                                            {"_BaseColor": (1, 1, 1, 1), "_EmissionColor": (2, 1, 0, 1)}).encode(), meta(M_GLOW, "NativeFormatImporter"), None),
        (A + "Prefabs/CratePair.prefab", crate_pair().encode(), meta(guid(A + "Prefabs/CratePair.prefab"), "PrefabImporter"), preview),
        (A + "Prefabs/Worm.prefab", worm().encode(), meta(guid(A + "Prefabs/Worm.prefab"), "PrefabImporter"), None),
        (A + "Sounds/beep.wav", beep(), meta(guid(A + "Sounds/beep.wav"), "AudioImporter"), None),
        (A + "readme.txt", b"The demo package of agpu-unitypackage. Made by tests/make_fixture.py, CC0.\n", meta(guid(A + "readme.txt"), "TextScriptImporter"), None),
    ]
    return items


def main():
    os.makedirs(os.path.join(OUT, "raw"), exist_ok=True)
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        def add(name, data):
            info = tarfile.TarInfo(name)
            info.size, info.mtime, info.mode = len(data), 0, 0o644
            tar.addfile(info, io.BytesIO(data))
        for path, data, meta_text, preview in assets():
            g = guid(path)
            if data is not None:
                add(g + "/asset", data)
            add(g + "/asset.meta", (meta_text or "fileFormatVersion: 2\nguid: %s\nfolderAsset: yes\nDefaultImporter:\n  userData: \n" % g).encode())
            add(g + "/pathname", path.encode())
            if preview:
                add(g + "/preview.png", preview)
            if data is not None and path.endswith((".mat", ".prefab")):
                with open(os.path.join(OUT, "raw", os.path.basename(path)), "wb") as f:
                    f.write(data)
    with open(os.path.join(OUT, "demo.unitypackage"), "wb") as f:
        with gzip.GzipFile(fileobj=f, mode="wb", mtime=0, filename="") as z:
            z.write(raw.getvalue())
    print("wrote %s (%d bytes)" % (os.path.normpath(os.path.join(OUT, "demo.unitypackage")), os.path.getsize(os.path.join(OUT, "demo.unitypackage"))))


if __name__ == "__main__":
    main()
