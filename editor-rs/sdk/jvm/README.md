# A&GPU editor SDK for the JVM (Maven ecosystem)

What a JVM editor plugin references: `dev.agpu:agpu-editor-sdk:0.1.0` (package `dev.agpu.editor`). Written in Java
21 with no dependencies; used the same way from Java and Kotlin (verified with both, see `../../hosts/jvm`).
The host that loads plugins is in `../../hosts/jvm` (how reload, start-up and tests work is written there).
Protocol and rules: `../../CONTRACT.md`.

## A complete plugin (Java)

A plugin is a Gradle project in `<project>/Editor/jvm/`.

`plugin.json` (`entry` is the main source file):

```json
{ "id": "counter", "name": "Counter", "version": "0.1.0",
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
dependencies { compileOnly("dev.agpu:agpu-editor-sdk:0.1.0") }   // provided by the host at run time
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

Names are the same words in every language's SDK (see CONTRACT.md, Status); here in Java casing.

| | |
|---|---|
| define | `class X extends Plugin`; `start()`, `stop()`, `render(view)`, `onEvent(view, id, kind, value)` (fallback) |
| UI builders (`Ui`, named after the wire types) | `column row scroll text button toggle field number slider dropdown list separator`, `custom(t, id)`; fluent props: `.gap() .title() .dim() .mono() .label() .min() .max() .step() .selected()`, `.prop(name, value)` |
| events | on the node: `.onClick(fn)`, `.onChange(fn)`, `.onSelect(fn)`, `.onSubmit(fn)` (handlers may throw); or `on(nodeId, fn)` in `start` |
| commands | `@Command("id")` on a method, or `command(id, fn)` |
| services | `@Service("name")` on a method taking nothing or one parameter (a `Map<String, Object>`, a record or a class the params are read into) and returning the answer; or `service(name, method, fn)` |
| state | a field marked `@State` (any record, class, map or list), or override `saveState()` / `restoreState(state)` |
| editor | `editor.log.info/warn/error`, `editor.scene.entities() / get(id) / set(id, changes) / setName / setPosition / setField`, `editor.selection.get() / set(ids)`, `editor.call(service, method, params)` (also with a result class, and `callAsync` returning a `CompletableFuture`), `editor.publish(topic, data)`, `editor.subscribe(topic, fn)`, `editor.invalidate(view)`, `editor.commands.run(id)`, `editor.request(method, params)` for anything newer |
| JSON | `Json.parse / write / tree / as / object`: JSON values are `Map`, `List`, `String`, `Long`, `Double`, `Boolean`, `null` |
| errors | `BusException` (unchecked) with `.code` and `getMessage()` |

Threading: the host runs each call on a virtual thread; a plugin's code runs one call at a time, in the order the
calls arrived. Calls to the editor block; while one waits, other calls to the plugin are served (also a call from
the service you are waiting for), so there is nothing to lock and nothing to deadlock on. `System.out` goes to the
editor's console (stderr).

## Files

- `src/main/java/dev/agpu/editor/`: `Ui` (builders and node types), `Plugin`, `Editor`, `Json`, `BusException`,
  the annotations `@Command`, `@Service`, `@State`; `hosting/` is what the host uses (`BusLink`, `PluginBinding`,
  `Gate`), not for plugin authors.
- `build.gradle.kts`, `settings.gradle.kts`: the Gradle project plugins include. The host does not use Gradle to
  build the SDK for itself: `hosts/jvm/run.sh` compiles these sources with `javac` together with the host.

Build it alone: `lockf -k ../../.build.lock ../../hosts/jvm/gradlew --no-daemon -p . jar` (JAVA_HOME must be a JDK 21+).
