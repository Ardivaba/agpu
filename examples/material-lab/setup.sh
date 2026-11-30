#!/bin/sh
# Installs the packages the Python plugin pins. The Rust one fetches its own when the editor first builds it.
set -e
here=$(cd "$(dirname "$0")" && pwd)
python3 "$here/../../editor-rs/hosts/python/deps.py" sync "$here/Editor/python"
