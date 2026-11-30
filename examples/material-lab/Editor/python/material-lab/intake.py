"""What was dropped, as a picture: a file from Finder, or what a browser's drag carried (a folder the editor made)."""
import base64
import html
import io
import os
import re
import time
import urllib.parse
import urllib.request

import pillow_heif
from PIL import Image, ImageOps

pillow_heif.register_heif_opener()
Image.MAX_IMAGE_PIXELS = 120_000_000
AGENT = "Mozilla/5.0 (compatible; agpu-material-lab/0.1)"


class NoPicture(Exception):
    pass


def opened(source):
    try:
        im = Image.open(source)
        im = ImageOps.exif_transpose(im)
        if im.mode in ("RGBA", "LA", "P", "PA"):
            im = im.convert("RGBA")
            back = Image.new("RGBA", im.size, (128, 128, 128, 255))
            im = Image.alpha_composite(back, im)
        im = im.convert("RGB")
    except Image.DecompressionBombError:
        raise NoPicture("That picture is too large.")
    except Exception:
        raise NoPicture("That isn't a picture this can read.")
    if min(im.size) < 8:
        raise NoPicture("That picture is too small.")
    im.thumbnail((2048, 2048), Image.LANCZOS)
    return im


def fetched(url):
    if url.startswith("data:"):
        head, _, body = url.partition(",")
        return opened(io.BytesIO(base64.b64decode(body) if ";base64" in head else urllib.parse.unquote_to_bytes(body)))
    if not url.startswith(("http://", "https://")):
        raise NoPicture("That address isn't a web address.")
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "image/*"}), timeout=25) as r:
            raw = r.read(40_000_001)
    except Exception as e:
        raise NoPicture("The site didn't give the picture (%s)." % getattr(e, "reason", e))
    if len(raw) > 40_000_000:
        raise NoPicture("That picture is too large.")
    return opened(io.BytesIO(raw))


def named(text):
    base = os.path.splitext(os.path.basename(urllib.parse.unquote(urllib.parse.urlparse(text).path)))[0]
    base = re.sub(r"[^\w ]+|_", " ", base).strip()
    base = re.sub(r"\s+", " ", base)[:32]
    return base if re.search(r"[A-Za-z]{3}", base) and not re.fullmatch(r"[0-9a-fA-F ]+", base) and base.lower() not in ("image", "images", "download") else ""


def take(path):
    """(picture, name)"""
    if not os.path.isdir(path):
        return opened(path), named(path) or "Picture"
    read = lambda name: open(os.path.join(path, name), encoding="utf-8", errors="replace").read() if os.path.exists(os.path.join(path, name)) else ""
    url, page = read("url.txt").strip(), read("html.txt")
    src = re.search(r"<img[^>]*?\ssrc\s*=\s*[\"']?([^\"'\s>]+)", page, re.I)
    src = html.unescape(src.group(1)) if src else ""
    if src.startswith("//"):
        src = "https:" + src
    elif src and not src.startswith(("http", "data:")) and url.startswith("http"):
        src = urllib.parse.urljoin(url, src)
    title = named(src if src.startswith("http") else url) or "Picture"
    files = lambda: [os.path.join(path, f) for f in os.listdir(path) if not f.endswith(".txt") and not f.startswith(".")]
    end = time.time() + (1.2 if not src and not files() else .5)        # a promised file comes a moment after the drop
    while time.time() < end and not any(not os.path.basename(f).startswith("image.") for f in files()):
        time.sleep(.05)
    best, why = None, None
    for f in sorted(files(), key=lambda f: os.path.basename(f).startswith("image.")):
        try:
            best = opened(f)
            break
        except NoPicture as e:
            why = e
    # the drag's own picture can be a small copy of what the page shows
    if best is None or max(best.size) < 480:
        for a in (src, url):
            if not a:
                continue
            try:
                other = fetched(a)
                if best is None or max(other.size) > max(best.size):
                    best = other
                break
            except NoPicture as e:
                why = e
    if best is None:
        raise NoPicture(str(why or "There was no picture in that drag."))
    return best, title
