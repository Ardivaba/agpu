"""What the world says about a place: its name (Nominatim), its map (OpenStreetMap through Overpass), its ground (elevation
tiles). Every answer is kept, so a place is asked for once. The services are told the place and nothing about who asks."""
import gzip
import hashlib
import io
import json
import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request

import numpy as np
from PIL import Image
from scipy import ndimage

AGENT = "agpu-real-place-example/0.1"
MAPS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter"]
GROUND = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/%d/%d/%d.png"
CREDIT = "Map data © OpenStreetMap contributors (ODbL). Elevation: Mapzen / Tilezen terrain tiles."
_asked = [0.0]


class Unavailable(Exception):
    pass


def fetch(url, data=None, timeout=60):
    body = urllib.parse.urlencode(data).encode() if data else None
    request = urllib.request.Request(url, body, {"User-Agent": AGENT, "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(request, timeout=timeout) as r:
        raw = r.read()
        return gzip.decompress(raw) if r.headers.get("Content-Encoding") == "gzip" else raw


def kept(folder, key, suffix, get):
    path = os.path.join(folder, hashlib.sha1(key.encode()).hexdigest()[:16] + suffix)
    if not os.path.exists(path):
        raw = get()
        with open(path + ".new", "wb") as f:
            f.write(raw)
        os.replace(path + ".new", path)
    return open(path, "rb").read()


def find(name, folder):
    """[(title, lat, lon, reach or 0)], best first."""
    def get():
        time.sleep(max(0.0, 1.1 - (time.time() - _asked[0])))         # their rule: at most one question a second
        _asked[0] = time.time()
        try:
            return fetch("https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode({"format": "jsonv2", "limit": 6, "q": name}), timeout=20)
        except (urllib.error.URLError, OSError) as e:
            raise Unavailable("The place search didn't answer (%s)." % getattr(e, "reason", e))
    def hit(r):
        lat, lon, reach = float(r["lat"]), float(r["lon"]), 0
        s, n, w, e = (float(v) for v in r["boundingbox"])
        whole = max((n - s) * 111320, (e - w) * 111320 * math.cos(math.radians((s + n) / 2))) / 2 * 1.12
        # an island is looked at whole, and so is a village small enough
        if r.get("type") in ("island", "islet", "atoll", "reef") or r.get("addresstype") in ("island", "islet") or r.get("type") == "administrative" and whole <= 2500:
            lat, lon, reach = (s + n) / 2, (w + e) / 2, whole
        return r["display_name"], lat, lon, int(min(4000, max(120, reach))) if reach else 0
    return [hit(r) for r in json.loads(kept(folder, "find:" + name.strip().lower(), ".json", get))]


def map_of(lat, lon, half, folder):
    """OpenStreetMap's answer for a square, as the path of a JSON file."""
    reach = half * 1.12
    dy, dx = reach / 111320, reach / (111320 * math.cos(math.radians(lat)))
    box = "%.6f,%.6f,%.6f,%.6f" % (lat - dy, lon - dx, lat + dy, lon + dx)
    wants = ['way[building]', 'relation[building]', 'way[highway]', 'relation[highway][area=yes]', 'way[landuse]', 'relation[landuse]', 'way[natural]', 'relation[natural]',
             'way[leisure]', 'relation[leisure]', 'way[waterway]', 'way[railway=rail]', 'way[place=square]', 'way[amenity=parking]', 'way[aeroway]', 'relation[aeroway=apron]', 'way[man_made=storage_tank]', 'node[natural=tree]', 'way[barrier~"^(wall|city_wall)$"]']
    query = "[out:json][timeout:90];(" + "".join("%s(%s);" % (w, box) for w in wants) + ");out body geom;"
    key = "map:" + query

    def get():
        tried = []
        for server in MAPS:
            try:
                raw = fetch(server, {"data": query}, 100)
                answer = json.loads(raw)
                if answer.get("remark", "").startswith("runtime error") or "elements" not in answer:
                    raise ValueError(answer.get("remark", "no map in the answer"))
                return raw
            except (urllib.error.URLError, OSError, ValueError) as e:
                tried.append("%s: %s" % (urllib.parse.urlparse(server).netloc, getattr(e, "reason", e)))
        raise Unavailable("No map server answered. " + "; ".join(tried))
    kept(folder, key, ".osm.json", get)
    return os.path.join(folder, hashlib.sha1(key.encode()).hexdigest()[:16] + ".osm.json")


ESTONIA = "https://teenus.maaamet.ee/ows/wcs-dtm?service=WCS&version=2.0.1&request=GetCoverage&coverageid=dtm-1&format=image/tiff&interpolation=AVERAGE&subset=x(%d,%d)&subset=y(%d,%d)&scalefactor=%g"


def surveyed(to_lonlat, half, n, folder):
    """Laser-scanned bare ground where a country gives it away (Estonia: 1 m), or None."""
    axis = np.linspace(-half, half, n)
    x, z = np.meshgrid(axis, axis)
    lons, lats = to_lonlat(x.ravel(), z.ravel())
    if lons.min() < 21.5 or lons.max() > 28.3 or lats.min() < 57.4 or lats.max() > 59.8:
        return None
    from pyproj import Transformer
    X, Y = (np.asarray(v) for v in Transformer.from_crs("EPSG:4326", "EPSG:3301", always_xy=True).transform(lons, lats))
    cell = max(1, int(2 * half / (n - 1)))
    x0, x1, y0, y1 = (int(v) // 10 * 10 for v in (X.min() - 20, X.max() + 30, Y.min() - 20, Y.max() + 30))
    url, (w, h) = ESTONIA % (x0, x1, y0, y1, 1 / cell), (x1 - x0, y1 - y0)
    try:
        raw = kept(folder, url, ".tif", lambda: fetch(url, timeout=90))
        sheet = np.asarray(Image.open(io.BytesIO(raw)), float)
    except (urllib.error.URLError, OSError):
        os.path.exists(os.path.join(folder, hashlib.sha1(url.encode()).hexdigest()[:16] + ".tif")) and os.remove(os.path.join(folder, hashlib.sha1(url.encode()).hexdigest()[:16] + ".tif"))
        return None
    if sheet.ndim != 2 or (sheet < -50).mean() + (sheet == 0).mean() > .9:
        return None
    if (sheet < -50).any():
        sheet = np.where(sheet < -50, 0, sheet)
    at = [(y1 - Y) / h * sheet.shape[0] - .5, (X - x0) / w * sheet.shape[1] - .5]
    return ndimage.map_coordinates(sheet, at, order=1, mode="nearest").reshape(n, n)


def ground(lat, lon, to_lonlat, half, n, folder):
    """Heights on an n x n grid over the square (row 0 = north), in metres above the sea."""
    zoom = 14
    axis = np.linspace(-half, half, n)
    x, z = np.meshgrid(axis, axis)
    lons, lats = to_lonlat(x.ravel(), z.ravel())
    size = 256 * 2 ** zoom
    px = (np.asarray(lons) + 180) / 360 * size
    py = (1 - np.arcsinh(np.tan(np.radians(lats))) / math.pi) / 2 * size
    x0, x1, y0, y1 = int(px.min() // 256), int((px.max() + 1) // 256), int(py.min() // 256), int((py.max() + 1) // 256)
    sheet = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256))
    for ty in range(y0, y1 + 1):
        for tx in range(x0, x1 + 1):
            url = GROUND % (zoom, tx, ty)

            def get():
                try:
                    return fetch(url, timeout=30)
                except (urllib.error.URLError, OSError) as e:
                    raise Unavailable("The elevation service didn't answer (%s)." % getattr(e, "reason", e))
            rgb = np.asarray(Image.open(io.BytesIO(kept(folder, url, ".png", get))).convert("RGB"), float)
            sheet[(ty - y0) * 256:(ty - y0 + 1) * 256, (tx - x0) * 256:(tx - x0 + 1) * 256] = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
    # the source is about 30 m fine and has towns' roofs in it: what is smaller than a few houses is not ground
    metres = 156543.03 * math.cos(math.radians(lat)) / 2 ** zoom
    sheet = ndimage.gaussian_filter(ndimage.grey_opening(sheet, size=max(3, int(26 / metres) | 1)), 17 / metres)
    return ndimage.map_coordinates(sheet, [py - .5 - y0 * 256, px - .5 - x0 * 256], order=1, mode="nearest").reshape(n, n)
