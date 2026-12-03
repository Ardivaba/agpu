# A&GPU editor SDK for the JVM (Maven ecosystem)

What a JVM editor plugin references: `dev.agpu:agpu-editor-sdk:0.2.0` (package `dev.agpu.editor`). Written in Java
21 with no dependencies; used the same way from Java and Kotlin (verified with both, see `../../hosts/jvm`).
The host that loads plugins is in `../../hosts/jvm` (how reload, start-up and tests work is written there).
Protocol and rules: `../../CONTRACT.md`.

## A complete plugin (Java)

A plugin is a Gradle project in `<project>/Editor/`.

`plugin.json` (`entry` is the main source file):

```json
{ "id": "counter", "host": "jvm", "name": "Counter", "version": "0.1.0",
  "entry": "src/main/java/counter/Counter.java",
  "capabilities": ["scene.read"],
  "views":    [{ "id": "main", "title": "Counter", "dock": "left" }],
  "commands": [{ "id": "counter.reset", "title": "Counter: Reset" }],
  "provides": [{ "service": "counter", "methods": ["add"] }],
  "uses":     [] }
```

`settings.gradle.kts` (the SDK as an included build: no publishing step, an IDE sees its sources):

```kotlin
rootProject.name = "counter"
val sdk = System.getenv("AGPU_SDK_JVM")?.let { file(it) }
    ?: generateSequence(rootDir) { it.parentFile }.map { it.resolve("editor-rs/sdk/jvm") }.firstOrNull { it.isDirectory }
    ?: error("the A&GPU editor SDK was not found: set AGPU_SDK_JVM to editor-rs/sdk/jvm")
includeBuild(sdk)
```

`build.gradle.kts`:

```kotlin
plugins { java }
repositories { mavenCentral() }
dependencies { compileOnly("dev.agpu:agpu-editor-sdk:0.2.0") }   // provided by the host at run time
tasks.withType<JavaCompile>().configureEach { options.release.set(21) }
```

`src/main/java/counter/Counter.java`:

```java
package counter;

import static dev.agpu.editor.Ui.*;
import dev.agpu.editor.*;
import java.util.Map;

public class Counter extends Plugin {
    static class Data { int count; String note = ""; }
    @State Data state = new Data();                 // survives a hot reload: the SDK writes and reads it as JSON

    @Override public void start() {                 // `editor` is available from here on
        subscribe("scene.changed", data -> editor.invalidate("main"));
    }

    @Override public Node render(String view) {     // may call the editor: calls block until answered
        var entities = editor.scene.entities();
        return column(
            text("Counter").title(),
            text("count: " + state.count),
            button("inc", "+1").onClick(() -> state.count++),
            field("note", state.note).label("note").onChange(text -> state.note = text),
            list("entities", entities.stream().map(Editor.EntityInfo::name).toList())
                .onSelect(i -> editor.selection.set(entities.get(i).id())));
    }

    @Command("counter.reset")
    void reset() { state.count = 0; editor.invalidate("main"); }

    record Add(int by) {}
    @Service("counter")                             // counter.add {by: 2} -> {count: N}
    Map<String, Object> add(Add p) { return Map.of("count", state.count += p.by()); }
}
```

The real demo is `../../hosts/jvm/demo/hello-jvm`.

## The same in Kotlin

`build.gradle.kts`: `plugins { kotlin("jvm") version "2.1.0" }` instead of `java`, the rest as above.

```kotlin
package counter

import dev.agpu.editor.*
import dev.agpu.editor.Ui.*

class Data { var count = 0; var note = "" }

class Counter : Plugin() {
    @State var state = Data()

    override fun render(view: String): Node = column(
        text("Counter").title(),
        text("count: ${state.count}"),
        button("inc", "+1").onClick { state.count++ },
        field("note", state.note).label("note").onChange { state.note = it },
        list("entities", editor.scene.entities().map { it.name }),
    )

    @Command("counter.reset")
    fun reset() { state.count = 0; editor.invalidate("main") }

    @Service("counter")
    fun add(params: Map<String, Any?>): Map<String, Any> {
        state.count += (params["by"] as Number).toInt()
        return mapOf("count" to state.count)
    }
}
```

What makes the Java API read well from Kotlin: builders are static functions with varargs (a view is one
expression, no receivers needed), handlers are single-method interfaces (trailing lambdas), the editor's services
are public fields (`editor.scene.entities()` in both languages), exceptions are unchecked, records and JSON values
are plain `Map` / `List`. A tested Kotlin plugin: `../../hosts/jvm/test/hello-kotlin`.

## Adding a Maven dependency

Add it to `build.gradle.kts` with an exact version:

```kotlin
dependencies {
    implementation("org.apache.commons:commons-text:1.12.0")
}
```

The next reload sees that a build file changed and runs Gradle, which resolves the artifact and what it pulls in
from Maven Central into `~/.gradle/caches` the normal way; the plugin's class loader gets those jars. To pin
versions, turn on Gradle's dependency locking (`dependencyLocking { lockAllConfigurations() }`) and commit
`gradle.lockfile`: when the build file is newer than the lock file the host passes `--write-locks`, so the lock file
follows your edits as NuGet's does (`AGPU_LOCKED=1` in the host's environment keeps it strict instead; by hand:
`gradle dependencies --write-locks`). Each plugin has its own class loader, so two plugins can use different
versions of one library.

## The surface

SDK 0.2.0: bus protocol v0 and its v0.1 additions (CONTRACT.md); `host.init` reports the version. Names are the same
words in every language's SDK (CONTRACT.md, "SDK 0.2"); here in Java casing.

| | |
|---|---|
| define | `class X extends Plugin`; `start()`, `stop()`, `render(view)` (optional for a plugin without views), `onEvent(view, id, kind, value)` (fallback) |
| where it lives | `id()` (a library's plugin: `<library>/<plugin.json id>`), `library()` (null for the project's own), `localId()`, `project()`, `projectPath("Assets", "a.png")`, `cacheDir()` (`<project>/.sgpu/plugins/<plugin id>/`, made on first use), `directory()`, `manifest()` |
| UI builders (`Ui`, named after the wire types) | `column row scroll text button toggle field number slider dropdown list separator`; fluent props: `.gap() .title() .dim() .mono() .label() .min() .max() .step() .selected()`, `.prop(name, value)`; `node(t, id)` / `custom(t, id)` for vocabulary newer than the SDK |
| v0.1 nodes | `section(id, title, children...).open(b).header(nodes...).onToggle(fn)`, `badge(text).color(c)`, `vector(id, x, y, z).labels(..).step(..).mixed(..)`, `color(id, r, g, b)`, `picker(id, text, options).label(..).search(b).placeholder(..).wide()` with `option(value).text(..).detail(..).badge(..).color(..)`, `value(label, text).live() / .warn() / .dim() / .badge(..)`, `spacer()` |
| v0.1 props of the v0 nodes | `number(..).slider().integer().mixed(b)`, `slider(..).width(points)` (v0.2), `toggle(..).mixed(b)`, `field(..).placeholder(..)`, `button(..).ghost() / .danger()`, `list(id, List.of(item(text).detail(..).badge(..).color(..).badges(..), "plain"))` `.selectedMany(..).multi().onPick((index, mode) -> ...)`; `indexed("c3.Speed", "c")` for ids made at run time |
| events | on the node: `.onClick(fn)`, `.onChange(fn)`, `.onSelect(fn)`, `.onSubmit(fn)`, `.onToggle(fn)` (handlers may throw; also inside a section's header); or `on(nodeId, fn)` in `start` |
| commands | `@Command("id")` on a method, or `command(id, fn)` |
| services | `@Service("name")` on a method taking nothing or one parameter (a `Map<String, Object>`, a record or a class the params are read into) and returning the answer; or `service(name, method, fn)` |
| state | a field marked `@State` (any record, class, map or list), or override `saveState()` / `restoreState(state)` |
| scene | `editor.scene.entities() / get(id) / set(id, changes) / setName / setPosition / setField` (also with an ordinal); v0.1: `components(entity)` (`ComponentInfo`, values in the editor's order), `componentTypes()` (`ComponentType`, `FieldInfo`), `addComponent(entity, type[, values, index])` (the new index), `removeComponent(entity, component)`, `setComponent(entity, component, field, value)` / `(entity, component, values)`, `moveComponent(entity, index, to)`, `createEntity(new Editor.NewEntity().name(..).mesh(..).position(..).component(type, values))` (the new id), `deleteEntity(ids...)`, `duplicateEntity(id)`, `save()` (`SaveResult`), `isDirty()` (`DirtyState`). A component is an `int` (the index), `Component.at(i)` or `Component.of(type[, ordinal])`; every record keeps `raw` |
| editor | `editor.log.info/warn/error`, `editor.selection.get() / set(ids)`, `editor.assets.list(new Editor.AssetQuery().type(..).folder(..).query(..).limit(..))` (`AssetList`) / `get(path)` (`AssetEntry`; needs `assets.read`), `editor.call(service, method, params)` (also with a result class, and `callAsync`), `editor.callJob(service, method, params, job)` (a call that may answer `{pending, job}`: polled to its result, progress passed on to `job`, cancel forwarded), `editor.publish(topic, data)`, `editor.subscribe(topic, fn)`, `editor.invalidate(view)`, `editor.commands.run(id, args...)` (joined to the id with spaces), `editor.request(method, params)` for anything newer |
| topics | `Editor.SCENE_CHANGED SELECTION_CHANGED SCENE_SAVED ASSETS_CHANGED ASSETS_PROGRESS`, payload records `SceneChange SelectionChange SceneSave AssetsChange AssetProgress` (`Json.as(data, Editor.SceneChange.class)`) |
| assets | `source(x)`, `importer(x)`, `quick(ms)` in `start`; `Assets.Source`, `Assets.Importer`, `Assets.Session`, `Assets.Job`, `Assets.Jobs`, `Assets.ImportJob`, `Assets.Dep`, `Assets.item`, `Assets.license`, `Assets.CC0`, `typeOf`, `formatOf`, `browse`, `page`, `declarations`, `missing`: see below |
| JSON | `Json.parse / write / tree / as / object`: JSON values are `Map`, `List`, `String`, `Long`, `Double`, `Boolean`, `null` |
| errors | `BusException` (unchecked) with `.code` (`not-found`, `denied`, `cancelled`, ...) and `getMessage()` |

Threading: the host runs each call on a virtual thread; a plugin's code runs one call at a time, in the order the
calls arrived. Calls to the editor block; while one waits, other calls to the plugin are served (also a call from
the service you are waiting for), so there is nothing to lock and nothing to deadlock on. The hooks of a source or an
importer run outside that queue, on a virtual thread of their own, so a long import never holds up the plugin.
`System.out` goes to the editor's console (stderr).

## The v0.1 scene methods and nodes: a components panel

```java
package panel;

import static dev.agpu.editor.Ui.*;
import dev.agpu.editor.*;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class ComponentsPanel extends Plugin {
    static final Map<String, String> RUNS = Map.of("GPU", "green", "CPU", "blue", "Mixed", "purple");

    @Override public void start() {
        for (String topic : List.of(Editor.SCENE_CHANGED, Editor.SELECTION_CHANGED, Editor.SCENE_SAVED))
            subscribe(topic, data -> editor.invalidate("components"));
    }

    @Override public Node render(String view) {
        var scene = editor.scene;
        var dirty = scene.isDirty();
        List<Node> rows = new ArrayList<>(List.of(row(
            text("Components").title(),
            spacer(),
            dirty.dirty() ? badge(dirty.unsavedEdits() + " unsaved").color("yellow") : badge("saved").color("green"),
            button("save", "Save").ghost().onClick(scene::save)).gap(6)));
        List<Object> selected = editor.selection.get();
        if (selected.isEmpty()) {
            rows.add(value("Entity", "none selected").dim());
            return column(rows).gap(6);
        }
        Object entity = selected.get(0);
        for (var c : scene.components(entity)) {
            List<Node> fields = new ArrayList<>();
            c.values().forEach((name, v) -> fields.add(v instanceof Number n
                ? number("c" + c.index() + "." + name, n.doubleValue()).label(name).onChange(x -> scene.setComponent(entity, c.index(), name, x))
                : value(name, Json.write(v))));
            fields.add(button("c" + c.index() + ".remove", "Remove").danger().onClick(() -> scene.removeComponent(entity, c.index())));
            rows.add(section("c" + c.index(), c.title(), fields).header(
                badge(c.runs()).color(RUNS.getOrDefault(c.runs(), "gray")),
                toggle("c" + c.index() + ".enabled", "", c.enabled()).onChange(on -> scene.setComponent(entity, c.index(), "enabled", on))));
        }
        rows.add(picker("add", "Add component", scene.componentTypes().stream()
                .map(t -> option(t.type()).text(t.title()).detail(t.category()).badge(t.runs())).toList())
            .onChange(type -> scene.addComponent(entity, type)));
        return column(rows).gap(6);
    }
}
```

plugin.json needs `"capabilities": ["scene.read", "scene.write"]` and the view. `hosts/jvm/demo/hello-jvm` has this
view beside its `main` one (a toggle, number, vector / colour or field per value).

## Write an asset source in 20 lines

A source is something to browse and import from: a folder, an archive, a website (CONTRACT.md, "Asset sources and
importers (v0.1)"). Extend `Assets.Source`, say what the items are and how to get one, and offer it in `start`:

```java
package notes;

import dev.agpu.editor.*;
import java.nio.file.*;
import java.util.List;

public class NotesSource extends Plugin {
    @Override public void start() { source(new Notes()); }

    static class Notes extends Assets.Source {
        @Override public String kind() { return "notes"; }                 // unique among running plugins
        @Override public String title() { return "Folder of notes"; }      // locations(): "folder" unless you say "file:.zip" or "url"

        @Override public void open(Assets.Session s) {                     // optional: check the location, say what it is
            if (!Files.isDirectory(s.path())) throw new BusException("unavailable", s.location + " is not a folder");
            s.license = Assets.CC0;                                         // or Assets.license("CC-BY-4.0").withAttribution("...")
        }

        @Override public List<Assets.Item> items(Assets.Session s) throws Exception {   // every item; the id must be stable
            try (var files = Files.list(s.path())) {
                return files.filter(f -> f.toString().endsWith(".txt"))
                    .map(f -> Assets.item(f.getFileName().toString()).size(f.toFile().length()).thumbnail(false)).toList();
            }
        }

        @Override public List<Path> fetchItem(Assets.Session s, Assets.Item item, Path into, Assets.Job job) throws Exception {
            return List.of(Files.copy(s.path().resolve(item.id), job.wrote(into.resolve(item.id)), StandardCopyOption.REPLACE_EXISTING));
        }
    }
}
```

That is the whole source. The SDK answers the contract's eight methods from it:

- **handles**: `open` makes one per call; a method called with one the plugin does not know answers `not-found`
  (after a hot reload or a host restart the registry opens again by itself);
- **`list`**: folders (with counts) come from the items' paths (`Assets.item("models/crate.glb")` is listed in
  `models`), a query matches every word in the name at any depth, `types` filters, paging is by `cursor` / `limit`
  (200 by default) in a stable order;
- **`describe`**, **`thumbnail`**, **`close`**: defaults (the item as listed, no picture, nothing); override
  `describe(session, item)` to add `metadata` / `files` (`item.with(key, value)`) or a complete `dependsOn`,
  `thumbnail(session, item, size, into)` to write a PNG or JPEG under `into` and return its path;
- **`fetch`**: unknown ids fail before anything is written; paths are checked to be under `into` and answered
  relative to it with `format` and `role` (`fetchItem` may return several paths: the first is the main file, the
  others sidecars);
- **errors**: a `BusException` goes out as it is; a `NoSuchFileException` is `unavailable` in `open`, `not-found`
  elsewhere; a missing member of the params is `bad-params`;
- **long work**: every hook runs as a job. One that takes more than 1.5 s (`quick(ms)`) answers `{pending: true,
  job}` and is polled; `job.progress(done, total, message)` reports, `job.check()` throws `cancelled` once the job
  was cancelled (a cancel also interrupts the job's thread), files named with `job.wrote(path)` are removed on a
  cancel. In `open`, the job is `session.job()`.

A source with an index of its own overrides `list(session, path, query, types)` (return an `Assets.Listing`
unpaged, the SDK pages; `Assets.browse` is the default) and `item(session, id)`; one that must see a whole batch at
once overrides `fetch(session, items, into, job)` and returns `Assets.SourceFile`s. Keep per-mount files in
`session.cache` (`session.cacheFile("index.json")`): that folder survives sessions; anything else for one mount goes
in `session.state`.

plugin.json must list what the code offers; the host prints the exact entries that are missing when the plugin
loads (`Assets.declarations(plugin)` returns them all):

```json
{ "provides":     [{ "service": "source-notes", "methods": ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"] }],
  "assetSources": [{ "kind": "notes", "title": "Folder of notes", "service": "source-notes", "locations": ["folder"],
                     "conformance": { "location": "fixture" } }] }
```

Check it: `agpu-assets conformance <plugin folder>`. A working one: `examples/sources-in-seven/Editor/jar-source`
(the resources of a Java archive, read with `java.util.jar` and its manifest).

## Write an importer

An importer turns one foreign format into files the engine reads:

```java
package upper;

import dev.agpu.editor.*;
import java.nio.file.*;
import java.util.List;
import java.util.Locale;

public class UpperImporter extends Plugin {
    @Override public void start() { importer(new Upper()); }

    static class Upper extends Assets.Importer {
        @Override public String id() { return "upper"; }                     // its full name is "<plugin id>/upper"
        @Override public String title() { return "Upper-case text"; }
        @Override public List<String> formats() { return List.of("txt"); }  // file extensions, or "<family>.<ext>"
        @Override public String produces() { return "text"; }               // the main asset type
        @Override public String version() { return "1"; }                   // change it and old imports are offered again

        @Override public Assets.Probe probe(Path file, String format) throws Exception {   // optional and cheap: is this a file for me?
            byte[] head = Files.readAllBytes(file);
            for (int i = 0; i < Math.min(head.length, 512); i++) if (head[i] == 0) return Assets.Probe.no("binary");
            return Assets.Probe.yes();
        }

        @Override public void importFile(Assets.ImportJob job) throws Exception {
            String text = Files.readString(job.file);
            job.write(".txt", text.toUpperCase(Locale.ROOT), "text", true);    // <into>/<item name>.txt, named in the answer
            if (text.isEmpty()) job.warn("the file is empty");
        }
    }
}
```

`job` (an `Assets.ImportJob`) carries the call: `job.file`, `job.format`, `job.into`, `job.target` (the project
folder `into` stands for), `job.options` / `job.option(name, fallback)`, `job.item`, `job.name`, `job.source`,
`job.siblings` / `job.sibling(format, role)` (the item's sidecar files), `job.deps` / `job.dep(id, name, type)` (what
its dependencies became: `dep.asset("texture")` is the imported file's project path, `dep.raw(null)` the fetched raw
file). It builds the answer: `job.write(name, text or bytes, type, main)`; `job.path(name, type, main)` for a
converter that writes the file itself (removed if the job is cancelled); `job.asset(path, type, main)` to name a file
written some other way; `job.warn(text)`; `job.targetPath("wood.png")` for a produced file that names another one. A
name that starts with a dot is an extension: `".png"` is `<item name>.png`. `probe` answers an `Assets.Probe`
(`yes()`, `no(reason)`); one that throws is a "no". A missing raw file answers `not-found` before your code runs.

```json
{ "provides":  [{ "service": "import-upper", "methods": ["probe", "import", "poll", "cancel"] }],
  "importers": [{ "id": "upper", "title": "Upper-case text", "service": "import-upper", "version": "1",
                  "formats": ["txt"], "produces": "text", "priority": 0,
                  "conformance": { "files": { "txt": "fixture/hello.txt" } } }] }
```

## Tests

From `editor-rs/`: `lockf -k .build.lock sh sdk/jvm/tests/run.sh` (javac only, no Gradle, nothing from the
network): the builders, every editor wrapper's wire shape, a source and an importer through the helper (jobs,
cancel, errors), and every `java` block of this file: they are the files under `tests/readme/`, compiled with the
tests, checked to be exactly this text, then loaded and called, so they cannot rot. Kotlin:
`hosts/jvm/test/kotlin.py` compiles and drives `hosts/jvm/test/hello-kotlin` (v0.1 nodes and a scene call). The
host's own test: `hosts/dotnet/test/drive.py --eco jvm`.

## Files

- `src/main/java/dev/agpu/editor/`: `Ui` (builders and node types), `Plugin`, `Editor` (wrappers, records, topics),
  `Assets` (sources, importers, jobs), `Json`, `BusException`,
  the annotations `@Command`, `@Service`, `@State`; `hosting/` is what the host uses (`BusLink`, `PluginBinding`,
  `Gate`), not for plugin authors.
- `build.gradle.kts`, `settings.gradle.kts`: the Gradle project plugins include. The host does not use Gradle to
  build the SDK for itself: `hosts/jvm/run.sh` compiles these sources with `javac` together with the host.

Build it alone: `lockf -k ../../.build.lock ../../hosts/jvm/gradlew --no-daemon -p . jar` (JAVA_HOME must be a JDK 21+).
