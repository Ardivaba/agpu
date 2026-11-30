"""A picture made into a surface: evened light, no seams, and the bumps and shine it seems to have."""
import cv2
import numpy as np
from PIL import Image, ImageDraw

SIZE = 1024
START = dict(way="Auto", piece=1.0, x=.5, y=.5, even=.6, bumps=.5, flip=False, rough=.75, vary=.4, metal=0.0, metres=2.0, seed=1)


def blur(a, s):
    k = int(s * 3)
    return cv2.GaussianBlur(cv2.copyMakeBorder(a, k, k, k, k, cv2.BORDER_WRAP), (0, 0), s)[k:-k or None, k:-k or None] if k else a


def repeats(im):
    """Whether the picture's edges already meet: across them it changes no more than it does inside."""
    a = np.asarray(im.resize((256, 256), Image.LANCZOS), "f4")
    inside = np.median(np.abs(a[:, 1:] - a[:, :-1]).mean((0, 2))), np.median(np.abs(a[1:] - a[:-1]).mean((1, 2)))
    across = np.abs(a[:, 0] - a[:, -1]).mean(), np.abs(a[0] - a[-1]).mean()
    return all(x < i * 1.7 + 1 for x, i in zip(across, inside))


def piece(im, o):
    w, h = im.size
    side = max(8, min(w, h) * o["piece"])
    x, y = np.clip(o["x"] * w, side / 2, w - side / 2), np.clip(o["y"] * h, side / 2, h - side / 2)
    return x - side / 2, y - side / 2, x + side / 2, y + side / 2


def evened(a, amount):
    lab = cv2.cvtColor(a.astype("f4") / 255, cv2.COLOR_RGB2LAB)
    k = a.shape[0] / 6
    for c, share in ((0, 1), (1, .6), (2, .6)):
        low = cv2.GaussianBlur(lab[..., c], (0, 0), k, borderType=cv2.BORDER_REFLECT)
        lab[..., c] -= (low - low.mean()) * amount * share
    return np.clip(cv2.cvtColor(lab, cv2.COLOR_LAB2RGB) * 255, 0, 255)


def cut(a, o):
    """The last `o` columns laid over the first ones along the path where they differ least: the sides then meet."""
    n = a.shape[1] - o
    left, right = a[:, :o], a[:, n:]
    cost = ((left - right) ** 2).sum(2)
    cost = cv2.GaussianBlur(cost, (0, 0), 1.5)
    best = cost.copy()
    for y in range(1, len(best)):
        p = best[y - 1]
        best[y] += np.minimum(p, np.minimum(np.r_[np.inf, p[:-1]], np.r_[p[1:], np.inf]))
    at = np.zeros(len(best), int)
    # the path ends where it began, or the other direction's seam would show a step
    at[-1] = best[-1, o // 4:o - o // 4].argmin() + o // 4
    for y in range(len(best) - 2, -1, -1):
        lo = max(0, at[y + 1] - 1)
        at[y] = lo + best[y, lo:at[y + 1] + 2].argmin()
    soft = max(2.0, o / 14)
    m = np.clip((np.arange(o)[None] - at[:, None]) / soft + .5, 0, 1)[..., None]
    out = a[:, :n].copy()
    edge = np.clip(np.minimum(np.arange(o), o - 1 - np.arange(o)) / max(1.0, o * .06), 0, 1)[None, :, None]
    m = np.where(np.arange(o)[None, :, None] < o / 2, m * edge, 1 - (1 - m) * edge)
    out[:, :o] = right * (1 - m) + left * m
    return out


def fitted(a, o):
    """As much of the width as makes the two sides agree best: a whole number of bricks, if it is bricks."""
    w = a.shape[1]
    best = None
    for n in range(int(w * .55), w - o + 1, 2):
        d = np.abs(a[::3, :o:2] - a[::3, n:n + o:2]).mean() * (1 + .12 * (w - o - n) / w)
        if best is None or d < best[0]:
            best = (d, n)
    return a[:, :best[1] + o]


def blended(a):
    """(the tile, its width / height in the picture)"""
    o = a.shape[0] // 6
    a = cut(fitted(a, o), o).transpose(1, 0, 2)
    a = cut(fitted(a, o), o).transpose(1, 0, 2)
    return cv2.resize(a, (SIZE, SIZE), interpolation=cv2.INTER_CUBIC), a.shape[1] / a.shape[0]


def way_of(o, seamless):
    return o["way"] if o["way"] != "Auto" else "As it is" if seamless else "Blend"


def colour(im, o, seamless, grow):
    """(the colour map, its width / height in the picture). `grow(array)` is the slow way, done elsewhere."""
    way = way_of(o, seamless)
    if way == "Whole picture":
        return np.asarray(im.resize((SIZE, SIZE), Image.LANCZOS), "f4"), im.width / im.height
    if way == "As it is":
        a = np.asarray(im.resize((SIZE, SIZE), Image.LANCZOS), "f4")
        return (evened(a, o["even"] * .5) if not seamless else a), im.width / im.height
    box = piece(im, o)
    over = SIZE + SIZE // 4
    a = evened(np.asarray(im.resize((over, over), Image.LANCZOS, box=box), "f4"), o["even"])
    if way == "Grow":
        a = cv2.resize(grow(cv2.resize(a, (384, 384), interpolation=cv2.INTER_AREA)).astype("f4"), (SIZE, SIZE), interpolation=cv2.INTER_CUBIC)
        return np.clip(a, 0, 255), 1.0
    a, ratio = blended(a)
    return np.clip(a, 0, 255), ratio


def maps(c, o):
    """(height 0..1, normals, occlusion/roughness/metal) of a colour map."""
    l = cv2.cvtColor((c / 255).astype("f4"), cv2.COLOR_RGB2LAB)[..., 0] / 100
    h = sum((blur(l, s) - blur(l, s * 2.6)) * k for s, k in ((.7, .5), (2, .9), (6, 1.3), (18, 1.6)))
    h = (-h if o["flip"] else h) / max(1e-4, np.percentile(np.abs(h), 98) * 2) + .5
    h = np.clip(h, 0, 1).astype("f4")
    s = blur(h, .6)
    k = o["bumps"] * 14
    dx, dy = (np.roll(s, -1, 1) - np.roll(s, 1, 1)) * k, (np.roll(s, -1, 0) - np.roll(s, 1, 0)) * k
    n = np.dstack([-dx, dy, np.ones_like(dx)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    dark = np.clip(1 - np.maximum(0, blur(h, 14) - h) * 1.6 * min(1, o["bumps"] * 1.5), 0, 1)
    rough = np.clip(o["rough"] + (.5 - blur(l, 1) + blur(l, 40) - .5) * o["vary"] * 2.2 + (1 - dark) * .3 * o["vary"], .05, 1)
    orm = np.dstack([dark, rough, np.full_like(dark, o["metal"])])
    return h, n, orm


def save(c, n, orm, folder, v):
    names = {}
    # the engine reads green as pointing down the picture, so it is turned over for the file
    # what the bumps hide from the light is in the colour as well: the engine reads only roughness and metal from the map
    for name, a in (("color", c * (.35 + .65 * orm[..., :1])), ("normal", (n * [1, -1, 1] * .5 + .5) * 255), ("orm", orm * 255)):
        names[name] = "%s/%s-%d.png" % (folder, name, v)
        Image.fromarray(np.clip(a + .5, 0, 255).astype("u1")).save(names[name], compress_level=2)
    return names


def rounded(im, r):
    m = Image.new("L", (im.width * 2, im.height * 2))
    ImageDraw.Draw(m).rounded_rectangle([0, 0, m.width - 1, m.height - 1], r * 2, fill=255)
    im.putalpha(m.resize(im.size, Image.LANCZOS))
    return im


def preview(c, n, orm, h, tiled, file):
    """The surface in raking light, and its maps below."""
    w, gap = 568, 12
    k = 2 if tiled else 1
    small = lambda a, s: cv2.resize(a.astype("f4"), (s, s), interpolation=cv2.INTER_AREA)
    s = w // k
    cc, nn, rr = (np.tile(small(a, s), (k, k, 1)) for a in (c / 255, n, orm))
    y, x = np.mgrid[0:w, 0:w] / w
    L = np.dstack([.25 - x, y - .05, np.full_like(x, .55)])
    L /= np.linalg.norm(L, axis=2, keepdims=True)
    H = L + [0, 0, 1]
    H /= np.linalg.norm(H, axis=2, keepdims=True)
    lit = np.clip((nn * L).sum(2), 0, 1)[..., None]
    r = rr[..., 1:2]
    shine = np.clip((nn * H).sum(2), 0, 1)[..., None] ** (2 / np.maximum(r, .12) ** 2) * (1 - r) ** 1.5
    lin = cc ** 2.2
    out = lin * (.22 + 1.25 * lit) * rr[..., :1] * (1 - rr[..., 2:3] * .5) + shine * (.5 * (1 - rr[..., 2:3]) + 1.6 * lin * rr[..., 2:3])
    top = Image.fromarray((np.clip(out, 0, 1) ** (1 / 2.2) * 255).astype("u1"))
    q = (w - 3 * gap) // 4
    sheet = Image.new("RGBA", (w, w + gap + q), (0, 0, 0, 0))
    top = rounded(top, 14)
    sheet.paste(top, (0, 0))
    for i, a in enumerate((c, np.repeat(h[..., None], 3, 2) * 255, (n * .5 + .5) * 255, np.repeat(orm[..., 1:2], 3, 2) * 255)):
        sheet.paste(rounded(Image.fromarray(np.clip(small(a, q), 0, 255).astype("u1")), 10), (i * (q + gap), w + gap))
    sheet.save(file, compress_level=2)


def source_picture(im, o, file, framed):
    """The picture itself, with the piece that is used."""
    w = 568
    h = max(60, min(420, int(w * im.height / im.width)))
    p = im.resize((w, h), Image.LANCZOS)
    if framed:
        x0, y0, x1, y1 = piece(im, o)
        f = [x0 / im.width * w, y0 / im.height * h, x1 / im.width * w - 1, y1 / im.height * h - 1]
        shade = Image.new("L", (w, h), 130)
        ImageDraw.Draw(shade).rectangle(f, fill=0)
        p.paste(Image.new("RGB", (w, h), (0, 0, 0)), (0, 0), shade)
        ImageDraw.Draw(p).rectangle(f, outline=(255, 255, 255), width=3)
    rounded(p, 14).save(file, compress_level=2)
    return w / h
