#!/usr/bin/env python3
"""Install the packages of a project's Python plugins: `python3 deps.py sync <folder holding the plugins>`
(`<project>/Editor/python`), or `python3 deps.py lock <plugin folder>` after changing a plugin's dependencies.

One virtual environment per project, `<folder>/.venv`, made with the python3 that runs the host. Each plugin states
what it needs in its pyproject.toml (`dependencies`) and pins the exact versions of all of it, transitive packages
included, in `requirements.lock` beside it. `sync` installs every plugin's requirements.lock into the environment;
`lock` resolves a plugin's pyproject.toml into the environment and writes its requirements.lock from what was installed.
The host adds the environment's site-packages to its path at start, so plugins just `import` what they pinned.
Standard library only.
"""
import os
import re
import subprocess
import sys
import venv


def environment(folder):
    path = os.path.join(folder, ".venv")
    python = os.path.join(path, "bin", "python")
    if not os.path.exists(python):
        print("creating %s" % path)
        venv.EnvBuilder(with_pip=True).create(path)
    return python


def declared(plugin):
    """The `dependencies = [...]` list of a pyproject.toml (3.9 has no tomllib; this reads the one array)."""
    text = open(os.path.join(plugin, "pyproject.toml"), encoding="utf-8").read()
    match = re.search(r"^dependencies\s*=\s*\[(.*?)\]", text, re.S | re.M)
    return re.findall(r"""["']([^"']+)["']""", match.group(1)) if match else []


def plugin_folders(folder):
    return sorted(os.path.join(folder, name) for name in os.listdir(folder)
                  if os.path.exists(os.path.join(folder, name, "plugin.json")))


def pip(python, *args):
    subprocess.check_call([python, "-m", "pip", "--disable-pip-version-check", "-q"] + list(args))


def sync(folder):
    python = environment(folder)
    for plugin in plugin_folders(folder):
        lock = os.path.join(plugin, "requirements.lock")
        if os.path.exists(lock):
            print("installing %s" % lock)
            pip(python, "install", "--no-deps", "-r", lock)
        elif os.path.exists(os.path.join(plugin, "pyproject.toml")) and declared(plugin):
            print("%s has no requirements.lock: run `deps.py lock %s`" % (os.path.basename(plugin), plugin))
            return 1
    return 0


def lock(plugin):
    plugin = os.path.abspath(plugin)
    python = environment(os.path.dirname(plugin))
    wanted = declared(plugin)
    if wanted:
        pip(python, "install", *wanted)
    report = subprocess.check_output([python, "-m", "pip", "--disable-pip-version-check", "freeze", "--local"], text=True)
    # Keep what this plugin's dependencies pull in: everything pip resolved for them, transitive packages included.
    names = closure(python, [re.split(r"[<>=!~ \[;]", w, 1)[0] for w in wanted])
    lines = [line for line in report.splitlines() if canonical(line.split("==")[0]) in names]
    with open(os.path.join(plugin, "requirements.lock"), "w", encoding="utf-8") as file:
        file.write("# Written by deps.py lock from pyproject.toml. Installed by deps.py sync.\n")
        file.write("".join(line + "\n" for line in lines))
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
    if len(sys.argv) == 3 and sys.argv[1] == "sync":
        sys.exit(sync(os.path.abspath(sys.argv[2])))
    if len(sys.argv) == 3 and sys.argv[1] == "lock":
        sys.exit(lock(sys.argv[2]))
    sys.stderr.write(__doc__)
    sys.exit(2)
