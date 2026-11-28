# The JVM extension host (Maven ecosystem: Java, Kotlin)

One process that loads every plugin under `<project>/Editor/jvm/` and speaks bus protocol v0 (`../../CONTRACT.md`)
on its stdio. The SDK plugins reference is `../../sdk/jvm` (how to write a plugin in Java or Kotlin and add a Maven
dependency is written there). Owner: **managed**. State on 28 Nov 2026: `agpu-bus conformance` 15/15, own driver
49/49, Kotlin plugin test 9/9.

## Layout

| | |
|---|---|
| `run.sh` | what `hosts.json` starts: finds a JDK 21+ (`AGPU_JAVA`, `JAVA_HOME`, `PATH`, Homebrew's openjdk, `/usr/libexec/java_home`; a `JAVA_HOME` that is older, as on this machine, is skipped), compiles host + SDK with `javac` into `build/host/agpu-host.jar` when missing or stale, then `exec`s `java`. `run.sh --version` is the toolchain probe. Exit 127 with a clear message when no JDK 21+ is found |
| `src/main/java/dev/agpu/host/Main.java` | the reader loop, `host.*`, routing of `plugin.*`, our requests to the editor |
| `.../Wire.java` | framing (one JSON object per line), the only place that knows the transport |
| `.../Slot.java` | one plugin: its class loader, load, reload, dispatch |
| `.../Builder.java`, `agpu.init.gradle` | building a plugin: Gradle for dependencies, `javac` inside the host for sources |
| `gradlew`, `gradle/wrapper/` | the Gradle wrapper the host runs plugins' builds with (8.11.1; plugins need no wrapper of their own) |
| `demo/hello-jvm/` | the contract's demo plugin (Java), with `org.apache.commons:commons-text:1.12.0` from Maven Central (pinned, with `commons-lang3`, in `gradle.lockfile`) |
| `test/` | `probe-jvm/` (slow, failing and relaying services), `hello-kotlin/` + `kotlin.py` (a Kotlin plugin end to end); the driver is `../dotnet/test/drive.py --eco jvm` |

Gradle was not installed with Homebrew: the wrapper was generated from the Gradle 8.11.1 distribution that was
already in `~/.gradle/wrapper/dists`, and uses that. Every Gradle run is `--no-daemon` (and Kotlin compiles
in-process), so nothing stays running.

## Build, run, test

Heavy commands go through the team's build lock, from `editor-rs/`:

```sh
lockf -k .build.lock python3 hosts/dotnet/test/drive.py --eco jvm            # 49 checks; --cold wipes the work copies' build output first
lockf -k .build.lock python3 hosts/dotnet/test/drive.py --eco jvm --no-dependency --env AGPU_JVM_FAST=0   # the Gradle-only path
lockf -k .build.lock python3 hosts/jvm/test/kotlin.py                        # Kotlin plugin (first run downloads the Kotlin Gradle plugin)
lockf -k .build.lock target/debug/agpu-bus conformance hosts/jvm/demo/hello-jvm
```

By hand: `hosts/jvm/run.sh` and type messages, e.g. `{"id":1,"method":"host.ping","params":{}}`.
`AGPU_BUS_TRACE=1` logs every message on stderr. The driver works on copies under `test/work/` (ignored by git).

## Threads, and why nothing deadlocks

- The **reader** (main thread) reads lines, answers `host.ping` itself, completes the futures of our own requests
  and starts a **virtual thread** for everything else. It never runs plugin code (ping measured at 0.1 to 1 ms
  during a blocked plugin call).
- A plugin's code runs **one call at a time, in arrival order**: each plugin has a `Gate`, a FIFO turnstile whose
  tickets the reader hands out as it reads the calls. A call that waits for the editor (`editor.call`,
  `editor.scene...`) steps out of the gate and queues again when the answer is there. So plugin code is written
  blocking and without locks, and a handler waiting for the editor does not block its plugin: `saveState`, a
  render, or a `plugin.call` from the very service it is waiting for are served meanwhile.
- A plugin that throws answers `plugin-error` with the exception's class and message; the stack trace goes to
  stderr. `BusException` from plugin code is passed on with its own code.
- `System.out` is redirected to stderr at start, so a plugin's `println` cannot corrupt the protocol.

## Hot reload

`plugin.reload` builds, creates a new `URLClassLoader` over the new classes and the dependency jars (parent: the
host's loader, which has the SDK), creates and starts the new instance, then switches inside the old code's gate;
the editor's `saveState` before and `restoreState` after carry the state.

- **The old code keeps answering during the build.**
- **Any failure keeps the old code**: a compile error (`{ok: false, error: <the compiler's lines>}`), a constructor
  or `start` that throws, and also a `restoreState` that throws: the previous load is kept until the new one has
  taken the state, and comes back (with its state) if it cannot.
- **Unloading is verified**: the old loader is closed and the host logs `the old code is unloaded` once the GC has
  collected it (the driver requires that line for every retired load).
- Every build goes to a folder of its own (`build/agpu/classes/<n>`), so the running code's class files are never
  overwritten; `build/agpu/stamp` remembers which folder matches which sources, so a start without changes
  compiles nothing.

**Two steps, each only when needed:**

1. **Sync** (Gradle; first use, and whenever `build.gradle(.kts)`, `settings.gradle(.kts)`, `gradle.properties`,
   `gradle.lockfile` or `gradle/libs.versions.toml` changed): `gradlew --no-daemon --init-script agpu.init.gradle
   agpuSync` resolves the dependencies the normal way and writes `build/agpu/sync.txt` (source folders,
   classpaths, compiler options, whether plain `javac` can build the project). The plugin's build files need
   nothing for this. When the build file is newer than `gradle.lockfile`, `--write-locks` is passed.
2. **Compile**: a plain Java project (no Kotlin/Groovy/Scala plugin, no annotation processors) is compiled by the
   **JDK's compiler inside the host** (`javax.tools`) against the classpath Gradle resolved. After `host.init` a
   low-priority thread compiles each plugin once and discards the result, so the compiler is warm for the first
   edit. Anything else is compiled by Gradle (`gradlew classes`) and its output folders are copied.

Measured on this machine (M-series, hello-jvm, `drive.py`; edit to live = saveState + reload + restoreState + render):

| | edit to live | of which build | swap |
|---|---|---|---|
| javac in the host, steady state (median) | **56 to 75 ms** | 49 to 68 ms | 2 ms |
| javac in the host, first reload after start (warmed up) | 71 to 115 ms | 57 to 98 ms | 2 ms |
| the same without the warm-up (`AGPU_WARM=0`) | 334 ms | 321 ms | 2 ms |
| Gradle only, no daemon (`AGPU_JVM_FAST=0`) | 3470 ms | 3465 ms | 2 ms |
| a Kotlin plugin (Gradle, no daemon, compiler in-process) | 6250 ms | | |
| after adding a Maven dependency (Gradle sync + javac) | 3270 ms (7000 with the download) | | |

## Start-up time

Cold start to `host.init` answered, both plugins already built: **80 ms** median through `run.sh` (59 ms with no
plugins; the bare JVM starting and exiting with these flags is 43 ms). A fresh copy of a plugin costs one Gradle
sync at init (3.5 to 4 s without a daemon; 20 s for two plugins from nothing with downloads), during which
`host.ping` answers.

What keeps it down:
- **No build tool on the start path.** The host and SDK are compiled once with `javac` into one jar; `run.sh`
  starts no other process when that jar is current (shell built-ins only; the chosen JDK's path is cached in
  `build/host/java`, because asking a JDK for its version costs a JVM start) and `exec`s `java`. Gradle is not
  started at all when a plugin's sync and classes are current.
- **Class-data sharing for the host's own classes**: `-XX:+AutoCreateSharedArchive -XX:SharedArchiveFile=build/host/agpu-host.jsa`
  (the JVM writes the archive at its first exit and checks it itself afterwards): 91 ms -> 80 ms.
- **`-XX:TieredStopAtLevel=1 -XX:+UseSerialGC -XX:-UsePerfData`**: no C2 compiler threads, the GC with the
  cheapest start, no perf-data file: 80 ms -> 75 ms. (C1-only code is slower at peak; editor plugins run on events,
  and the in-host `javac` is still at 50 to 70 ms per compile. `AGPU_JAVA_OPTS` overrides.)
- **No JSON library, no reflection at start**: `Json.java` is a 300-line parser/writer in the SDK; the host has no
  dependencies at all, so its class path is one jar.
- **macOS's `/usr/bin/java` stub is skipped** (it looks up the JDK on every start); the real JDK path is used.
- The compiler is warmed up on a background thread only after init has been answered.

## Environment

| variable | effect |
|---|---|
| `AGPU_JAVA` | the `java` executable to use (JDK 21+) |
| `AGPU_JAVA_OPTS` | extra JVM options, after the defaults |
| `AGPU_SDK_JVM` | where `sdk/jvm` is, for the plugins' `settings.gradle.kts` (the host sets it for its Gradle runs) |
| `AGPU_BUILD_LOCK` | a lock file: Gradle runs are wrapped in `lockf -k <file>`. Not set by default, because a host started by a command that already holds the lock (the driver, conformance) would wait for itself |
| `AGPU_JVM_FAST=0` | always compile with Gradle |
| `AGPU_WARM=0` | no compiler warm-up after init |
| `AGPU_GRADLE_DAEMON=1` | let Gradle use its daemon (much faster Gradle runs; the daemon stays: `gradlew --stop`) |
| `AGPU_LOCKED=1` | never pass `--write-locks` |
| `AGPU_BUS_TRACE=1` | log every message on stderr |

plugin.json key this host reads besides the contract's: `class` (the plugin class, e.g. `hello.Hello`; default: the
one concrete class in the build output that extends `Plugin`).

## Not done yet

- Kotlin (and anything else Gradle compiles) reloads in seconds, not milliseconds: the next step is the Kotlin
  compiler (`kotlin-compiler-embeddable`, already resolved by Gradle) in a class loader inside the host, the same
  way `javac` is used now.
- Maven `pom.xml` projects: only Gradle builds are read (the plan lists both).
- Annotation processors switch a project to the Gradle path; they could run in the in-host `javac`.
- Dependency jars are loaded again with every reload (a new class loader over all of them); a parent loader for the
  jars, kept while the classpath is unchanged, would keep their JIT-compiled code.
- Windows and Linux: `run.sh` is POSIX shell and `lockf` is BSD; nothing here was run outside macOS.
- Debugger attach (`AGPU_JAVA_OPTS=-agentlib:jdwp=...`) was not tried.
