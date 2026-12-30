#!/usr/bin/env python3
"""Where did it stand? Turns the places of a "[stood still] it is in: sgpu.dll+4c5d6 < ..." line (src/core/stall.c) into our functions and lines, with the .pdb of THAT build (Windows).
    python tools/where.py FOLDER LOG           FOLDER: sgpu.dll, sgpu-player.exe and their .pdb, as they were built for the version that stood
    python tools/where.py FOLDER sgpu.dll+4c5d6 [...]
What has no .pdb there (the driver, Windows) stays as it is."""
import ctypes as c, ctypes.wintypes as w, os, re, sys
if len(sys.argv) < 3: sys.exit(__doc__)
folder = os.path.abspath(sys.argv[1]); lines = [l.strip() for l in open(sys.argv[2], encoding="utf-8", errors="replace") if "[stood still]" in l] if os.path.exists(sys.argv[2]) else [" < ".join(sys.argv[2:])]
class Symbol(c.Structure): _fields_ = [("size", w.ULONG), ("type", w.ULONG), ("res", c.c_ulonglong * 2), ("index", w.ULONG), ("len", w.ULONG), ("base", c.c_ulonglong), ("flags", w.ULONG), ("value", c.c_ulonglong), ("address", c.c_ulonglong), ("reg", w.ULONG), ("scope", w.ULONG), ("tag", w.ULONG), ("namelen", w.ULONG), ("max", w.ULONG), ("name", c.c_char * 1024)]
class Line(c.Structure): _fields_ = [("size", w.DWORD), ("key", c.c_void_p), ("number", w.DWORD), ("file", c.c_char_p), ("address", c.c_ulonglong)]
d = c.WinDLL("dbghelp"); me = c.c_void_p(0x5167); d.SymSetOptions(0x10 | 0x2)      # (lines, plain names)
d.SymInitialize.argtypes = [c.c_void_p, c.c_char_p, w.BOOL]; d.SymLoadModuleEx.argtypes = [c.c_void_p, c.c_void_p, c.c_char_p, c.c_char_p, c.c_ulonglong, w.DWORD, c.c_void_p, w.DWORD]; d.SymLoadModuleEx.restype = c.c_ulonglong
d.SymFromAddr.argtypes = [c.c_void_p, c.c_ulonglong, c.POINTER(c.c_ulonglong), c.POINTER(Symbol)]; d.SymGetLineFromAddr64.argtypes = [c.c_void_p, c.c_ulonglong, c.POINTER(w.DWORD), c.POINTER(Line)]
if not d.SymInitialize(me, folder.encode(), False): sys.exit("Windows' dbghelp doesn't begin")
bases = {}
for k, n in enumerate(("sgpu.dll", "sgpu-player.exe")):
    p = os.path.join(folder, n)
    if os.path.exists(p): bases[n] = d.SymLoadModuleEx(me, None, p.encode(), None, 0x10000000 * (k + 1), 0, None, 0)
if not any(bases.values()): sys.exit("no sgpu.dll or sgpu-player.exe with its .pdb in " + folder)
def name(m):
    base = bases.get(m[1].lower())
    if not base: return m[0]
    at = base + int(m[2], 16) - 1; s = Symbol(); s.size = 88; s.max = 1023; off = c.c_ulonglong(); l = Line(); l.size = c.sizeof(l); o = w.DWORD()      # (the place is where it comes back to: one before it is the call)
    if not d.SymFromAddr(me, at, c.byref(off), c.byref(s)): return m[0]
    where = " (%s:%d)" % (os.path.basename(l.file.decode(errors="replace")), l.number) if d.SymGetLineFromAddr64(me, at, c.byref(o), c.byref(l)) else ""
    return s.name.decode(errors="replace") + where
for l in lines: print(re.sub(r"([\w.\-]+\.(?:dll|exe))\+([0-9a-fA-F]+)", name, l))
