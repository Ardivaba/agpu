#!/usr/bin/env python3
"""The packages of Python editor parts: `deps.py install <environment> <part folder>` (the editor runs it: hosts.json,
`setup`), or `deps.py lock <part folder>` after changing a part's dependencies.

A part states what it needs in its pyproject.toml (`dependencies`) and pins the exact versions of all of it, transitive
packages included, in `requirements.lock` beside it. The parts of one Editor/ folder share one environment, kept in
`~/.agpu/cache`: one version of a package for all of them. Standard library only.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import venv


def environment(path):
    # a venv keeps its interpreter in bin/ on macOS and Linux, Scripts\ on Windows
    python = os.path.join(path, "Scripts", "python.exe") if os.name == "nt" else os.path.join(path, "bin", "python")
    if not os.path.exists(python):
        print("creating %s" % path)
        venv.EnvBuilder(with_pip=True).create(path)
    return python


def declared(plugin):
    """The `dependencies = [...]` list of a pyproject.toml (3.9 has no tomllib; this reads the one array)."""
    text = open(os.path.join(plugin, "pyproject.toml"), encoding="utf-8").read()
    match = re.search(r"^dependencies\s*=\s*\[(.*?)\]", text, re.S | re.M)
    return re.findall(r"""["']([^"']+)["']""", match.group(1)) if match else []


def pip(python, *args):
    subprocess.check_call([python, "-m", "pip", "--disable-pip-version-check", "-q"] + list(args))


def install(env, plugin):
    python = environment(os.path.abspath(env))
    pip(python, "install", "--no-deps", "-r", os.path.join(plugin, "requirements.lock"))
    return 0


def lock(plugin):
    plugin = os.path.abspath(plugin)
    scratch = tempfile.mkdtemp(prefix="agpu-lock-")
    python = environment(os.path.join(scratch, "env"))
    wanted = declared(plugin)
    if wanted:
        pip(python, "install", *wanted)
    report = subprocess.check_output([python, "-m", "pip", "--disable-pip-version-check", "freeze", "--local"], text=True)
    # Keep what this plugin's dependencies pull in: everything pip resolved for them, transitive packages included.
    names = closure(python, [re.split(r"[<>=!~ \[;]", w, 1)[0] for w in wanted])
    lines = [line for line in report.splitlines() if canonical(line.split("==")[0]) in names]
    with open(os.path.join(plugin, "requirements.lock"), "w", encoding="utf-8") as file:
        file.write("# Written by deps.py lock from pyproject.toml. Installed by the editor.\n")
        file.write("".join(line + "\n" for line in lines))
    shutil.rmtree(scratch, ignore_errors=True)
    print("wrote %s (%d packages)" % (os.path.join(plugin, "requirements.lock"), len(lines)))
    return 0


def canonical(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def closure(python, roots):
    code = ("import sys, re\nfrom importlib import metadata\n"
            "seen, todo = set(), list(sys.argv[1:])\n"
            "while todo:\n"
            "    name = re.sub(r'[-_.]+', '-', todo.pop()).lower()\n"
            "    if name in seen: continue\n"
            "    seen.add(name)\n"
            "    try: needs = metadata.requires(name) or []\n"
            "    except metadata.PackageNotFoundError: continue\n"
            "    todo += [re.split(r'[<>=!~ \\[;(]', n, 1)[0] for n in needs if 'extra ==' not in n]\n"
            "print('\\n'.join(seen))\n")
    return set(subprocess.check_output([python, "-c", code] + roots, text=True).split())


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "install":
        sys.exit(install(sys.argv[2], os.path.abspath(sys.argv[3])))
    if len(sys.argv) == 3 and sys.argv[1] == "lock":
        sys.exit(lock(sys.argv[2]))
    sys.stderr.write(__doc__)
    sys.exit(2)
