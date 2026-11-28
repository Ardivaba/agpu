"""import-character: one button that turns a .glb into a game-ready character.

Python is the conductor. The work is done by whichever ecosystem has the best library for it:

    read the file        npm        gltf-forge                 (Editor/node/gltf-reader)
    LODs + collision     crates.io  meshcut, hullwright        (Editor/rust/mesh-baker)
    texture atlas        NuGet      AtlasSharp, Bc7.Net        (Editor/dotnet/texture-packer)
    naming + report      PyPI       assetlint                  (here)

Each of those is a plugin offering a service. `editor.call(service, method, ...)` reaches it through the editor,
whatever language it is written in. Big data never crosses the bus: every step writes files into the project's
cache and answers with their paths.
"""
import agpu
from agpu import ui
import assetlint                                # PyPI: naming rules and budgets for game assets

plugin = agpu.plugin()
editor = plugin.editor

state = plugin.state(                           # kept across a hot reload
    source="Assets/raw/knight.glb",
    lods=3,
    collision=True,
    atlas=2048,
)

STEPS = ["Read", "Bake meshes", "Pack textures", "Check", "Place"]
progress = {}                                   # step -> "running" | "done" | "failed: ..."
report = None                                   # the last import's summary


# ---------------------------------------------------------------- the panel

@plugin.view("main")
def main():
    with ui.column(gap=8) as root:
        ui.text("Import character", style="title")
        ui.field("source", state.source, label="File")
        with ui.row(gap=8):
            ui.slider("lods", state.lods, min=1, max=5, step=1, label="LODs")
            ui.dropdown("atlas", [1024, 2048, 4096], value=state.atlas, label="Atlas")
        ui.toggle("collision", state.collision, label="Build a collision hull")
        ui.button("import", "Import")
        ui.separator()
        for step in STEPS:
            ui.text("%s  %s" % (mark(step), step), style="mono")
        if report:
            ui.separator()
            ui.text("%(name)s: %(triangles)s triangles, %(draws)d draw call, %(memory)s" % report)
            for warning in report["warnings"]:
                ui.text(warning, style="dim")
    return root


def mark(step):
    status = progress.get(step, "")
    return {"": "·", "running": "…", "done": "✓"}.get(status, "✗")


@plugin.on("source")
def source(value): state.source = value

@plugin.on("lods")
def lods(value): state.lods = int(value)

@plugin.on("atlas")
def atlas(value): state.atlas = int(value)

@plugin.on("collision")
def collision(value): state.collision = bool(value)


# ---------------------------------------------------------------- the pipeline

@plugin.on("import")
def run():
    global report
    progress.clear()
    try:
        # 1. npm reads the file: meshes, materials, skeleton, and where it put the raw buffers
        with step("Read"):
            model = editor.call("gltf-reader", "read", path=state.source)

        # 2. Rust does the heavy geometry: simplified LODs and a convex hull per bone
        with step("Bake meshes"):
            baked = editor.call("mesh-baker", "bake",
                                meshes=model["meshes"],
                                lods=state.lods,
                                hull=state.collision,
                                skeleton=model["skeleton"])

        # 3. .NET packs every material's textures into one compressed atlas and rewrites the UVs
        with step("Pack textures"):
            packed = editor.call("texture-packer", "pack",
                                 materials=model["materials"],
                                 meshes=baked["lods"][0],
                                 size=state.atlas,
                                 format="bc7")

        # 4. Python checks the result against the project's budgets
        with step("Check"):
            name = assetlint.asset_name(state.source)               # "knight.glb" -> "Knight"
            warnings = assetlint.check(
                triangles=baked["triangles"],
                bones=len(model["skeleton"]["bones"]),
                texture_bytes=packed["bytes"],
                budget="character",
            )

        # 5. and puts it into the scene, on whatever is selected
        with step("Place"):
            for entity in editor.selection.get():
                editor.scene.set(entity, {
                    "model": baked["model"],
                    "material": packed["material"],
                    "collider": baked.get("hull"),
                })

        report = {
            "name": name,
            "triangles": assetlint.thousands(baked["triangles"]),
            "draws": 1,
            "memory": assetlint.megabytes(packed["bytes"] + baked["bytes"]),
            "warnings": [str(w) for w in warnings],
        }
        editor.publish("character.imported", {"name": name, "model": baked["model"]})
        editor.log.info("imported", name, "from", state.source)

    except agpu.BusError as error:
        # a step failed in another language: its message arrives here like any exception
        editor.log.error("import failed:", error.code, error.message)


class step:
    """Marks a pipeline step as running, then done or failed, and redraws the panel each time."""

    def __init__(self, name):
        self.name = name

    def __enter__(self):
        progress[self.name] = "running"
        editor.invalidate("main")

    def __exit__(self, kind, error, trace):
        progress[self.name] = "done" if error is None else "failed: %s" % error
        editor.invalidate("main")
        return False


# ---------------------------------------------------------------- for everyone else

@plugin.command("import-character.again")
def again():
    """Re-imports the last file: bind it to a key, or run it from the palette."""
    run()


@plugin.subscribe("mesh-baker.progress")           # the Rust plugin publishes this while it works
def baking(data):
    progress["Bake meshes"] = "running"
    editor.invalidate("main")
