"""Room-acoustics measurements of captured WAV files (the audio lab's harness, tests/audio-lab/README.md).

Python 3.9 with numpy + scipy (+ matplotlib for the pictures). Everything here works on float arrays at 48 kHz;
`read_wav` reads the player's 32-bit float captures (and 16-bit PCM).

Bands are the simulation's eight octave bands (docs/audio-design.md): 62.5, 125, 250, 500, 1k, 2k, 4k, 8k Hz.
"""
import json
import math
import os
import struct
import sys

import numpy as np
from scipy import signal

RATE = 48000
BANDS = [62.5, 125, 250, 500, 1000, 2000, 4000, 8000]
C = 343.0


def read_wav(path):
    """(samples [n, channels] float64, rate)"""
    with open(path, "rb") as f:
        data = f.read()
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError(f"{path}: not a WAV")
    pos, fmt, raw = 12, None, None
    while pos + 8 <= len(data):
        cid, size = data[pos:pos + 4], struct.unpack("<I", data[pos + 4:pos + 8])[0]
        body = data[pos + 8:pos + 8 + size]
        if cid == b"fmt ":
            fmt = struct.unpack("<HHIIHH", body[:16])
        elif cid == b"data":
            raw = body
        pos += 8 + size + (size & 1)
    tag, ch, rate, _, _, bits = fmt
    if tag == 3 or (tag == 0xFFFE and bits == 32):
        x = np.frombuffer(raw[: len(raw) // 4 * 4], dtype="<f4").astype(np.float64)
    elif bits == 16:
        x = np.frombuffer(raw[: len(raw) // 2 * 2], dtype="<i2").astype(np.float64) / 32768.0
    else:
        raise ValueError(f"{path}: format {tag}/{bits} not handled")
    return x[: len(x) // ch * ch].reshape(-1, ch), rate


def write_wav(path, x, rate=RATE):
    """32-bit float WAV; x [n] or [n, ch]"""
    x = np.asarray(x, dtype=np.float32)
    if x.ndim == 1:
        x = x[:, None]
    n, ch = x.shape
    with open(path, "wb") as f:
        f.write(b"RIFF" + struct.pack("<I", 36 + n * ch * 4) + b"WAVEfmt ")
        f.write(struct.pack("<IHHIIHH", 16, 3, ch, rate, rate * ch * 4, ch * 4, 32))
        f.write(b"data" + struct.pack("<I", n * ch * 4))
        f.write(x.astype("<f4").tobytes())


def octave_sos(fc, rate=RATE, order=3):
    lo, hi = fc / math.sqrt(2), fc * math.sqrt(2)
    nyq = rate / 2
    if fc == BANDS[0]:
        return signal.butter(order * 2, hi / nyq, btype="lowpass", output="sos")
    if hi >= nyq * 0.95:
        return signal.butter(order * 2, lo / nyq, btype="highpass", output="sos")
    return signal.butter(order, [lo / nyq, hi / nyq], btype="bandpass", output="sos")


def onset(x, rate=RATE, start=0.0, threshold_db=-30.0):
    """index of the first sample within threshold_db of the peak after `start` seconds"""
    i0 = int(start * rate)
    a = np.abs(x[i0:])
    if a.size == 0 or a.max() <= 0:
        return None
    k = np.argmax(a >= a.max() * 10 ** (threshold_db / 20))
    return i0 + int(k)


def schroeder(ir):
    """energy decay curve in dB (normalised to 0 at t = 0), with the noise floor estimated from the last 10% and
    the integration truncated where the decay meets it (a simplified Lundeby)"""
    e = ir.astype(np.float64) ** 2
    n = len(e)
    tail = e[int(n * 0.9):]
    noise = float(tail.mean()) if tail.size else 0.0
    # where the smoothed envelope falls to the noise floor (+3 dB): integrate up to there, subtract the noise
    win = max(1, int(0.01 * RATE))
    env = np.convolve(e, np.ones(win) / win, mode="same")
    above = np.nonzero(env > noise * 2.0)[0]
    cut = int(above[-1]) if above.size else n
    cut = max(cut, int(0.05 * RATE)) if n > int(0.05 * RATE) else n
    e2 = np.clip(e[:cut] - noise, 0, None)
    edc = np.cumsum(e2[::-1])[::-1]
    if edc[0] <= 0:
        return np.full(cut, -200.0)
    return 10 * np.log10(np.maximum(edc / edc[0], 1e-20))


def decay_time(edc_db, rate, top, bottom):
    """seconds for 60 dB extrapolated from the least-squares line through [top, bottom] dB of the EDC"""
    idx = np.nonzero((edc_db <= top) & (edc_db >= bottom))[0]
    if idx.size < 10 or edc_db.min() > bottom:
        return None
    t = idx / rate
    slope, _ = np.polyfit(t, edc_db[idx], 1)
    if slope >= 0:
        return None
    return -60.0 / slope


def rt_per_band(ir, rate=RATE):
    """EDT, T20, T30 per octave band (seconds or None) of an impulse response starting at its onset"""
    out = []
    for fc in BANDS:
        y = signal.sosfilt(octave_sos(fc, rate), ir)
        edc = schroeder(y)
        out.append({
            "band": fc,
            "edt": decay_time(edc, rate, 0.0, -10.0),
            "t20": decay_time(edc, rate, -5.0, -25.0),
            "t30": decay_time(edc, rate, -5.0, -35.0),
            "range_db": float(-edc.min()),
        })
    return out


def drr(ir, rate=RATE, direct_ms=2.5):
    """direct-to-reverberant ratio in dB: energy within +-direct_ms of the peak vs the rest; and C50, C80"""
    e = ir.astype(np.float64) ** 2
    p = int(np.argmax(e))
    w = int(direct_ms * 1e-3 * rate)
    d = e[max(0, p - w): p + w + 1].sum()
    r = e.sum() - d
    i50, i80 = p + int(0.05 * rate), p + int(0.08 * rate)
    c50 = 10 * math.log10(max(e[:i50].sum(), 1e-30) / max(e[i50:].sum(), 1e-30))
    c80 = 10 * math.log10(max(e[:i80].sum(), 1e-30) / max(e[i80:].sum(), 1e-30))
    return {"drr_db": 10 * math.log10(max(d, 1e-30) / max(r, 1e-30)), "c50_db": c50, "c80_db": c80}


def direction(left, right, rate=RATE, window_ms=4.0):
    """arrival of the first sound: ITD by GCC-PHAT over the first window_ms after the onset (positive = left leads:
    the source is on the left), ILD in dB (left over right), and an azimuth from the ITD with Woodworth's spherical
    head (a = 8.75 cm): degrees, negative = left. A pan-only stereo mix has ITD 0 and says it with ILD alone."""
    o = onset(np.abs(left) + np.abs(right), rate)
    if o is None:
        return None
    a, b = max(0, o - int(0.0005 * rate)), o + int(window_ms * 1e-3 * rate)
    L, R = left[a:b], right[a:b]
    n = 1 << int(math.ceil(math.log2(len(L) * 2)))
    X = np.fft.rfft(L, n) * np.conj(np.fft.rfft(R, n))
    cc = np.fft.irfft(X / np.maximum(np.abs(X), 1e-12), n)
    maxlag = int(0.0009 * rate)
    lags = np.concatenate([cc[-maxlag:], cc[: maxlag + 1]])
    lag = int(np.argmax(lags)) - maxlag   # > 0: the left channel is the later one (the right leads)
    itd = -lag / rate                     # > 0: the left leads (the source is on the left)
    el, er = float((L ** 2).sum()), float((R ** 2).sum())
    ild = 10 * math.log10(max(el, 1e-30) / max(er, 1e-30))
    # Woodworth: itd = a/c (theta + sin theta), solved for theta in [0, pi/2]
    av = 0.0875
    t = abs(itd)
    theta = 0.0
    for _ in range(40):
        f = av / C * (theta + math.sin(theta)) - t
        theta -= f / (av / C * (1 + math.cos(theta)))
        theta = min(max(theta, 0.0), math.pi / 2)
    az = math.degrees(theta) * (-1 if itd > 0 else 1)
    return {"onset_s": o / rate, "itd_us": itd * 1e6, "ild_db": ild, "azimuth_itd_deg": az}


def sweep_inverse(sweep, f1=40.0, f2=20000.0, T=3.0, rate=RATE):
    """Farina's inverse filter of the exponential sweep in sounds/sweep.wav"""
    n = int(T * rate)
    s = sweep[:n]
    t = np.arange(n) / rate
    L = T / math.log(f2 / f1)
    inv = s[::-1] * np.exp(-t / L)
    # normalise: sweep * inverse has a unit peak at n - 1
    y = signal.fftconvolve(s, inv)
    return inv / np.abs(y).max()


def deconvolve(capture, inverse):
    y = signal.fftconvolve(capture, inverse)
    return y[len(inverse) - 1:]


def frequency_track(x, rate=RATE, win=8192, hop=1024, fmin=100, fmax=3000):
    """(times, frequency of the strongest partial, level dB) by STFT with parabolic peak interpolation"""
    w = np.hanning(win)
    out_t, out_f, out_l = [], [], []
    k0, k1 = int(fmin * win / rate), int(fmax * win / rate)
    for s in range(0, len(x) - win, hop):
        X = np.abs(np.fft.rfft(x[s:s + win] * w))
        k = k0 + int(np.argmax(X[k0:k1]))
        if 0 < k < len(X) - 1:
            a, b, c = np.log(X[k - 1] + 1e-20), np.log(X[k] + 1e-20), np.log(X[k + 1] + 1e-20)
            dk = 0.5 * (a - c) / (a - 2 * b + c) if (a - 2 * b + c) != 0 else 0
        else:
            dk = 0
        out_t.append((s + win / 2) / rate)
        out_f.append((k + dk) * rate / win)
        out_l.append(20 * math.log10(X[k] / (win / 4) + 1e-20))
    return np.array(out_t), np.array(out_f), np.array(out_l)


def rms_db(x, rate, t0, t1):
    a, b = int(t0 * rate), int(t1 * rate)
    y = x[a:b]
    return 10 * math.log10(max(float((y ** 2).mean()), 1e-30)) if y.size else None


def centroid(x, rate, t0, t1):
    a, b = int(t0 * rate), int(t1 * rate)
    y = x[a:b]
    if y.size < 512:
        return None
    S = np.abs(np.fft.rfft(y * np.hanning(len(y))))
    f = np.fft.rfftfreq(len(y), 1 / rate)
    return float((S * f).sum() / max(S.sum(), 1e-30))


def band_levels(x, rate, t0, t1):
    a, b = int(t0 * rate), int(t1 * rate)
    out = []
    for fc in BANDS:
        y = signal.sosfilt(octave_sos(fc, rate), x[a:b])
        out.append(10 * math.log10(max(float((y ** 2).mean()), 1e-30)))
    return out


# air: 4m (1/m) at 20 C, 50 % RH (ISO 9613-1), per octave band 62.5 .. 8k
AIR_4M = [0.0001, 0.0004, 0.0011, 0.0024, 0.0042, 0.0089, 0.0262, 0.0919]


def material_bands():
    """name -> 8-band absorption, as the runtime expands k_defs[] (src/audio/acoustics_materials.c)"""
    import re
    path = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "src", "audio", "acoustics_materials.c")
    if not os.path.exists(path):
        return {}
    out = {}
    for name, a in re.findall(r'\{\s*"(\w+)",\s*"[^"]*",\s*\{([^}]*)\}', open(path).read()):
        a6 = [float(v.strip().rstrip("f")) for v in a.split(",")]
        out[name] = [a6[0 if b == 0 else 5 if b == 7 else b - 1] for b in range(8)]
    return out


def analytic(box):
    """Sabine and Eyring T60 per band of a one-material box (w, h, d, material), with air absorption"""
    if not box:
        return None
    w, h, d, mat = box
    a = material_bands().get(mat)
    if not a:
        return None
    V, S = w * h * d, 2 * (w * h + w * d + h * d)
    sab = [0.161 * V / (S * a[b] + AIR_4M[b] * V) for b in range(8)]
    eyr = [0.161 * V / (-S * math.log(1 - a[b]) + AIR_4M[b] * V) for b in range(8)]
    return dict(V=V, S=S, sabine=sab, eyring=eyr)



if __name__ == "__main__":
    # quick look: python3 measure.py capture.wav [start seconds]
    x, rate = read_wav(sys.argv[1])
    start = float(sys.argv[2]) if len(sys.argv) > 2 else 0.0
    m = x.mean(axis=1)
    o = onset(m, rate, start)
    ir = m[o: o + int(2.5 * rate)]
    print(json.dumps({"onset": o / rate, "rt": rt_per_band(ir, rate), "drr": drr(ir, rate),
                      "dir": direction(x[:, 0], x[:, 1], rate)}, indent=1))
