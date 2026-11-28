"""Sounds: into a file the runtime decodes: WAV, MP3, FLAC (miniaudio) or OGG Vorbis (stb_vorbis, in the runtime
since 28 Nov, engine2).

Those four are kept byte for byte (after checking that they decode); option `oggToWav` turns OGG Vorbis into WAV as
before. Everything else libsndfile reads (Opus in an Ogg file, AIFF, CAF, AU, W64...) is decoded and written as
16-bit PCM WAV. Uses soundfile (libsndfile) and numpy.
"""
import os
import shutil

import soundfile

NATIVE = {"WAV": "wav", "MP3": "mp3", "FLAC": "flac"}       # libsndfile's format name -> the extension kept


class SoundError(Exception):
    pass


def probe(file, format=None):
    try:
        info = soundfile.info(file)
    except Exception as error:
        return {"ok": False, "reason": "not a sound libsndfile can read: %s" % error}
    return {"ok": True, "type": "sound",
            "details": {"seconds": round(info.frames / float(info.samplerate), 3) if info.samplerate else 0,
                        "channels": info.channels, "sampleRate": info.samplerate,
                        "encoding": "%s %s" % (info.format, info.subtype)}}


def convert(file, into, name, options=None, cancelled=lambda: False):
    """Options: `mono` (bool: mix down, for sounds played at a place in the world), `normalize` (bool: peak to -1 dB),
    `oggToWav` (bool: decode OGG Vorbis to WAV instead of keeping it), `sampleRate` is not offered: the runtime
    resamples at play time."""
    options = options or {}
    mono = bool(options.get("mono", False))
    normalize = bool(options.get("normalize", False))
    warnings = []
    try:
        info = soundfile.info(file)
    except Exception as error:
        raise SoundError("cannot read the sound: %s" % error)
    vorbis = info.format == "OGG" and info.subtype == "VORBIS" and not options.get("oggToWav", False)
    if (info.format in NATIVE or vorbis) and not mono and not normalize:
        out = "%s.%s" % (name, "ogg" if vorbis else NATIVE[info.format])
        shutil.copyfile(file, os.path.join(into, out))
        return {"assets": [{"path": out, "type": "sound", "main": True}], "warnings": warnings}
    out = name + ".wav"
    target = os.path.join(into, out)
    peak = 0.0
    if normalize:                                             # a first pass for the peak
        for block in soundfile.blocks(file, blocksize=65536, dtype="float32", always_2d=True):
            if mono and block.shape[1] > 1:
                block = block.mean(axis=1, keepdims=True)
            peak = max(peak, float(abs(block).max()) if len(block) else 0.0)
            if cancelled():
                return None
    gain = (10 ** (-1 / 20.0)) / peak if normalize and peak > 0 else 1.0
    channels = 1 if mono else info.channels
    with soundfile.SoundFile(target, "w", samplerate=info.samplerate, channels=channels, subtype="PCM_16", format="WAV") as writer:
        for block in soundfile.blocks(file, blocksize=65536, dtype="float32", always_2d=True):
            if cancelled():
                break
            if mono and block.shape[1] > 1:
                block = block.mean(axis=1, keepdims=True)
            writer.write((block * gain).clip(-1.0, 1.0))
    if cancelled():
        os.remove(target)
        return None
    if info.format not in NATIVE:
        warnings.append("%s (%s) decoded to 16-bit WAV: the runtime plays WAV, MP3, FLAC and OGG Vorbis" % (info.format, info.subtype))
    if info.channels > 2 and not mono:
        warnings.append("%d channels: the runtime mixes to stereo" % info.channels)
    return {"assets": [{"path": out, "type": "sound", "main": True}], "warnings": warnings}
