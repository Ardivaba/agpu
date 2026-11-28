#!/usr/bin/env python3
"""Every plugin of this project against the asset contract, then end to end through `agpu-assets`.

    lockf -k ../../editor-rs/.build.lock python3 test.py [--only <eco or plugin>] [--setup] [--verbose]

One heavy thing at a time: run it through the team's build lock, as above. It starts no window.

Each plugin folder holds an `e2e.json` beside its plugin.json:

    {"kind": "zip", "location": "fixture/pack.zip", "mount": "zip-pack", "import": "textures/wood.png",
     "expect": ["textures/wood.png"], "setup": ["go mod download"]}

or, for an importer, the source plugin whose fixture has a file for it:

    {"source": "rust/tar-source", "mount": "toml-from-tar", "import": "config/settings.toml",
     "expect": ["config/settings.json"]}

Per plugin: (`--setup`: its `setup` commands, in its folder;) `agpu-assets conformance <plugin>`; then on this very
project: `source add` (the mount), `source browse`, `asset import` of one item, the expected files exist under
`Assets/<mount>/`, `asset status` says ok, `source remove --purge`. What the run wrote (the mounts in agpu.json,
`Assets/`, `assets.lock`) is taken away again at the end; the cache is a temporary folder.
"""
import argparse
import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
EDITOR_RS = os.path.normpath(os.path.join(HERE, "..", "..", "editor-rs"))
TOOL = os.path.join(EDITOR_RS, "target", "debug", "agpu-assets")


def run(args, verbose, cwd=None, timeout=600):
    done = subprocess.run(args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    if verbose or done.returncode != 0:
        sys.stdout.write("      $ %s\n%s" % (" ".join(args), "".join("      | %s\n" % line for line in done.stdout.splitlines())))
    return done.returncode, done.stdout


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--only")
    parser.add_argument("--setup", action="store_true", help="run each plugin's setup commands first (package installs)")
    parser.add_argument("--verbose", action="store_true")
    options = parser.parse_args()
    if not os.path.isfile(TOOL):
        sys.exit("build it first: lockf -k .build.lock cargo build -j 4 -p agpu-assets (in editor-rs)")

    cases = {}
    for path in sorted(glob.glob(os.path.join(HERE, "Editor", "*", "*", "e2e.json"))):
        folder = os.path.dirname(path)
        name = "/".join(folder.split(os.sep)[-2:])
        with open(path, encoding="utf-8") as file:
            cases[name] = dict(json.load(file), folder=folder)
    chosen = [n for n in cases if not options.only or options.only in n]
    if not chosen:
        sys.exit("no plugin matches %r (have: %s)" % (options.only, ", ".join(cases)))

    manifest_path = os.path.join(HERE, "agpu.json")
    with open(manifest_path, "rb") as file:
        manifest_before = file.read()
    existed = {name: os.path.exists(os.path.join(HERE, name)) for name in ("Assets", "assets.lock")}
    cache = tempfile.mkdtemp(prefix="sources-in-seven-cache-")
    failed = []

    def check(name, what, ok, note=""):
        print("  %s %s%s" % ("ok  " if ok else "FAIL", what, (": " + note) if note else ""))
        if not ok:
            failed.append("%s: %s" % (name, what))
        return ok

    try:
        for name in chosen:
            case = cases[name]
            print(name)
            if options.setup:
                for command in case.get("setup") or []:
                    code, _ = run(["sh", "-c", command], options.verbose, cwd=case["folder"], timeout=1800)
                    check(name, "setup: %s" % command, code == 0)
            code, out = run([TOOL, "conformance", case["folder"]], options.verbose, timeout=900)
            summary = [line for line in out.splitlines() if " passed, " in line]
            check(name, "conformance", code == 0, summary[-1].strip() if summary else "")

            source = cases.get(case.get("source") or "", case)
            if "kind" not in source:
                check(name, "end to end", False, "e2e.json names neither a kind nor a source plugin with one")
                continue
            location, mount = os.path.join(source["folder"], source["location"]), case["mount"]
            common = ["--cache", cache]
            code, _ = run([TOOL, "source", "add", HERE, source["kind"], location, mount] + common, options.verbose)
            if not check(name, "source add %s %s" % (source["kind"], source["location"]), code == 0):
                continue
            code, out = run([TOOL, "source", "browse", HERE, mount, "--json"] + common, options.verbose)
            check(name, "source browse", code == 0 and '"items"' in out)
            code, out = run([TOOL, "asset", "import", HERE, mount, case["import"], "--json"] + common, options.verbose)
            check(name, "asset import %s" % case["import"], code == 0)
            for expected in case.get("expect") or []:
                produced = os.path.join(HERE, "Assets", mount, expected)
                check(name, "produced Assets/%s/%s" % (mount, expected), os.path.isfile(produced) and os.path.getsize(produced) > 0)
            code, out = run([TOOL, "asset", "status", HERE, "--json"] + common, options.verbose)
            check(name, "asset status", code == 0, "all ok" if code == 0 else "")
            code, _ = run([TOOL, "source", "remove", HERE, mount, "--purge", "--force"] + common, options.verbose)
            check(name, "source remove --purge", code == 0)
    finally:
        with open(manifest_path + ".tmp", "wb") as file:
            file.write(manifest_before)
        os.replace(manifest_path + ".tmp", manifest_path)
        for entry, was_there in existed.items():
            path = os.path.join(HERE, entry)
            if not was_there and os.path.exists(path):
                shutil.rmtree(path) if os.path.isdir(path) else os.remove(path)
        shutil.rmtree(cache, ignore_errors=True)

    print("%d plugins, %d failed checks" % (len(chosen), len(failed)))
    for line in failed:
        print("  FAIL " + line)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
