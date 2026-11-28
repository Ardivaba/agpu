#!/bin/sh
# Deploy changed files of a hello plugin to examples/polyglot-editor (hot-reloaded by the developer's editor):
# each file is written complete under a temporary name in the target folder, then renamed over the old one.
# Usage: deploy.sh <eco> <lang> <file relative to the plugin folder>...
set -e
R=/Users/ardivaba/workspace/agpu/editor-rs
SRC=$R/hosts/$1/demo/hello-$2
DST=/Users/ardivaba/workspace/agpu/examples/polyglot-editor/Editor/$1/hello-$2
shift 2
for f in "$@"; do
  mkdir -p "$(dirname "$DST/$f")"
  tmp="$(dirname "$DST/$f")/.$(basename "$f").deploying"
  cp "$SRC/$f" "$tmp"
  mv -f "$tmp" "$DST/$f"
  cmp "$SRC/$f" "$DST/$f" && echo "deployed $f"
done
