#!/usr/bin/env python3
"""Writes the fixture files of the common importers (all generated here, CC0), one small file per format:
    Editor/python/.venv/bin/python tests/make_fixture.py   ->   Editor/python/common-importers/fixture/
Needs the plugin's packages (Pillow, soundfile, numpy, trimesh)."""
import json
import math
import os
import struct
import sys

import numpy
import soundfile
import trimesh
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
PLUGIN = os.path.join(HERE, "..", "Editor", "python", "common-importers")
OUT = os.path.join(PLUGIN, "fixture")
sys.path.insert(0, PLUGIN)
import glb                                                    # noqa: E402


def picture(width, height, pixel, mode="RGB"):
    image = Image.new(mode, (width, height))
    image.putdata([pixel(x, y) for y in range(height) for x in range(width)])
    return image


def tone(seconds, frequency, rate=22050, sweep=0.0):
    t = numpy.arange(int(seconds * rate)) / rate
    envelope = numpy.minimum(1.0, (seconds - t) * 12) * numpy.minimum(1.0, t * 200)
    return (0.4 * numpy.sin(2 * math.pi * (frequency + sweep * t) * t) * envelope).astype("float32")


CUBE_FBX = """; FBX 7.4.0 project file
; A one metre cube written by hand for the importer tests (100 units at 1 cm per unit, +Y up).
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
	Creator: "agpu-importers-common fixture"
}
GlobalSettings:  {
	Version: 1000
	Properties70:  {
		P: "UpAxis", "int", "Integer", "",1
		P: "UpAxisSign", "int", "Integer", "",1
		P: "FrontAxis", "int", "Integer", "",2
		P: "FrontAxisSign", "int", "Integer", "",1
		P: "CoordAxis", "int", "Integer", "",0
		P: "CoordAxisSign", "int", "Integer", "",1
		P: "UnitScaleFactor", "double", "Number", "",1
	}
}
Objects:  {
	Geometry: 1000, "Geometry::Cube", "Mesh" {
		Vertices: *24 {
			a: -50,-50,-50, 50,-50,-50, 50,50,-50, -50,50,-50, -50,-50,50, 50,-50,50, 50,50,50, -50,50,50
		}
		PolygonVertexIndex: *24 {
			a: 4,5,6,-8, 1,0,3,-3, 5,1,2,-7, 0,4,7,-4, 7,6,2,-4, 0,1,5,-5
		}
		LayerElementUV: 0 {
			Version: 101
			Name: "UVMap"
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "IndexToDirect"
			UV: *8 {
				a: 0,0, 1,0, 1,1, 0,1
			}
			UVIndex: *24 {
				a: 0,1,2,3, 0,1,2,3, 0,1,2,3, 0,1,2,3, 0,1,2,3, 0,1,2,3
			}
		}
		LayerElementMaterial: 0 {
			Version: 101
			Name: ""
			MappingInformationType: "AllSame"
			ReferenceInformationType: "IndexToDirect"
			Materials: *1 {
				a: 0
			}
		}
		Layer: 0 {
			Version: 100
			LayerElement:  {
				Type: "LayerElementUV"
				TypedIndex: 0
			}
			LayerElement:  {
				Type: "LayerElementMaterial"
				TypedIndex: 0
			}
		}
	}
	Model: 2000, "Model::Cube", "Mesh" {
		Version: 232
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",0,50,0
		}
	}
	Model: 2001, "Model::Cube_LOD1", "Mesh" {
		Version: 232
	}
	Material: 3000, "Material::Crate", "" {
		Version: 102
		ShadingModel: "phong"
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",0.8,0.2,0.1
		}
	}
	Texture: 4000, "Texture::wood", "" {
		Type: "TextureVideoClip"
		Version: 202
		TextureName: "Texture::wood"
		FileName: "C:/art/crate/wood.tga"
		RelativeFilename: "wood.tga"
	}
}
Connections:  {
	C: "OO",2000,0
	C: "OO",2001,0
	C: "OO",1000,2000
	C: "OO",1000,2001
	C: "OO",3000,2000
	C: "OO",3000,2001
	C: "OP",4000,3000, "DiffuseColor"
}
"""


def main():
    os.makedirs(OUT, exist_ok=True)
    path = lambda name: os.path.join(OUT, name)

    # ---- textures, one per encoding
    checker = picture(32, 32, lambda x, y: (230, 230, 230) if (x // 8 + y // 8) % 2 else (40, 90, 160))
    checker.save(path("checker.png"))
    picture(48, 32, lambda x, y: (x * 5, y * 7, 120)).save(path("photo.jpg"), quality=90)
    picture(16, 16, lambda x, y: (255, 80, 0, 255 if x % 4 < 2 else 0), "RGBA").save(path("stripes.tga"))
    picture(16, 16, lambda x, y: (255, 255, 255) if (x * y) % 5 == 0 else (20, 20, 20)).save(path("dots.bmp"))
    picture(32, 32, lambda x, y: (0, 160, 90) if (int(math.hypot(x - 16, y - 16)) // 4) % 2 else (250, 240, 200)).save(path("rings.webp"), lossless=True)
    picture(64, 4, lambda x, y: x * 1000, "I;16").save(path("ramp.tif"))
    frames = [picture(8, 8, lambda x, y, c=c: (c, 0, 255 - c)) for c in (0, 255)]
    frames[0].save(path("blink.gif"), save_all=True, append_images=frames[1:], duration=200)
    picture(16, 16, lambda x, y: (150 + (x * 7 + y * 3) % 40, 100 + (x * 5) % 30, 60)).save(path("wood.png"))
    picture(2048, 8, lambda x, y: (x % 256, 40, 40)).save(path("wide.png"))

    # ---- sounds, one per encoding (libsndfile writes all of them)
    soundfile.write(path("beep.wav"), tone(0.25, 440), 22050, subtype="PCM_16")
    soundfile.write(path("chirp.ogg"), numpy.stack([tone(0.4, 300, sweep=900), tone(0.4, 600, sweep=-400)], axis=1), 22050, format="OGG", subtype="VORBIS")
    soundfile.write(path("sweep.flac"), tone(0.3, 200, sweep=2000), 22050, format="FLAC")
    soundfile.write(path("tone.aiff"), tone(0.2, 660), 22050, format="AIFF", subtype="PCM_16")
    soundfile.write(path("tick.mp3"), tone(0.2, 1000, rate=44100), 44100, format="MP3")

    # ---- models
    # glTF: a triangle with an external buffer and an external image
    data = struct.pack("<9f", 0, 0, 0, 1, 0, 0, 0, 1, 0) + struct.pack("<6f", 0, 1, 1, 1, 0, 0) + struct.pack("<3H", 0, 1, 2) + b"\0\0"
    with open(path("triangle.bin"), "wb") as f:
        f.write(data)
    with open(path("triangle.gltf"), "w") as f:
        json.dump({
            "asset": {"version": "2.0", "generator": "agpu-importers-common fixture"},
            "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0, "name": "Triangle"}],
            "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "TEXCOORD_0": 1}, "indices": 2, "material": 0}]}],
            "materials": [{"name": "wood", "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "roughnessFactor": 0.8, "metallicFactor": 0}}],
            "textures": [{"source": 0}], "images": [{"uri": "wood.png"}],
            "buffers": [{"uri": "triangle.bin", "byteLength": 68}],
            "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 36, "target": 34962},
                            {"buffer": 0, "byteOffset": 36, "byteLength": 24, "target": 34962},
                            {"buffer": 0, "byteOffset": 60, "byteLength": 6, "target": 34963}],
            "accessors": [{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0, 0, 0], "max": [1, 1, 0]},
                          {"bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC2"},
                          {"bufferView": 2, "componentType": 5123, "count": 3, "type": "SCALAR"}]}, f, indent=1)
    # GLB that names its texture as an external file (some exporters write this): the importer must embed it
    gltf = json.load(open(path("triangle.gltf")))
    gltf["buffers"] = [{"byteLength": 68}]
    text = json.dumps(gltf, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    with open(path("sign.glb"), "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(data)) + struct.pack("<II", len(text), 0x4E4F534A) + text
                + struct.pack("<II", len(data), 0x004E4942) + data)
    # GLB: a four-sided pyramid in two colours (two primitives, two materials), flat shaded
    apex, base = (0, 1, 0), [(-0.5, 0, 0.5), (0.5, 0, 0.5), (0.5, 0, -0.5), (-0.5, 0, -0.5)]
    sides = {"positions": [], "normals": [], "indices": []}
    for i in range(4):
        a, b = numpy.array(base[i]), numpy.array(base[(i + 1) % 4])
        normal = numpy.cross(b - a, numpy.array(apex) - a)
        normal = normal / numpy.linalg.norm(normal)
        for corner in (a, b, apex):
            sides["positions"] += list(map(float, corner))
            sides["normals"] += list(map(float, normal))
        sides["indices"] += [i * 3, i * 3 + 1, i * 3 + 2]
    floor = {"positions": [c for p in base for c in p], "normals": [0, -1, 0] * 4, "indices": [0, 2, 1, 0, 3, 2]}
    document, buffers, images = glb.build(
        [dict(sides, material=0), dict(floor, material=1)],
        [{"name": "sandstone", "color": [0.76, 0.6, 0.32, 1], "roughness": 0.9},
         {"name": "shadow", "color": [0.2, 0.18, 0.16, 1], "roughness": 1.0}], "agpu-importers-common fixture", name="Pyramid")
    with open(path("pyramid.glb"), "wb") as f:
        f.write(glb.pack(document, buffers, images)[0])
    # OBJ + MTL + texture
    with open(path("quad.obj"), "w") as f:
        f.write("# a unit quad\nmtllib quad.mtl\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\n"
                "vn 0 0 1\nusemtl wood\nf 1/1/1 2/2/1 3/3/1 4/4/1\n")
    with open(path("quad.mtl"), "w") as f:
        f.write("newmtl wood\nKd 0.8 0.6 0.4\nKs 0.1 0.1 0.1\nNs 20\nd 1\nmap_Kd wood.png\nmap_Bump -bm 0.5 wood.png\n")
    # PLY, STL, OFF: a tetrahedron
    tetra = trimesh.Trimesh(vertices=[[0, 0, 0], [1, 0, 0], [0.5, 0, 0.87], [0.5, 0.82, 0.29]],
                            faces=[[0, 1, 2], [0, 3, 1], [1, 3, 2], [2, 3, 0]], process=False)
    for ext in ("ply", "stl", "off"):
        tetra.export(path("tetra." + ext))
    # FBX (ASCII 7.4, written by hand) naming a .tga that ships as wood.png
    with open(path("cube.fbx"), "w") as f:
        f.write(CUBE_FBX)
    with open(path("README.txt"), "w") as f:
        f.write("Fixture of agpu-importers-common: generated by tests/make_fixture.py, no third-party content (CC0).\n")
    print("wrote %d files to %s" % (len(os.listdir(OUT)), os.path.normpath(OUT)))


if __name__ == "__main__":
    main()
