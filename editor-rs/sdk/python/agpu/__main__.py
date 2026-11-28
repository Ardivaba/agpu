"""`python3 -m agpu manifest <plugin folder> [--write]`: the plugin.json entries (`provides`, `assetSources`,
`importers`) for the asset sources and importers a plugin's code registers; `--write` puts them into plugin.json."""
import sys

from . import assets

if len(sys.argv) >= 2 and sys.argv[1] == "manifest":
    sys.exit(assets._main(sys.argv[2:]))
sys.stderr.write("usage: python3 -m agpu manifest <plugin folder> [--write]\n")
sys.exit(2)
