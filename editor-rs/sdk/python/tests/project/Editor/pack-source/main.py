"""pack-source: the SDK's own test plugin for `agpu.assets`: a folder as a source and an upper-casing importer, both
written with the helper and nothing else. `agpu-assets conformance` on this folder checks the helper against the
contract on the real bus (see ../../../../test_sdk.py for the same without a host). A file with `slow` in its name
takes 2 s to fetch, so its fetch answers `{pending, job}` and is polled."""
import os
import shutil
import time

import agpu
from agpu import assets

plugin = agpu.plugin()


@plugin.source
class Pack(assets.Source):
    kind = "sdk-pack"
    title = "Folder (Python SDK test)"
    conformance = {"location": "fixture/pack"}

    def open(self, session):
        if not os.path.isdir(session.location):
            raise FileNotFoundError("%s is not a folder" % session.location)
        newest = max((os.path.getmtime(os.path.join(folder, name)) for folder, _, names in os.walk(session.location)
                      for name in names), default=0)
        session.revision = "%d" % newest
        session.license = assets.license("CC-BY-4.0", attribution="The A&GPU team")

    def items(self, session):
        for folder, _, names in os.walk(session.location):
            for name in names:
                full = os.path.join(folder, name)
                relative = os.path.relpath(full, session.location).replace(os.sep, "/")
                yield assets.item(relative, size=os.path.getsize(full),
                                  depends_on=["textures/wood.png"] if name.endswith(".obj") else None,
                                  thumbnail=None if name.endswith(".png") else False)

    def describe(self, session, item):
        return dict(item, metadata={"folder": item["path"] or "(root)"})

    def thumbnail(self, session, item, size, into):
        return shutil.copyfile(os.path.join(session.location, item["id"]), os.path.join(into, "thumbnail.png"))

    def fetch_item(self, session, item, into, job):
        if "slow" in item["name"]:
            for step in range(4):
                job.progress(step, 4, "fetching slowly")
                time.sleep(0.5)
        target = os.path.join(into, item["id"])
        os.makedirs(os.path.dirname(target), exist_ok=True)
        return job.wrote(shutil.copyfile(os.path.join(session.location, item["id"]), target))


@plugin.importer
class Upper(assets.Importer):
    id = "upper"
    title = "Upper-case text"
    formats = ["txt"]
    produces = "text"
    conformance = {"files": {"txt": "fixture/pack/readme.txt"}}

    def probe(self, file, format):
        with open(file, encoding="utf-8") as raw:
            return True, {"lines": raw.read().count("\n")}

    def import_file(self, job):
        with open(job.file, encoding="utf-8") as raw:
            job.write(".txt", raw.read().upper(), main=True)
