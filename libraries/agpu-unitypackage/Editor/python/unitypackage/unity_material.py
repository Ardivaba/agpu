"""A Unity material (.mat) as an A&GPU material.

Unity materials are a shader plus named properties. This reads the properties of Unity's own lit shaders (Built-in
Standard, URP Lit / Simple Lit, HDRP Lit) and the usual names asset packs give their custom ones, and writes what the
engine has a place for:

    base colour (+ alpha), base colour texture, metallic, smoothness -> roughness, normal map, emission colour and
    map, alpha test / blending, two-sided

A scene material (`<name>.material.json`) takes colours, numbers and the base colour texture; the normal and emission
maps are used when the material is put on a model (the prefab importer embeds them in the .glb).
Everything else is dropped and named in the warnings: tiling and offset, occlusion, height, detail maps, the
metallic / smoothness map (Unity packs it in R and A), and every property of a custom shader that has no counterpart.
"""
import unity_yaml

# property names, first match wins
BASE_TEXTURES = ("_BaseMap", "_MainTex", "_BaseColorMap", "_Albedo", "_AlbedoMap", "_Albedo_Map", "_MainTexture",
                 "_Texture", "_BaseTexture", "_Base_Texture", "_Diffuse", "_DiffuseMap", "_ColorMap", "_Texture2D")
BASE_COLORS = ("_BaseColor", "_Color", "_MainColor", "_Tint", "_Color_Tint", "_AlbedoColor", "_BaseColour")
NORMAL_TEXTURES = ("_BumpMap", "_NormalMap", "_Normal", "_Normal_Map", "_NormalTexture", "_Normals")
EMISSION_TEXTURES = ("_EmissionMap", "_EmissiveColorMap", "_Emission", "_EmissionTexture", "_Emissive", "_Emission_Map")
EMISSION_COLORS = ("_EmissionColor", "_EmissiveColor", "_Emission_Color")
METALLIC_TEXTURES = ("_MetallicGlossMap", "_MaskMap", "_MetallicMap", "_Metallic_Map")
DROPPED_TEXTURES = {"_OcclusionMap": "occlusion map", "_ParallaxMap": "height map", "_DetailAlbedoMap": "detail map",
                    "_DetailNormalMap": "detail normal map", "_DetailMask": "detail mask", "_SpecGlossMap": "specular map",
                    "_HeightMap": "height map"}


def srgb_to_linear(c):
    c = max(0.0, float(c))
    return c / 12.92 if c <= 0.04045 else ((min(c, 1.0) + 0.055) / 1.055) ** 2.4 if c <= 1.0 else c


def _properties(saved):
    """m_SavedProperties in either of Unity's two layouts: a list of {name: value} (Unity 5.6+) or a list of
    {first: {name: n}, second: value} (older) -> three dicts."""
    def table(entries):
        out = {}
        for entry in entries or []:
            if not isinstance(entry, dict):
                continue
            if "first" in entry and "second" in entry:
                name = entry["first"].get("name") if isinstance(entry["first"], dict) else entry["first"]
                out[str(name)] = entry["second"]
            else:
                for name, value in entry.items():
                    out[str(name)] = value
        return out
    saved = saved or {}
    return table(saved.get("m_TexEnvs")), table(saved.get("m_Floats")), table(saved.get("m_Colors"))


def read(text):
    """The Material object of a .mat file as {name, shader guid, keywords, textures {prop: {guid, scale, offset}},
    floats, colors}; None when the file holds no material."""
    for found in unity_yaml.load(text):
        if found.kind != "Material":
            continue
        data = found.data
        textures, floats, colors = _properties(data.get("m_SavedProperties"))
        keywords = data.get("m_ShaderKeywords") or ""
        keywords = set(keywords.split()) if isinstance(keywords, str) else set()
        keywords |= set(data.get("m_ValidKeywords") or [])
        out_textures = {}
        for name, env in textures.items():
            if not isinstance(env, dict):
                continue
            ref = unity_yaml.guid(env.get("m_Texture"))
            if ref:
                scale, offset = env.get("m_Scale") or {}, env.get("m_Offset") or {}
                out_textures[name] = {"guid": ref, "scale": [float(scale.get("x", 1)), float(scale.get("y", 1))],
                                      "offset": [float(offset.get("x", 0)), float(offset.get("y", 0))]}
        return {"name": str(data.get("m_Name") or ""), "shader": unity_yaml.guid(data.get("m_Shader")),
                "shaderFileId": unity_yaml.file_id(data.get("m_Shader")), "keywords": keywords,
                "textures": out_textures, "floats": {k: float(v) for k, v in floats.items() if isinstance(v, (int, float))},
                "colors": {k: [float(v.get(c, 0)) for c in "rgba"] for k, v in colors.items() if isinstance(v, dict)},
                "renderQueue": int(data.get("m_CustomRenderQueue", -1) or -1),
                "tags": data.get("stringTagMap") or {}}
    return None


def first(table, names):
    for name in names:
        if name in table:
            return name, table[name]
    return None, None


def convert(material, name=None):
    """(description, dropped): `description` has the engine's material values plus texture GUIDS under
    "textures": {"base", "normal", "emission"} for the caller to resolve to files; `dropped` lists in
    words what found no place."""
    dropped = []
    textures, floats, colors = material["textures"], material["floats"], material["colors"]
    out = {"name": name or material["name"] or "material", "textures": {}}

    base_prop, base = first(textures, BASE_TEXTURES)
    if base is None:                                           # a custom shader: any texture whose name says colour
        for prop, value in textures.items():
            low = prop.lower()
            if any(word in low for word in ("albedo", "diffuse", "basecolor", "base_color", "maintex", "colormap")) and "normal" not in low:
                base_prop, base = prop, value
                break
    if base:
        out["textures"]["base"] = base["guid"]
        if base["scale"] != [1.0, 1.0] or base["offset"] != [0.0, 0.0]:
            dropped.append("tiling %gx%g / offset %g,%g of the base texture" % tuple(base["scale"] + base["offset"]))
    _, color = first(colors, BASE_COLORS)
    color = color or [1.0, 1.0, 1.0, 1.0]
    out["color"] = [round(srgb_to_linear(c), 5) for c in color[:3]] + [round(min(1.0, max(0.0, color[3])), 5)]

    # Standard keeps smoothness in _Glossiness (or _GlossMapScale with a map), URP / HDRP in _Smoothness
    smoothness = floats.get("_Smoothness", floats.get("_Glossiness", 0.5))
    metal_prop, metal = first(textures, METALLIC_TEXTURES)
    if metal and "_GlossMapScale" in floats and "_Smoothness" not in floats:
        smoothness = floats["_GlossMapScale"]
    out["roughness"] = round(min(1.0, max(0.0, 1.0 - smoothness)), 4)
    out["metallic"] = round(min(1.0, max(0.0, floats.get("_Metallic", 0.0))), 4)
    if metal:                                                 # Unity packs metallic in R and smoothness in A: glTF wants G and B
        dropped.append("metallic / smoothness map (the sliders' values are used)")
    _, normal = first(textures, NORMAL_TEXTURES)
    if normal:
        out["textures"]["normal"] = normal["guid"]
        if abs(floats.get("_BumpScale", 1.0) - 1.0) > 1e-3:
            dropped.append("normal strength %g" % floats["_BumpScale"])

    builtin = material["shaderFileId"] in (45, 46, 47) or material["shader"] in KNOWN_SHADERS
    # emission: a shader's own on/off property wins; Unity's shaders use the _EMISSION keyword; a custom shader
    # without either emits when it has a map
    switch = next((floats[k] for k in ("_Enable_Emission", "_EmissionEnabled", "_Emission_Enabled", "_UseEmission", "_EnableEmission") if k in floats), None)
    _, emission = first(colors, EMISSION_COLORS)
    map_key, emission_map = first(textures, EMISSION_TEXTURES)
    # a custom shader graph's own pair wins over Unity's leftover _EmissionColor (Synty: _Emission_Map with
    # _Emission_Color black, while the stale _EmissionColor is white: every Generic_01_A piece glowed)
    if map_key == "_Emission_Map" and "_Emission_Color" in colors and not builtin:
        emission = colors["_Emission_Color"]
    if switch is not None:
        emission_on = switch > 0
    elif builtin:
        emission_on = "_EMISSION" in material["keywords"]
    else:
        emission_on = emission_map is not None
    if emission_on and emission and any(c > 0 for c in emission[:3]):
        out["emissive"] = [round(float(c), 5) for c in emission[:3]]         # HDR, already linear
        if emission_map:
            out["textures"]["emission"] = emission_map["guid"]

    # transparency: Standard's _Mode (1 cutout, 2 fade, 3 transparent), URP's _Surface (1) and _AlphaClip, HDRP's
    # _SurfaceType and _AlphaCutoffEnable, the render queue (2450 alpha test, 3000 transparent), the RenderType tag
    mode = int(floats.get("_Mode", 0))
    queue = material["renderQueue"]
    render_type = str(material["tags"].get("RenderType", "")) if isinstance(material["tags"], dict) else ""
    cutout = mode == 1 or floats.get("_AlphaClip", 0) > 0 or floats.get("_AlphaCutoffEnable", 0) > 0 \
        or "_ALPHATEST_ON" in material["keywords"] or render_type == "TransparentCutout" or 2450 <= queue < 3000
    blend = mode in (2, 3) or floats.get("_Surface", 0) > 0 or floats.get("_SurfaceType", 0) > 0 \
        or render_type == "Transparent" or queue >= 3000
    if cutout:
        out["alphaTest"] = True
        out["alphaCutoff"] = round(floats.get("_Alpha_Clip_Threshold", floats.get("_Cutoff", floats.get("_AlphaCutoff", 0.5))), 4)
    elif blend:
        out["translucent"] = True
    if floats.get("_Cull", 2) == 0 or floats.get("_CullMode", 2) == 0 or floats.get("_DoubleSidedEnable", 0) > 0:
        out["twoSided"] = True

    for prop, what in DROPPED_TEXTURES.items():
        if prop in textures and what not in dropped:
            dropped.append(what)
    used = {base_prop, metal_prop} | set(NORMAL_TEXTURES) | set(EMISSION_TEXTURES) | set(DROPPED_TEXTURES)
    other = sorted(p for p in textures if p not in used)
    if other:
        dropped.append("texture propert%s %s" % ("y" if len(other) == 1 else "ies", ", ".join(other[:6]) + ("..." if len(other) > 6 else "")))
    if material["shaderFileId"] not in (45, 46, 47) and material["shader"] not in KNOWN_SHADERS:
        dropped.append("the custom shader itself (its look is approximated from the properties above)")
    return out, dropped


# Unity's own lit shaders by guid: URP Lit, URP Simple Lit, URP Baked Lit, HDRP Lit, URP Unlit
KNOWN_SHADERS = {"933532a4fcc9baf4fa0491de14d08ed7", "8d2bb70cbf9db8d4da26e15b26e74248", "0ca6dca7396eb48e5849247ffd444914",
                 "6e4ae4064600d784cac1e41a9e6f2e59", "650dd9526735d5b46b79224bc6e94025", "0000000000000000f000000000000000"}


def scene_entry(description, texture_path=None):
    """The `<name>.material.json` content: one entry of a scene's `materials` array."""
    entry = {"name": description["name"], "color": list(description["color"]),
             "roughness": description["roughness"], "metallic": description["metallic"]}
    if texture_path:
        entry["texture"] = texture_path
    if description.get("emissive"):
        strength = max(description["emissive"])
        entry["emissive"] = [round(c / strength, 5) for c in description["emissive"]] if strength > 1 else description["emissive"]
        if strength > 1:
            entry["emissiveIntensity"] = round(strength, 4)
    for key in ("alphaTest", "translucent", "twoSided"):
        if description.get(key):
            entry[key] = True
    return entry


def glb_material(description, files):
    """The description as `import-common.assemble` wants a material: picture FILE paths instead of guids.
    `files`: {"base": path, "normal": path, "emission": path} (only those that exist)."""
    material = {"name": description["name"], "color": list(description["color"]),
                "roughness": description["roughness"], "metallic": description["metallic"]}
    if files.get("base"):
        material["texture"] = files["base"]
    if files.get("normal"):
        material["normal"] = files["normal"]
    if description.get("emissive"):
        material["emissive"] = list(description["emissive"])
        if files.get("emission"):
            material["emissiveTexture"] = files["emission"]
    if description.get("alphaTest"):
        material["alphaMode"], material["alphaCutoff"] = "MASK", description.get("alphaCutoff", 0.5)
    elif description.get("translucent"):
        material["alphaMode"] = "BLEND"
    if description.get("twoSided"):
        material["doubleSided"] = True
    return material
