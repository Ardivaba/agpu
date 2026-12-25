#!/usr/bin/env python3
"""Builds native/.build/fbx_extract, the FBX reader of the model importer: `python3 native/build.py`.

Downloads ufbx (one .c and one .h, MIT) at the commit the repository's own Synty converters pin, checks each file's
SHA-256, and compiles it with fbx_extract.c using the system C compiler ($CC, else on Windows the repository's zig, else `cc`). This is the plugin's
"package install" for FBX: run it once, like `deps.py sync`. Nothing here runs at import time, and the importer
answers with a message naming this script when the helper is missing. Standard library only.
"""
import hashlib
import os
import subprocess
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(HERE, ".build")
UFBX = "26a482ae66871d7de36eb722aa060bce95bce274"
FILES = {"ufbx.h": "f787be529af577efc04f3e3e735844a08556718dbb613d1211c2b313d72895dc",
         "ufbx.c": "4a956c26a708e40d82ecb0aeaee54da709d5ba7c144c9642174970059bda7e1d",
         "LICENSE": "0dd48ebadf52273c736256325c8f078c03c8bb4facee22a4122de0ad3f615391"}
HELPER = os.path.join(BUILD, "fbx_extract.exe" if os.name == "nt" else "fbx_extract")


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def main():
    os.makedirs(BUILD, exist_ok=True)
    for name, digest in FILES.items():
        path = os.path.join(BUILD, name)
        if not os.path.exists(path) or sha(path) != digest:
            url = "https://raw.githubusercontent.com/ufbx/ufbx/%s/%s" % (UFBX, name)
            print("fetching %s" % url)
            request = urllib.request.Request(url, headers={"User-Agent": "agpu-importers-common"})
            with urllib.request.urlopen(request, timeout=60) as response:
                data = response.read()
            if hashlib.sha256(data).hexdigest() != digest:
                print("ufbx integrity failure: %s" % name)
                return 1
            with open(path, "wb") as f:
                f.write(data)
    source = os.path.join(HERE, "fbx_extract.c")
    key = sha(source) + UFBX
    stamp = os.path.join(BUILD, "build-key")
    if os.path.exists(HELPER) and os.path.exists(stamp) and open(stamp).read() == key:
        print("up to date: %s" % HELPER)
        return 0
    compiler = [os.environ.get("CC", "cc")]
    zig = os.path.join(HERE, "..", "..", "..", "..", "..", ".toolchain", "zig", "zig.exe")
    if os.name == "nt" and "CC" not in os.environ and os.path.exists(zig):
        compiler = [os.path.normpath(zig), "cc", "-target", "x86_64-windows-gnu"]      # what builds the engine here
    command = compiler + ["-O2", "-std=c99", "-I", BUILD, source, os.path.join(BUILD, "ufbx.c"), "-lm", "-o", HELPER]
    print(" ".join(command))
    subprocess.check_call(command)
    with open(stamp, "w") as f:
        f.write(key)
    print("built %s" % HELPER)
    return 0


if __name__ == "__main__":
    sys.exit(main())
