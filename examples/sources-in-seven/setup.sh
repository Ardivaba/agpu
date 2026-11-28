#!/bin/sh
# Installs every plugin's packages from its lock file (the `setup` commands of each Editor/<eco>/<plugin>/e2e.json):
# npm ci, pip into Editor/python/.venv, dotnet restore, cargo fetch, go mod download. Run it once after a clone, through
# the team's build lock:   lockf -k ../../editor-rs/.build.lock sh setup.sh
set -e
cd "$(dirname "$0")"
for spec in Editor/*/*/e2e.json; do
  folder=$(dirname "$spec")
  python3 -c 'import json, sys; [print(c) for c in json.load(open(sys.argv[1])).get("setup") or []]' "$spec" | while read -r command; do
    echo "== $folder: $command"
    (cd "$folder" && sh -c "$command")
  done
done
