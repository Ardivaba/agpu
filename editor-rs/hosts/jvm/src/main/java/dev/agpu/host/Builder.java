package dev.agpu.host;

import java.io.File;
import java.io.IOException;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.ToolProvider;

/**
 * Builds a plugin. Two steps, each only when needed:
 * <ol>
 * <li><b>sync</b> (Gradle, when a build file changed or on first use): `gradlew agpuSync` with our init script
 *     resolves the plugin's Maven dependencies the normal way and writes what the build looks like to
 *     build/agpu/sync.txt (source folders, classpaths, compiler options, whether plain javac can build it).</li>
 * <li><b>compile</b> (when a source changed, and on every reload): for a plain Java project the JDK's compiler runs
 *     inside this process against the classpath Gradle resolved (a reload is then a few hundred ms and needs no
 *     Gradle daemon); a project with Kotlin, annotation processors or anything else is compiled by Gradle
 *     (`gradlew classes`) and its output folders are copied.</li>
 * </ol>
 * Every build gets a folder of its own, build/agpu/classes/&lt;n&gt;, so the running code's class files are never
 * overwritten. build/agpu/stamp remembers which folder matches which sources, so a start without changes builds
 * nothing.
 */
final class Builder {
    private Builder() {}

    /** @param classpath what the class loader gets: the classes folder first, then resources and dependency jars */
    record Result(boolean ok, Path classes, List<Path> classpath, String error, long ms, String how) {}

    private static final Path HOST_DIR = hostDir();
    private static final String[] BUILD_FILES = {"build.gradle.kts", "build.gradle", "settings.gradle.kts", "settings.gradle", "gradle.properties", "gradle.lockfile", "gradle/libs.versions.toml"};

    /** hosts/jvm: where gradlew and the init script are. The host's jar is hosts/jvm/build/host/agpu-host.jar. */
    private static Path hostDir() {
        String env = System.getenv("AGPU_HOST_JVM");
        if (env != null) return Path.of(env);
        try {
            Path jar = Path.of(Builder.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            return jar.getParent().getParent().getParent();
        } catch (Exception e) {
            return Path.of(".").toAbsolutePath();
        }
    }

    /** What sync.txt says. */
    private static final class Sync {
        boolean fast;
        String release = "";
        final List<Path> sources = new ArrayList<>(), resources = new ArrayList<>(), compile = new ArrayList<>(), runtime = new ArrayList<>(), output = new ArrayList<>();
        final List<String> args = new ArrayList<>();

        static Sync read(Path file) throws IOException {
            Sync s = new Sync();
            for (String line : Files.readAllLines(file)) {
                int eq = line.indexOf('=');
                if (eq < 0) continue;
                String key = line.substring(0, eq), value = line.substring(eq + 1);
                switch (key) {
                    case "fast" -> s.fast = value.equals("true");
                    case "release" -> s.release = value;
                    case "src" -> s.sources.add(Path.of(value));
                    case "res" -> s.resources.add(Path.of(value));
                    case "compile" -> s.compile.add(Path.of(value));
                    case "runtime" -> s.runtime.add(Path.of(value));
                    case "out" -> s.output.add(Path.of(value));
                    case "arg" -> s.args.add(value);
                    default -> { }
                }
            }
            return s;
        }
    }

    static Result build(Slot slot, boolean force) throws Exception {
        long started = System.nanoTime();
        Path dir = Path.of(slot.dir);
        Path agpu = dir.resolve("build/agpu");
        Path syncFile = agpu.resolve("sync.txt");
        if (!Files.exists(dir.resolve("build.gradle.kts")) && !Files.exists(dir.resolve("build.gradle")))
            return new Result(false, null, List.of(), "no build.gradle.kts in " + dir, 0, "");

        String how = "";
        boolean justSynced = false;
        if (!Files.exists(syncFile) || buildFilesNewer(dir, syncFile)) {
            justSynced = true;
            String problem = gradle(dir, "agpuSync");
            if (problem != null) return new Result(false, null, List.of(), problem, ms(started), "gradle");
            if (!Files.exists(syncFile)) return new Result(false, null, List.of(), "gradle ran but wrote no " + syncFile + " (is the `java` plugin applied?)", ms(started), "gradle");
            // Gradle writes the lock file after our task ran: stamp the sync as newer than everything it produced.
            Files.setLastModifiedTime(syncFile, java.nio.file.attribute.FileTime.fromMillis(System.currentTimeMillis()));
            how = "gradle sync + ";
        }
        Sync sync = Sync.read(syncFile);
        boolean gradleCompiled = justSynced && !sync.fast; // the sync run compiled it already (agpuSync depends on classes then)
        if ("0".equals(System.getenv("AGPU_JVM_FAST"))) sync.fast = false; // always compile with Gradle

        // Does the newest build still match the sources?
        String fingerprint = fingerprint(dir, sync, syncFile);
        Path stamp = agpu.resolve("stamp");
        Path classesRoot = agpu.resolve("classes");
        int last = 0;
        if (Files.exists(stamp)) {
            List<String> lines = Files.readAllLines(stamp);
            if (lines.size() >= 2) {
                try { last = Integer.parseInt(lines.get(0).trim()); } catch (NumberFormatException e) { last = 0; }
                Path classes = classesRoot.resolve(String.valueOf(last));
                if (!force && lines.get(1).equals(fingerprint) && Files.isDirectory(classes))
                    return new Result(true, classes, classpath(classes, sync), "", 0, "up to date");
            }
        }
        if (Files.isDirectory(classesRoot))
            try (Stream<Path> kids = Files.list(classesRoot)) {
                for (Path k : (Iterable<Path>) kids::iterator)
                    try { last = Math.max(last, Integer.parseInt(k.getFileName().toString())); } catch (NumberFormatException e) { /* not ours */ }
            }
        Path classes = classesRoot.resolve(String.valueOf(last + 1));
        Files.createDirectories(classes);

        String problem;
        if (sync.fast) {
            how += "javac in the host";
            problem = javac(dir, sync, classes);
        } else {
            how += "gradle classes";
            problem = gradleCompiled ? null : gradle(dir, "classes");
            if (problem == null) for (Path out : sync.output) if (Files.isDirectory(out)) copyTree(out, classes);
        }
        if (problem != null) {
            deleteTree(classes);
            return new Result(false, null, List.of(), problem, ms(started), how);
        }
        Files.writeString(stamp, (last + 1) + "\n" + fingerprint + "\n");
        long ms = ms(started);
        Main.log(slot.id + ": built in " + ms + " ms (" + how + ")");
        return new Result(true, classes, classpath(classes, sync), "", ms, how);
    }

    /**
     * After host.init: compiles the plugin once in the background and throws the result away, so the compiler's
     * classes are loaded and warm when the first edit comes. Without it the first reload pays for that.
     */
    static void warmUp(Slot slot) {
        if ("0".equals(System.getenv("AGPU_WARM"))) return;
        Thread t = new Thread(() -> {
            try {
                Path dir = Path.of(slot.dir);
                Path syncFile = dir.resolve("build/agpu/sync.txt");
                if (!Files.exists(syncFile) || buildFilesNewer(dir, syncFile)) return;
                Sync sync = Sync.read(syncFile);
                if (!sync.fast) return;
                long started = System.nanoTime();
                Path scratch = dir.resolve("build/agpu/warm");
                Files.createDirectories(scratch);
                javac(dir, sync, scratch);
                deleteTree(scratch);
                Main.log(slot.id + ": compiler warmed up in " + ms(started) + " ms");
            } catch (Throwable e) {
                Main.log(slot.id + ": warm-up: " + e);
            }
        }, "warm-up " + slot.id);
        t.setDaemon(true);
        t.setPriority(Thread.MIN_PRIORITY);
        t.start();
    }

    /** A build's folder is no longer loaded: delete it, unless it is the newest one (the next start loads that). */
    static void discard(Slot slot, Path classes) {
        try {
            Path stamp = Path.of(slot.dir).resolve("build/agpu/stamp");
            if (classes == null) return;
            if (Files.exists(stamp) && Files.readAllLines(stamp).get(0).trim().equals(classes.getFileName().toString())) return;
            deleteTree(classes);
        } catch (Exception e) { /* housekeeping only */ }
    }

    private static long ms(long started) { return (System.nanoTime() - started) / 1_000_000; }

    private static List<Path> classpath(Path classes, Sync sync) {
        List<Path> cp = new ArrayList<>();
        cp.add(classes);
        if (sync.fast) for (Path r : sync.resources) if (Files.isDirectory(r)) cp.add(r);
        for (Path r : sync.runtime) if (!isSdk(r) && Files.exists(r)) cp.add(r);
        return cp;
    }

    /** The SDK comes from the host (one copy for everybody), whatever the plugin's build put on its classpath. */
    private static boolean isSdk(Path p) { return p.getFileName().toString().startsWith("agpu-editor-sdk"); }

    private static boolean buildFilesNewer(Path dir, Path than) throws IOException {
        long t = Files.getLastModifiedTime(than).toMillis();
        for (String name : BUILD_FILES) {
            Path f = dir.resolve(name);
            if (f.equals(than)) continue;
            if (Files.exists(f) && Files.getLastModifiedTime(f).toMillis() > t) return true;
        }
        return false;
    }

    /** Names, sizes and times of everything that goes into the classes: sources, resources, the synced build. */
    private static String fingerprint(Path dir, Sync sync, Path syncFile) throws IOException {
        long hash = 1125899906842597L;
        List<Path> roots = new ArrayList<>(sync.sources);
        roots.addAll(sync.resources);
        if (!sync.fast && Files.isDirectory(dir.resolve("src"))) { roots.clear(); roots.add(dir.resolve("src")); }
        int count = 0;
        for (Path root : roots) {
            if (!Files.isDirectory(root)) continue;
            List<Path> files;
            try (Stream<Path> walk = Files.walk(root)) { files = walk.filter(Files::isRegularFile).sorted().toList(); }
            for (Path f : files) {
                hash = 31 * hash + f.toString().hashCode();
                hash = 31 * hash + Files.getLastModifiedTime(f).toMillis();
                hash = 31 * hash + Files.size(f);
                count++;
            }
        }
        hash = 31 * hash + Files.getLastModifiedTime(syncFile).toMillis();
        return count + ":" + Long.toHexString(hash);
    }

    // ---- javac, in this process

    private static String javac(Path dir, Sync sync, Path classes) throws IOException {
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) return "this Java runtime has no compiler (a JRE?): run the host on a JDK, or it cannot build plugins";
        List<File> sources = new ArrayList<>();
        for (Path root : sync.sources) {
            if (!Files.isDirectory(root)) continue;
            try (Stream<Path> walk = Files.walk(root)) {
                walk.filter(f -> f.toString().endsWith(".java")).sorted().forEach(f -> sources.add(f.toFile()));
            }
        }
        if (sources.isEmpty()) return "no .java files under " + sync.sources;

        StringBuilder cp = new StringBuilder(System.getProperty("java.class.path")); // the host's jar: the SDK
        for (Path p : sync.compile) if (!isSdk(p)) cp.append(File.pathSeparator).append(p);
        List<String> options = new ArrayList<>(List.of("-d", classes.toString(), "-cp", cp.toString(), "-encoding", "UTF-8", "-proc:none", "-g", "-nowarn", "-Xlint:none"));
        if (!sync.release.isEmpty()) { options.add("--release"); options.add(sync.release); }
        for (String a : sync.args) if (!options.contains(a)) options.add(a);

        DiagnosticCollector<JavaFileObject> diagnostics = new DiagnosticCollector<>();
        StringWriter other = new StringWriter();
        boolean ok;
        try (StandardJavaFileManager files = compiler.getStandardFileManager(diagnostics, Locale.ROOT, StandardCharsets.UTF_8)) {
            ok = compiler.getTask(other, files, diagnostics, options, null, files.getJavaFileObjectsFromFiles(sources)).call();
        }
        if (ok) return null;
        StringBuilder errors = new StringBuilder();
        int shown = 0;
        for (Diagnostic<? extends JavaFileObject> d : diagnostics.getDiagnostics()) {
            if (d.getKind() != Diagnostic.Kind.ERROR) continue;
            if (shown++ == 8) break;
            String file = d.getSource() == null ? "" : dir.relativize(Path.of(d.getSource().toUri())).toString();
            if (errors.length() > 0) errors.append('\n');
            errors.append(file).append(':').append(d.getLineNumber()).append(": error: ").append(d.getMessage(Locale.ROOT).lines().findFirst().orElse(""));
        }
        if (errors.length() == 0) errors.append(other.toString().isBlank() ? "javac failed" : other.toString().trim());
        return errors.toString();
    }

    // ---- gradle, as a child process

    /** Runs a Gradle task of the plugin's build. Returns null, or what went wrong. */
    private static String gradle(Path dir, String task) throws Exception {
        Path gradlew = HOST_DIR.resolve("gradlew");
        Path init = HOST_DIR.resolve("agpu.init.gradle");
        if (!Files.exists(gradlew)) return "the Gradle wrapper is missing: " + gradlew;
        List<String> command = new ArrayList<>();
        // The team's build lock (CONTRACT.md): taken only when the environment names it, see README.md.
        String lock = System.getenv("AGPU_BUILD_LOCK");
        if (lock != null && !lock.isEmpty()) command.addAll(List.of("lockf", "-k", lock));
        command.addAll(List.of(gradlew.toString(), "-p", dir.toString(), "--init-script", init.toString(), "-q", "--console=plain"));
        // No daemon is left behind unless asked for (a daemon makes Gradle builds much faster).
        if ("1".equals(System.getenv("AGPU_GRADLE_DAEMON"))) command.add("--daemon");
        else command.addAll(List.of("--no-daemon", "-Pkotlin.compiler.execution.strategy=in-process")); // no Kotlin daemon either
        // Dependencies were edited since the lock file was written: pin the new set, as NuGet does for packages.lock.json.
        // AGPU_LOCKED=1 keeps the lock file as it is (the build then fails if it does not match).
        Path lockFile = dir.resolve("gradle.lockfile");
        if (Files.exists(lockFile) && buildFilesNewer(dir, lockFile) && !"1".equals(System.getenv("AGPU_LOCKED"))) command.add("--write-locks");
        command.add(task);
        ProcessBuilder pb = new ProcessBuilder(command).directory(dir.toFile()).redirectErrorStream(true);
        pb.redirectInput(ProcessBuilder.Redirect.from(new File("/dev/null")));
        pb.environment().put("JAVA_HOME", System.getProperty("java.home"));
        if (System.getenv("AGPU_SDK_JVM") == null) pb.environment().put("AGPU_SDK_JVM", HOST_DIR.resolve("../../sdk/jvm").normalize().toString());
        Process process = pb.start();
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        if (!process.waitFor(15, TimeUnit.MINUTES)) { process.destroyForcibly(); return "gradle " + task + " did not finish in 15 minutes"; }
        if (process.exitValue() == 0) return null;
        return gradleErrors(output, dir);
    }

    /** The lines that say what failed: compiler errors, or Gradle's "What went wrong" paragraph. */
    private static String gradleErrors(String output, Path dir) {
        List<String> picked = new ArrayList<>();
        boolean wrong = false;
        for (String raw : output.split("\n")) {
            String line = raw.strip().replace(dir + File.separator, "");
            if (line.startsWith("* What went wrong")) { wrong = true; continue; }
            if (line.startsWith("* Try") || line.startsWith("* Get more help")) wrong = false;
            boolean compilerError = line.contains(": error: ") || line.startsWith("e: ");
            if ((wrong && !line.isEmpty() || compilerError) && !picked.contains(line)) picked.add(line);
            if (picked.size() == 10) break;
        }
        // Compiler errors first.
        picked.sort(Comparator.comparing(l -> l.contains(": error: ") || l.startsWith("e: ") ? 0 : 1));
        return picked.isEmpty() ? output.strip() : String.join("\n", picked);
    }

    private static void copyTree(Path from, Path to) throws IOException {
        try (Stream<Path> walk = Files.walk(from)) {
            for (Path p : (Iterable<Path>) walk::iterator) {
                Path target = to.resolve(from.relativize(p).toString());
                if (Files.isDirectory(p)) Files.createDirectories(target);
                else Files.copy(p, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.COPY_ATTRIBUTES);
            }
        }
    }

    private static void deleteTree(Path root) throws IOException {
        if (!Files.exists(root)) return;
        try (Stream<Path> walk = Files.walk(root)) {
            for (Path p : walk.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(p);
        }
    }
}
