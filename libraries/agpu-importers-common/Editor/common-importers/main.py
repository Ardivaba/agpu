"""common-importers: the bus side. One service, `import-common`, serves four importers (the call's `importer` says
which): `model`, `texture`, `sound`, `material`. The format work is in models.py, textures.py, sounds.py and
materials.py, which know nothing about the bus; this file checks the params, picks the function and runs it as a job
(jobs.py), so a big model answers `{pending, job}` instead of running into the bus timeout.
"""
import os

import agpu

import jobs
import materials
import models
import sounds
import texture_sets
import textures

plugin = agpu.plugin()
running = jobs.Jobs(error_code=lambda error: "bad-params" if isinstance(error, KeyError) else "plugin-error")


def need(params, *names):
    for name in names:
        if not params.get(name):
            raise agpu.BusError("bad-params", "%s is missing" % name)


def probe(params):
    need(params, "importer", "file")
    file, format = params["file"], (params.get("format") or os.path.splitext(params["file"])[1][1:]).lower()
    if not os.path.isfile(file):
        return {"ok": False, "reason": "no such file: %s" % file}
    kind = params["importer"]
    if kind == "model":
        return models.probe(file, format)
    if kind == "texture":
        return textures.probe(file, format)
    if kind == "sound":
        return sounds.probe(file, format)
    if kind == "material":
        try:
            found = materials.parse_mtl(file)
        except OSError as error:
            return {"ok": False, "reason": str(error)}
        return {"ok": True, "type": "material", "details": {"materials": [m["name"] for m in found]}} if found else \
               {"ok": False, "reason": "no `newmtl` in the file"}
    raise agpu.BusError("bad-params", "importer: unknown importer '%s'" % kind)


def import_(params):
    need(params, "importer", "file", "into")
    kind, file, into = params["importer"], params["file"], params["into"]
    if kind not in ("model", "texture", "sound", "material"):
        raise agpu.BusError("bad-params", "importer: unknown importer '%s'" % kind)
    if not os.path.isfile(file):
        raise agpu.BusError("not-found", "no such file: %s" % file)
    format = (params.get("format") or os.path.splitext(file)[1][1:]).lower()
    options = params.get("options") or {}
    item = params.get("item") or {}
    name = item.get("name") or os.path.splitext(os.path.basename(file))[0]
    target = (params.get("target") or "").strip("/")
    siblings, deps = params.get("siblings") or [], params.get("deps") or []
    project = os.environ.get("AGPU_PROJECT")
    os.makedirs(into, exist_ok=True)

    def work(job):
        if kind == "model":
            return models.convert(file, format, into, name, options, siblings, deps, project, job)
        if kind == "texture":
            result = textures.convert(file, into, name, options)
            # a texture set (Poly Haven, ambientCG, name-suffixed maps in a folder): the maps that came along as
            # sidecars become one scene material with normal and ORM maps (texture_sets.py)
            others = [s_.get("path") for s_ in siblings if s_.get("path") and os.path.isfile(s_["path"])]
            if others and options.get("material", True) and result:
                made = texture_sets.build(file, others, into, name, target, result["assets"][0]["path"], result["warnings"])
                if made:
                    result["assets"][0]["main"] = False
                    result["assets"] = made[:1] + result["assets"] + made[1:]
        elif kind == "sound":
            result = sounds.convert(file, into, name, options, cancelled=job.cancelled)
        else:
            result = materials.convert_mtl(file, into, name, target, lambda texture: dep_texture(texture, deps))
        for asset in (result or {}).get("assets", []):
            job.wrote(os.path.join(into, asset["path"]))
        return result

    return guarded(lambda: running.run(work))


def assemble(params):
    """Not part of the importer contract: a service for other plugins (see models.assemble)."""
    need(params, "into", "name", "pieces")
    os.makedirs(params["into"], exist_ok=True)
    project = os.environ.get("AGPU_PROJECT")
    return guarded(lambda: running.run(lambda job: models.assemble(params["into"], params["name"], params["pieces"],
                                                                 params.get("materials") or [], project, job)))


def rig(params):
    """Not part of the importer contract: a character another plugin parsed and wrote as a rig dump
    (models.read_rig_dump) becomes a skinned .glb, with every option of the FBX importer."""
    need(params, "dir", "into", "name")
    os.makedirs(params["into"], exist_ok=True)
    project = os.environ.get("AGPU_PROJECT")
    meta = os.path.join(params["dir"], "meta.json")
    if not os.path.isfile(meta):
        raise agpu.BusError("not-found", "no rig dump in %s" % params["dir"])
    return guarded(lambda: running.run(lambda job: models.convert(meta, "rigdump", params["into"], params["name"], params.get("options") or {},
                                                                 params.get("siblings") or [], params.get("deps") or [], project, job)))


def dep_texture(name, deps):
    """The project-relative path of the imported texture an .mtl names, matched by file name without its extension."""
    stem = os.path.splitext(os.path.basename(name.replace("\\", "/")))[0].lower()
    for dep in deps:
        for asset in dep.get("assets", []):
            if asset.get("type") == "texture" and (dep.get("name", "").lower() == stem or
                                                   os.path.splitext(os.path.basename(asset["path"]))[0].lower() == stem):
                return asset["path"]
    return None


def guarded(call):
    try:
        return call()
    except jobs.JobError as error:
        raise agpu.BusError(error.code, str(error))


plugin.service("import-common", {
    "probe": lambda params: probe(params or {}),
    "import": lambda params: import_(params or {}),
    "assemble": lambda params: assemble(params or {}),
    "rig": lambda params: rig(params or {}),
    "poll": lambda params: guarded(lambda: running.poll((params or {}).get("job"))),
    "cancel": lambda params: guarded(lambda: running.cancel((params or {}).get("job"))),
})
