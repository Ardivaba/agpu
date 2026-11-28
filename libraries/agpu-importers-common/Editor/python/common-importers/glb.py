"""glTF 2.0 containers: read a .gltf or .glb with everything it names, check it against what the A&GPU scene loader
reads (src/scene/scene_mesh.c: cgltf), and write ONE self-contained .glb (buffers merged, images embedded).

Why one .glb: the loader resolves image URIs relative to the model file, and normal / roughness / emissive maps reach
the renderer only through the glTF material, so a model that carries its own textures is the unit that always works
wherever the editor puts it. Standard library only (Pillow is used by the caller for image conversion).
"""
import base64
import json
import os
import struct
from urllib.parse import unquote

GLB_MAGIC = 0x46546C67
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942

# glTF extensions that change how geometry or images are stored, which cgltf's plain loader path does not decode.
UNREADABLE = {
    "KHR_draco_mesh_compression": "Draco-compressed geometry",
    "EXT_meshopt_compression": "meshopt-compressed buffers",
    "KHR_mesh_quantization": None,          # readable: cgltf unpacks normalised integers
    "KHR_texture_basisu": "KTX2 / Basis textures",
}
IMAGE_MIME = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg"}


class ModelError(Exception):
    pass


def read(path, find=None):
    """(document, buffers, images) of a .gltf or .glb. `buffers[i]` and `images[i]` are bytes (None for an image
    stored in a bufferView, or one that cannot be found). `find(uri)` resolves an external file name to a path
    (default: relative to the model); it lets the caller look among sidecars with another layout."""
    with open(path, "rb") as f:
        data = f.read()
    binary = None
    if data[:4] == b"glTF":
        magic, version, length = struct.unpack_from("<III", data, 0)
        if version != 2:
            raise ModelError("glTF binary version %d: only glTF 2.0 is read" % version)
        offset, document = 12, None
        while offset + 8 <= min(length, len(data)):
            size, kind = struct.unpack_from("<II", data, offset)
            chunk = data[offset + 8:offset + 8 + size]
            if kind == CHUNK_JSON:
                document = json.loads(chunk.decode("utf-8"))
            elif kind == CHUNK_BIN and binary is None:
                binary = chunk
            offset += 8 + size + (-size % 4)
        if document is None:
            raise ModelError("the .glb holds no JSON chunk")
    else:
        try:
            document = json.loads(data.decode("utf-8-sig"))
        except ValueError as error:
            raise ModelError("not a glTF file: %s" % error)
    if not isinstance(document, dict) or "asset" not in document:
        raise ModelError("not a glTF file: no `asset` member")
    if str(document["asset"].get("version", "2.0"))[:1] != "2":
        raise ModelError("glTF %s: only glTF 2.0 is read" % document["asset"].get("version"))

    folder = os.path.dirname(os.path.abspath(path))

    def locate(uri):
        name = unquote(uri)
        for candidate in ([find(name)] if find else []) + [os.path.join(folder, name)]:
            if candidate and os.path.isfile(candidate):
                return candidate
        return None

    def load(uri):
        if uri.startswith("data:"):
            head, _, body = uri.partition(",")
            return base64.b64decode(body) if head.endswith(";base64") else unquote(body).encode("latin-1")
        found = locate(uri)
        if not found:
            return None
        with open(found, "rb") as f:
            return f.read()

    buffers = []
    for index, buffer in enumerate(document.get("buffers", [])):
        if "uri" in buffer:
            loaded = load(buffer["uri"])
            if loaded is None:
                raise ModelError("buffer %d: '%s' was not found beside the model" % (index, buffer["uri"][:80]))
            buffers.append(loaded)
        elif index == 0 and binary is not None:
            buffers.append(binary)
        else:
            raise ModelError("buffer %d has no data" % index)
    images = [load(image["uri"]) if "uri" in image else None for image in document.get("images", [])]
    return document, buffers, images


def check(document):
    """(errors, warnings): what the scene loader cannot read, and what it reads but ignores."""
    errors, warnings = [], []
    for name in document.get("extensionsRequired", []):
        if UNREADABLE.get(name):
            errors.append("%s (%s): the engine's loader does not decode it" % (name, UNREADABLE[name]))
    for name in document.get("extensionsUsed", []):
        if UNREADABLE.get(name) and name not in document.get("extensionsRequired", []):
            warnings.append("%s is used (optional): the fallback data is what gets loaded" % name)
    modes = {p.get("mode", 4) for m in document.get("meshes", []) for p in m.get("primitives", [])}
    if modes and 4 not in modes:
        errors.append("no triangle primitives (only points or lines)")
    elif modes - {4}:
        warnings.append("point / line / strip primitives are skipped: only triangle lists are drawn")
    if any(p.get("targets") for m in document.get("meshes", []) for p in m.get("primitives", [])):
        warnings.append("morph targets are ignored")
    if document.get("cameras"):
        warnings.append("cameras in the file are ignored")
    if "KHR_lights_punctual" in document.get("extensionsUsed", []):
        warnings.append("lights in the file are ignored (add lights to the scene)")
    if not document.get("meshes"):
        errors.append("the file holds no mesh")
    return errors, warnings


def summary(document):
    """Counts for `probe` and for the import's report: cheap, from the JSON alone."""
    accessors = document.get("accessors", [])
    triangles = vertices = 0
    for mesh in document.get("meshes", []):
        for primitive in mesh.get("primitives", []):
            if primitive.get("mode", 4) != 4:
                continue
            position = primitive.get("attributes", {}).get("POSITION")
            count = accessors[position]["count"] if position is not None and position < len(accessors) else 0
            vertices += count
            index = primitive.get("indices")
            triangles += (accessors[index]["count"] if index is not None and index < len(accessors) else count) // 3
    return {"meshes": len(document.get("meshes", [])), "triangles": triangles, "vertices": vertices,
            "materials": len(document.get("materials", [])), "textures": len(document.get("images", [])),
            "skins": len(document.get("skins", [])), "animations": len(document.get("animations", [])),
            "nodes": len(document.get("nodes", []))}


def sniff(data):
    """The MIME type of image bytes, by their first bytes (None when it is not a PNG or JPEG)."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    return None


def pack(document, buffers, images, convert=None):
    """The bytes of one .glb: every buffer merged into the binary chunk, every image embedded in it.
    `convert(bytes) -> PNG bytes` is called for an image that is neither PNG nor JPEG (WebP, TGA...): stb_image in the
    runtime must be able to decode what is embedded. Returns (bytes, warnings)."""
    document = json.loads(json.dumps(document))           # a deep copy: the caller's document stays as read
    warnings = []
    blob = bytearray()
    offsets = []
    for data in buffers:
        blob += b"\0" * (-len(blob) % 4)
        offsets.append(len(blob))
        blob += data
    views = document.setdefault("bufferViews", [])
    for view in views:
        view["byteOffset"] = view.get("byteOffset", 0) + offsets[view.get("buffer", 0)]
        view["buffer"] = 0
    for index, image in enumerate(document.get("images", [])):
        data = images[index] if index < len(images) else None
        if "bufferView" in image:
            view = views[image["bufferView"]]
            data = bytes(blob[view["byteOffset"]:view["byteOffset"] + view["byteLength"]])
            if sniff(data):
                continue                                    # already embedded and readable
        if data is None:
            warnings.append("image %d ('%s') was not found: its material loses that texture"
                            % (index, str(image.get("uri", image.get("name", "")))[:60]))
            image.pop("uri", None)
            image.pop("bufferView", None)
            # a 1 x 1 white PNG keeps the file valid and the material's factors visible
            data = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4//8/AwAI/AL+p5qgoAAAAABJRU5ErkJggg==")
        mime = sniff(data)
        if mime is None:
            if convert is None:
                raise ModelError("image %d is not a PNG or JPEG and no converter is available" % index)
            try:
                data = convert(data)
            except Exception as error:
                raise ModelError("image %d cannot be converted to PNG: %s" % (index, error))
            mime = "image/png"
            warnings.append("image %d was converted to PNG" % index)
        blob += b"\0" * (-len(blob) % 4)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data)})
        blob += data
        image.pop("uri", None)
        image["bufferView"] = len(views) - 1
        image["mimeType"] = mime
    # textures that pointed at a WebP / Basis source through an extension now use the converted image directly
    for texture in document.get("textures", []):
        for name in ("EXT_texture_webp", "KHR_texture_basisu"):
            source = texture.get("extensions", {}).get(name, {}).get("source")
            if source is not None and "source" not in texture:
                texture["source"] = source
    blob += b"\0" * (-len(blob) % 4)
    if blob:
        document["buffers"] = [{"byteLength": len(blob)}]
    else:
        document.pop("buffers", None)
    text = json.dumps(document, separators=(",", ":")).encode("utf-8")
    text += b" " * (-len(text) % 4)
    total = 12 + 8 + len(text) + (8 + len(blob) if blob else 0)
    out = struct.pack("<III", GLB_MAGIC, 2, total) + struct.pack("<II", len(text), CHUNK_JSON) + text
    if blob:
        out += struct.pack("<II", len(blob), CHUNK_BIN) + bytes(blob)
    return out, warnings


def build(parts, materials, generator, name="model"):
    """A .glb document from triangle soup the converters produce: `parts` = [{name, material, positions, normals,
    uvs, indices}] with flat lists / arrays of floats and ints already in metres, +Y up; `materials` = [{name,
    color [r,g,b,a] linear, roughness, metallic, emissive, texture / normal / orm / emissiveTexture: picture bytes or
    None, alphaMode?, alphaCutoff?, doubleSided?}]. One mesh, one primitive per part. Returns (document, buffers, images) for `pack`."""
    import array
    blob = bytearray()
    views, accessors, primitives, images, textures = [], [], [], [], []

    def view(data, target):
        blob.extend(b"\0" * (-len(blob) % 4))
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": target})
        blob.extend(data)
        return len(views) - 1

    def floats(values, kind, width, bounds=False):
        data = array.array("f", values)
        accessor = {"bufferView": view(data.tobytes(), 34962), "componentType": 5126, "count": len(data) // width, "type": kind}
        if bounds:
            accessor["min"] = [min(data[k::width]) for k in range(width)]
            accessor["max"] = [max(data[k::width]) for k in range(width)]
        accessors.append(accessor)
        return len(accessors) - 1

    for part in parts:
        if not len(part["indices"]):
            continue
        attributes = {"POSITION": floats(part["positions"], "VEC3", 3, bounds=True)}
        if part.get("normals") is not None and len(part["normals"]):
            attributes["NORMAL"] = floats(part["normals"], "VEC3", 3)
        if part.get("uvs") is not None and len(part["uvs"]):
            attributes["TEXCOORD_0"] = floats(part["uvs"], "VEC2", 2)
        count = len(part["positions"]) // 3
        indices = array.array("H" if count <= 65535 else "I", part["indices"])
        accessors.append({"bufferView": view(indices.tobytes(), 34963), "componentType": 5123 if count <= 65535 else 5125,
                          "count": len(indices), "type": "SCALAR"})
        primitive = {"attributes": attributes, "indices": len(accessors) - 1}
        if part.get("material") is not None:
            primitive["material"] = part["material"]
        primitives.append(primitive)
    if not primitives:
        raise ModelError("the model holds no triangles")

    def texture(data):
        if data in images:
            return {"index": images.index(data)}
        images.append(data)
        textures.append({"source": len(images) - 1})
        return {"index": len(textures) - 1}

    out_materials = []
    for material in materials:
        pbr = {"baseColorFactor": [float(c) for c in material.get("color", [1, 1, 1, 1])],
               "roughnessFactor": float(material.get("roughness", 0.8)), "metallicFactor": float(material.get("metallic", 0.0))}
        entry = {"name": material.get("name", "material"), "pbrMetallicRoughness": pbr}
        if material.get("texture"):
            pbr["baseColorTexture"] = texture(material["texture"])
        if material.get("normal"):
            entry["normalTexture"] = texture(material["normal"])
        if material.get("orm"):                                 # occlusion R, roughness G, metallic B
            pbr["metallicRoughnessTexture"] = texture(material["orm"])
        if material.get("emissive"):
            entry["emissiveFactor"] = [min(1.0, float(c)) for c in material["emissive"]]
            strength = max(float(c) for c in material["emissive"])
            if strength > 1.0:                                  # brighter than 1: the factor is clamped, the rest is strength
                entry["emissiveFactor"] = [float(c) / strength for c in material["emissive"]]
                entry["extensions"] = {"KHR_materials_emissive_strength": {"emissiveStrength": strength}}
        if material.get("emissiveTexture"):
            entry["emissiveTexture"] = texture(material["emissiveTexture"])
            entry.setdefault("emissiveFactor", [1.0, 1.0, 1.0])
        if material.get("alphaMode"):
            entry["alphaMode"] = material["alphaMode"]
            if material["alphaMode"] == "MASK":
                entry["alphaCutoff"] = float(material.get("alphaCutoff", 0.5))
        if material.get("doubleSided"):
            entry["doubleSided"] = True
        out_materials.append(entry)
    document = {"asset": {"version": "2.0", "generator": generator}, "scene": 0, "scenes": [{"nodes": [0]}],
                "nodes": [{"mesh": 0, "name": name}], "meshes": [{"name": name, "primitives": primitives}],
                "bufferViews": views, "accessors": accessors, "buffers": [{"byteLength": len(blob)}]}
    if out_materials:
        document["materials"] = out_materials
        if any("extensions" in m for m in out_materials):
            document["extensionsUsed"] = ["KHR_materials_emissive_strength"]
    if images:
        document["images"] = [{"name": "image%d" % i} for i in range(len(images))]
        document["textures"] = textures
        document["samplers"] = [{"wrapS": 10497, "wrapT": 10497}]
        for entry in textures:
            entry["sampler"] = 0
    return document, [bytes(blob)], images
