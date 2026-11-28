"""toml-importer: a `.toml` file becomes a `.json` file the game reads. The whole importer, written with the Python
SDK's helper (`agpu.assets.Importer`): the SDK serves `probe`, `import`, `poll` and `cancel` from it."""
import json

import agpu
from agpu import assets
import tomli                                    # a real package from PyPI, pinned in requirements.lock

plugin = agpu.plugin()


@plugin.importer
class Toml(assets.Importer):
    id = "toml"
    title = "TOML to JSON"
    formats = ["toml"]
    produces = "text"
    version = "1"
    conformance = {"files": {"toml": "fixture/settings.toml"}}

    def probe(self, file, format):
        with open(file, "rb") as raw:
            try:
                document = tomli.load(raw)
            except (tomli.TOMLDecodeError, UnicodeDecodeError) as error:
                return False, "not TOML: %s" % error
        return True, {"tables": sorted(k for k, v in document.items() if isinstance(v, dict)), "keys": len(document)}

    def import_file(self, job):
        with open(job.file, "rb") as raw:
            document = tomli.load(raw)
        indent = job.option("indent", 2)
        job.write(".json", json.dumps(document, indent=indent, sort_keys=True, default=str) + "\n", type="text", main=True)
        if not document:
            job.warn("the file has no keys")
