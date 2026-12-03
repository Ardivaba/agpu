"""Textures: any picture into a file the runtime's stb_image decodes (PNG or JPEG).

The runtime resamples every material texture to 1024 x 1024 and block-compresses it at load (cached by content hash),
so there is no compressed format to produce here: the job is a PNG / JPEG that stb reads, optionally made smaller.
Uses Pillow.
"""
import os
import shutil

from PIL import Image

RUNTIME_SIZE = 1024                      # SCENE_TEX_SIZE in src/scene/scene_internal.h
PASS_THROUGH = {"PNG": ("png", {"1", "L", "LA", "P", "RGB", "RGBA", "I;16", "I"}),
                "JPEG": ("jpg", {"L", "RGB"})}            # what stb_image decodes as it is (no CMYK JPEG)


class TextureError(Exception):
    pass


def to_png(data):
    """Any picture's bytes -> PNG bytes (for images embedded in models)."""
    import io
    with Image.open(io.BytesIO(data)) as picture:
        out = io.BytesIO()
        _flat(picture).save(out, "PNG")
        return out.getvalue()


def _flat(picture):
    """8 bits per channel, with alpha only when the picture has any."""
    if picture.mode in ("RGB", "RGBA", "L", "LA"):
        return picture
    if picture.mode in ("I;16", "I", "F"):                       # 16-bit / float greys: scale into 8 bits
        low, high = picture.getextrema()
        scale = 255.0 / (high - low) if high > low else 1.0
        return picture.point(lambda v: v * scale + (0.5 - low * scale)).convert("L")
    has_alpha = "A" in picture.getbands() or "transparency" in picture.info
    return picture.convert("RGBA" if has_alpha else "RGB")


def probe(file, format=None):
    try:
        with Image.open(file) as picture:
            return {"ok": True, "type": "texture",
                    "details": {"width": picture.size[0], "height": picture.size[1], "mode": picture.mode,
                                "encoding": picture.format, "alpha": "A" in picture.getbands() or "transparency" in picture.info}}
    except Exception as error:
        return {"ok": False, "reason": "not a picture Pillow can open: %s" % error}


def convert(file, into, name, options=None):
    """Options: `maxSize` (pixels; 0 = keep; pictures larger than this on their longest side are scaled down),
    `format` ("auto" | "png" | "jpg": auto keeps a readable PNG / JPEG byte for byte and writes PNG otherwise),
    `flipY` (bool), `minSize` (pixels: a picture smaller than this on its longest side is enlarged WITHOUT smoothing;
    for palette textures of a few swatches, which the runtime's resampling to 1024 would otherwise smear)."""
    options = options or {}
    max_size = int(options.get("maxSize", 0) or 0)
    wanted = str(options.get("format", "auto")).lower()
    flip = bool(options.get("flipY", False))
    min_size = int(options.get("minSize", 0) or 0)
    warnings = []
    try:
        picture = Image.open(file)
        picture.load()
    except Exception as error:
        raise TextureError("cannot read the picture: %s" % error)
    with picture:
        width, height = picture.size
        if getattr(picture, "n_frames", 1) > 1:
            warnings.append("the file holds %d frames or layers: only the first is imported" % picture.n_frames)
        shrink = max_size and max(width, height) > max_size
        grow = min_size and max(width, height) < min_size
        kept = PASS_THROUGH.get(picture.format)
        if kept and picture.mode in kept[1] and not shrink and not grow and not flip and wanted in ("auto", kept[0]):
            out = "%s.%s" % (name, kept[0])                  # already what the runtime reads: the same bytes
            shutil.copyfile(file, os.path.join(into, out))
        else:
            flat = _flat(picture)
            if shrink:
                flat.thumbnail((max_size, max_size), Image.LANCZOS)
            if grow:
                factor = -(-min_size // max(width, height))          # a whole number: every swatch stays a square
                flat = flat.resize((width * factor, height * factor), Image.NEAREST)
            if flip:
                flat = flat.transpose(Image.FLIP_TOP_BOTTOM)
            if wanted == "jpg":
                if "A" in flat.getbands():
                    warnings.append("JPEG has no alpha: the alpha channel was dropped")
                out = name + ".jpg"
                flat.convert("RGB").save(os.path.join(into, out), "JPEG", quality=92)
            else:
                out = name + ".png"
                flat.save(os.path.join(into, out), "PNG", optimize=False)
            if picture.format not in PASS_THROUGH:
                warnings.append("%s converted to %s" % (picture.format or "picture", out.rsplit(".", 1)[1].upper()))
            width, height = flat.size
        if max(width, height) > RUNTIME_SIZE and not max_size:
            warnings.append("%d x %d: the runtime resamples material textures to %d x %d (set the importer option "
                            "maxSize to store it smaller)" % (width, height, RUNTIME_SIZE, RUNTIME_SIZE))
    return {"assets": [{"path": out, "type": "texture", "main": True}], "warnings": warnings}
