package dev.agpu.editor;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.NotDirectoryException;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

/**
 * Asset sources and importers (CONTRACT.md, "Asset sources and importers (v0.1)"): write only your logic.
 * <pre>
 * class Notes extends Assets.Source {
 *     {@literal @}Override public String kind() { return "notes"; }
 *     {@literal @}Override public List&lt;Assets.Item&gt; items(Assets.Session s) throws Exception { ... Assets.item("a.txt") ... }
 *     {@literal @}Override public List&lt;Path&gt; fetchItem(Assets.Session s, Assets.Item item, Path into, Assets.Job job) throws Exception { ... }
 * }
 * // in start():  source(new Notes());
 * </pre>
 * The SDK does the rest of the contract: handles ({@code not-found} for one it does not know), {@code list} with
 * folders derived from the items' paths, the query, the {@code types} filter and paging, {@code describe}, the shape
 * of {@code fetch}'s answer, the licence object, params checks ({@code bad-params}), a missing location
 * ({@code unavailable}), and long work: every call runs as a job that answers in place when it is quick and
 * {@code {pending, job}} when it is not, with {@code poll} and {@code cancel}.
 */
public final class Assets {
    private Assets() {}

    public static final List<String> TYPES = List.of("model", "texture", "material", "sound", "scene", "shader", "component", "font", "text", "other");
    public static final List<String> SOURCE_METHODS = List.of("open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel");
    public static final List<String> IMPORTER_METHODS = List.of("probe", "import", "poll", "cancel");
    /** Items per {@code list} answer when the caller gives no limit. */
    public static final int PAGE = 200;
    /** A call that takes longer answers {@code {pending, job}}; well under the bus timeout (10 s). */
    public static final long QUICK_MILLIS = 1500;

    private static final Map<String, String> TYPE_OF = new HashMap<>();
    static {
        Map<String, String> byType = new LinkedHashMap<>();
        byType.put("model", "glb gltf fbx obj dae blend ply stl 3ds usd usda usdc usdz abc");
        byType.put("texture", "png jpg jpeg tga bmp gif psd hdr exr tif tiff webp dds ktx ktx2 svg");
        byType.put("sound", "wav mp3 ogg flac aiff aif m4a opus");
        byType.put("material", "mtl mat");
        byType.put("scene", "prefab unity scene");
        byType.put("shader", "glsl vert frag comp hlsl wgsl shader");
        byType.put("component", "gs");
        byType.put("font", "ttf otf woff woff2");
        byType.put("text", "txt md json yaml yml xml csv");
        byType.forEach((kind, extensions) -> { for (String e : extensions.split(" ")) TYPE_OF.put(e, kind); });
    }

    private static String lastPart(String name) {
        String slashed = name.replace('\\', '/');
        return slashed.substring(slashed.lastIndexOf('/') + 1);
    }

    private static boolean hasExtension(String base) {
        String trimmed = base.replaceAll("^\\.+|\\.+$", "");
        return trimmed.contains(".");
    }

    /** The format token of a file name: its extension in lower case without the dot ({@code bin} when it has none). */
    public static String formatOf(String name) {
        String base = lastPart(name);
        return hasExtension(base) ? base.substring(base.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT) : "bin";
    }

    /** The asset type usual for a format ({@code png} -> {@code texture}), {@code other} when unknown. The same table in every SDK. */
    public static String typeOf(String format) {
        String f = format.toLowerCase(Locale.ROOT);
        String kind = TYPE_OF.get(f);
        if (kind == null) kind = TYPE_OF.get(f.substring(f.lastIndexOf('.') + 1));
        return kind == null ? "other" : kind;
    }

    // ---- data ----

    /** A licence. id: an SPDX id where one exists ({@code CC0-1.0}, {@code CC-BY-4.0}), else a name of your own.
     * redistributable false: the files may ship inside a built game but must not be passed on as assets. */
    public record License(String id, boolean redistributable, String name, String url, String text, String attribution) {
        public License withName(String name) { return new License(id, redistributable, name, url, text, attribution); }
        public License withUrl(String url) { return new License(id, redistributable, name, url, text, attribution); }
        public License withText(String text) { return new License(id, redistributable, name, url, text, attribution); }
        public License withAttribution(String attribution) { return new License(id, redistributable, name, url, text, attribution); }
        public License notRedistributable() { return new License(id, false, name, url, text, attribution); }
        public Map<String, Object> toJson() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("id", id);
            if (name != null) out.put("name", name);
            if (url != null) out.put("url", url);
            if (text != null) out.put("text", text);
            out.put("redistributable", redistributable);
            if (attribution != null) out.put("attribution", attribution);
            return out;
        }
    }

    /** A redistributable licence with this id. */
    public static License license(String id) { return new License(id, true, null, null, null, null); }

    public static final License CC0 = license("CC0-1.0").withName("Creative Commons Zero 1.0").withUrl("https://creativecommons.org/publicdomain/zero/1.0/");

    /** One item of a source. Only the id is required (stable: a path inside the pack, a GUID; never a counter). */
    public static final class Item {
        public final String id;
        public String name, path, type, format, revision;
        public Long size;
        /** Ids of other items of the same source it needs; null = not given. */
        public List<String> dependsOn;
        public License license;
        /** False: do not ask for one. */
        public Boolean thumbnail;
        /** Any other member (metadata, files, ...). */
        public final Map<String, Object> more = new LinkedHashMap<>();

        Item(String id) {
            this.id = id;
            String slashed = id.replace('\\', '/'), last = lastPart(id);
            format = formatOf(last);
            name = hasExtension(last) ? last.substring(0, last.lastIndexOf('.')) : last;
            path = slashed.contains("/") ? slashed.substring(0, slashed.lastIndexOf('/')) : "";
            type = typeOf(format);
        }

        public Item name(String name) { this.name = name; return this; }
        public Item path(String path) { this.path = path; return this; }
        public Item type(String type) { this.type = type; return this; }
        public Item format(String format) { this.format = format; this.type = typeOf(format); return this; }
        public Item size(long size) { this.size = size; return this; }
        public Item dependsOn(String... ids) { this.dependsOn = new ArrayList<>(Arrays.asList(ids)); return this; }
        public Item dependsOn(Collection<String> ids) { this.dependsOn = new ArrayList<>(ids); return this; }
        public Item revision(String revision) { this.revision = revision; return this; }
        public Item license(License license) { this.license = license; return this; }
        public Item thumbnail(boolean thumbnail) { this.thumbnail = thumbnail; return this; }
        public Item with(String key, Object value) { more.put(key, value); return this; }

        Item copy() {
            Item c = new Item(id);
            c.name = name; c.path = path; c.type = type; c.format = format; c.revision = revision; c.size = size;
            c.dependsOn = dependsOn == null ? null : new ArrayList<>(dependsOn);
            c.license = license; c.thumbnail = thumbnail; c.more.putAll(more);
            return c;
        }

        public Map<String, Object> toJson() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("id", id); out.put("name", name); out.put("path", path); out.put("type", type); out.put("format", format);
            if (size != null) out.put("size", size);
            if (dependsOn != null) out.put("dependsOn", new ArrayList<>(dependsOn));
            if (revision != null) out.put("revision", revision);
            if (license != null) out.put("license", license.toJson());
            if (thumbnail != null) out.put("thumbnail", thumbnail);
            out.putAll(more);
            return out;
        }
    }

    /** An item from its id. Left out: format = the id's extension, type = the usual one for it, name = the id's last
     * part without its extension, path (the folder it is listed in) = the id's folder. */
    public static Item item(String id) { return new Item(id); }

    /** A folder of a source's own tree, with the number of items below it. */
    public record Folder(String path, String name, Integer count) {
        public Map<String, Object> toJson() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("path", path);
            out.put("name", name);
            if (count != null) out.put("count", count);
            return out;
        }
    }

    /** One fetched file (for {@link Source#fetch}): path relative to into or absolute under it, role main or sidecar. */
    public record SourceFile(String id, Path path, String format, String role) {
        public static SourceFile main(String id, Path path) { return new SourceFile(id, path, null, "main"); }
        public static SourceFile sidecar(String id, Path path) { return new SourceFile(id, path, null, "sidecar"); }
    }

    // ---- long work: {pending, job}, poll, cancel ----

    /** What long work is given: report with {@link #progress}, look at {@link #cancelled} (or let {@link #check} throw)
     * between steps, and name the files it writes with {@link #wrote} so that a cancel removes them. */
    public static class Job {
        private static final SecureRandom RANDOM = new SecureRandom();
        final String id;
        private volatile boolean stop;
        private final CountDownLatch done = new CountDownLatch(1);
        private volatile Object result;
        private volatile BusException error;
        private volatile Map<String, Object> progress;
        private final List<Path> files = new ArrayList<>();
        volatile Editor editor;
        volatile Thread worker;

        public Job() { id = hex(6); }

        public String id() { return id; }
        public boolean cancelled() { return stop; }
        /** The editor, for calls this work makes (another plugin's service, with {@link Editor#callJob}). */
        public Editor editor() { return editor; }

        /** Throws the {@code cancelled} error once the job was cancelled. */
        public void check() { if (stop) throw new BusException("cancelled", "the job was cancelled"); }

        public void progress(double done, double total, String message) {
            Map<String, Object> state = new LinkedHashMap<>();
            state.put("done", done);
            state.put("total", total);
            if (message != null && !message.isEmpty()) state.put("message", message);
            progress = state;
        }

        /** Names a file the work writes: a cancel removes it. Returns the path. */
        public Path wrote(Path path) {
            synchronized (files) { files.add(path); }
            return path;
        }

        public void cancel() {
            stop = true;
            Thread t = worker;
            if (t != null) t.interrupt();
        }
    }

    static String hex(int bytes) {
        byte[] b = new byte[bytes];
        Job.RANDOM.nextBytes(b);
        return HexFormat.of().formatHex(b);
    }

    /** Work a job runs. */
    @FunctionalInterface
    public interface Work {
        Object run(Job job) throws Exception;
    }

    /** The contract's code for an error: a BusException as it is, a missing file as {@code missing} (unavailable in
     * open, not-found elsewhere), anything else plugin-error. */
    static BusException failure(Throwable error, String missing) {
        if (error instanceof UncheckedIOException u) error = u.getCause();
        if (error instanceof BusException b) return b;
        if (error instanceof InterruptedException) return new BusException("cancelled", "the job was cancelled");
        if (error instanceof NoSuchFileException || error instanceof java.io.FileNotFoundException || error instanceof NotDirectoryException)
            return new BusException(missing, "no such file: " + error.getMessage());
        String text = error.getMessage();
        return new BusException("plugin-error", text == null || text.isEmpty() ? error.getClass().getSimpleName() : error.getClass().getSimpleName() + ": " + text);
    }

    /** Runs work on a virtual thread of its own (so a long import never blocks probe or poll of the same plugin).
     * {@link #run} answers the work's result when it finishes within {@link #quickMillis}, else {@code {pending, job}}. */
    public static final class Jobs {
        public volatile long quickMillis = QUICK_MILLIS;
        private final Map<String, Job> jobs = new ConcurrentHashMap<>();

        public Object run(Work work) throws Exception { return run(work, new Job(), "not-found"); }

        public Object run(Work work, Job job, String missing) throws Exception {
            job.worker = Thread.ofVirtual().start(() -> {
                try {
                    Object result = work.run(job);
                    job.check();
                    job.result = result;
                } catch (Throwable e) {
                    BusException failed = job.stop ? new BusException("cancelled", "the job was cancelled") : failure(e, missing);
                    job.error = failed;
                    if (failed.code.equals("cancelled")) {
                        synchronized (job.files) { for (Path p : job.files) try { Files.deleteIfExists(p); } catch (IOException ignored) {} }
                    } else if (failed.code.equals("plugin-error")) {
                        System.err.println("[jvm sdk] job failed: " + failed.getMessage());
                        e.printStackTrace();
                    }
                } finally {
                    job.worker = null;
                    job.done.countDown();
                }
            });
            if (job.done.await(quickMillis, TimeUnit.MILLISECONDS)) return finish(job);
            jobs.put(job.id, job);
            return Json.object("pending", true, "job", job.id);
        }

        private static Object finish(Job job) {
            if (job.error != null) throw job.error;
            return job.result;
        }

        private Job find(Object params) {
            Object id = params instanceof Map<?, ?> m ? m.get("job") : params;
            Job job = id == null ? null : jobs.get(String.valueOf(id));
            if (job == null) throw new BusException("not-found", "unknown job " + Json.write(id));
            return job;
        }

        /** The contract's poll: {@code {done: false, progress?}}, or {@code {done: true, result}}, or the work's error. */
        public Object poll(Object params) {
            Job job = find(params);
            if (job.done.getCount() > 0) {
                Map<String, Object> progress = job.progress;
                return progress == null ? Json.object("done", false) : Json.object("done", false, "progress", progress);
            }
            jobs.remove(job.id);
            return Json.object("done", true, "result", Json.tree(finish(job)));
        }

        /** The contract's cancel: the job stops at its next check, removes what it wrote, and its next poll answers {@code cancelled}. */
        public Object cancel(Object params) {
            find(params).cancel();
            return Json.object();
        }
    }

    static String need(Map<String, Object> params, String name) {
        Object v = params.get(name);
        if (v == null) throw new BusException("bad-params", name + ": is missing");
        if (!(v instanceof String s) || s.isEmpty()) throw new BusException("bad-params", name + ": has the wrong type");
        return s;
    }

    /** path (absolute, or relative to base) as a {@code /} path relative to base; one outside it is refused. */
    static String inside(Path base, Path path, String what) {
        Path full = path.isAbsolute() ? path : base.resolve(path);
        Path realBase = real(base), realFull = real(full);
        Path relative = realBase.relativize(realFull);
        if (relative.startsWith("..") || relative.isAbsolute() || !realFull.startsWith(realBase))
            throw new BusException("plugin-error", what + " wrote outside its folder: " + path);
        return relative.toString().replace('\\', '/');
    }

    private static Path real(Path p) {
        try { return p.toRealPath(); }
        catch (IOException e) {
            Path parent = p.toAbsolutePath().normalize().getParent();
            try { return parent == null ? p.toAbsolutePath().normalize() : parent.toRealPath().resolve(p.getFileName()); }
            catch (IOException e2) { return p.toAbsolutePath().normalize(); }
        }
    }

    // ---- sources ----

    /** One opened location: what open was given, what it answers, and anything the source keeps for it ({@link #state}). */
    public static final class Session {
        public final String handle, kind;
        /** As the registry resolved it: an absolute path or a URL. */
        public final String location;
        public final Map<String, Object> options;
        /** A folder of this mount on this machine that survives sessions. */
        public final Path cache;
        /** Default: the location's last part. */
        public String title;
        /** Changes when the source's content may have changed. */
        public String revision;
        public License license;
        /** {@code {items: n, byType?: {model: 3}}}. */
        public Map<String, Object> counts;
        /** Whatever the source keeps for this session. */
        public Object state;
        Job job;
        List<Item> items;
        Map<String, Item> index = new HashMap<>();

        Session(String handle, String kind, String location, Map<String, Object> options, Path cache) {
            this.handle = handle; this.kind = kind; this.location = location; this.options = options; this.cache = cache;
        }

        /** The location as a path. */
        public Path path() { return Path.of(location); }
        /** A mount option, or the fallback. */
        public Object option(String name, Object fallback) { Object v = options.get(name); return v == null ? fallback : v; }
        /** The job while open runs (progress for a long open), else null. */
        public Job job() { return job; }
        /** A path inside this mount's cache folder; its folders are made. */
        public Path cacheFile(String... parts) throws IOException {
            Path p = cache;
            for (String part : parts) p = p.resolve(part);
            Files.createDirectories(p.getParent());
            return p;
        }
    }

    /**
     * An asset source kind. Extend it, say the {@link #kind}, and override what your source needs:
     * <ul>
     * <li>{@link #open}: check the location, set title / revision / license / counts, keep what you need in
     *     {@code session.state}. Throw {@code BusException("unavailable", ...)} when it cannot be reached (a
     *     {@link NoSuchFileException} becomes that by itself) and {@code BusException("denied", ...)} without credentials.</li>
     * <li>{@link #items}: every item, for sources small enough to list whole; the SDK keeps the list for the session and
     *     answers list and describe from it. A source with an index of its own overrides {@link #list} and {@link #item}.</li>
     * <li>{@link #describe}, {@link #thumbnail}, {@link #close}.</li>
     * <li>{@link #fetchItem}: write the item's raw files under into; return their paths (the first is the main file, the
     *     others sidecars). A source that must see a whole batch at once overrides {@link #fetch}.</li>
     * </ul>
     * The hooks run on a virtual thread of their own, never inside the plugin's gate: they may block.
     */
    public abstract static class Source {
        /** {@code [a-z0-9][a-z0-9-]*}, unique among running plugins. */
        public abstract String kind();
        public String title() { return kind(); }
        /** What a location is: {@code folder}, {@code file:.<ext>}, {@code url}. */
        public List<String> locations() { return List.of("folder"); }
        /** The mount's options: {@code [{name, type, default, title}]}. */
        public List<Map<String, Object>> options() { return List.of(); }
        /** Default: {@code source-<kind>}. Several kinds may share one service. */
        public String service() { return "source-" + kind(); }
        /** {@code {"location": "<relative to the plugin folder>"}} for {@code agpu-assets conformance}. */
        public Map<String, Object> conformance() { return null; }

        public void open(Session session) throws Exception {
            if (!locations().contains("url") && !Files.exists(session.path()))
                throw new BusException("unavailable", session.location + " does not exist");
        }

        public List<Item> items(Session session) throws Exception {
            throw new BusException("plugin-error", getClass().getSimpleName() + ": write items(session), or list(session, path, query, types) and item(session, id)");
        }

        /** (items, folders) for one folder of the source, unpaged, in a stable order. */
        public Listing list(Session session, String path, String query, List<String> types) throws Exception {
            return browse(everything(session), path, query, types);
        }

        /** The item with this id as list gives it; not-found otherwise. */
        public Item item(Session session, String id) throws Exception {
            everything(session);
            synchronized (session) {
                Item found = session.index.get(id);
                if (found == null) throw new BusException("not-found", "no item '" + id + "' in this source");
                return found;
            }
        }

        public Item describe(Session session, Item item) throws Exception { return item; }

        /** Write a PNG or JPEG under into and return its path; null: no picture. */
        public Path thumbnail(Session session, Item item, int size, Path into) throws Exception { return null; }

        public List<Path> fetchItem(Session session, Item item, Path into, Job job) throws Exception {
            throw new BusException("plugin-error", getClass().getSimpleName() + ": write fetchItem(session, item, into, job)");
        }

        public List<SourceFile> fetch(Session session, List<Item> items, Path into, Job job) throws Exception {
            List<SourceFile> files = new ArrayList<>();
            for (int done = 0; done < items.size(); done++) {
                Item one = items.get(done);
                job.progress(done, items.size(), one.name);
                job.check();
                List<Path> produced = fetchItem(session, one, into, job);
                for (int position = 0; produced != null && position < produced.size(); position++)
                    files.add(new SourceFile(one.id, produced.get(position), null, position == 0 ? "main" : "sidecar"));
            }
            return files;
        }

        public void close(Session session) throws Exception {}

        final List<Item> everything(Session session) throws Exception {
            synchronized (session) {
                if (session.items == null) {
                    List<Item> found = new ArrayList<>(items(session));
                    found.sort(Comparator.comparing((Item i) -> i.path).thenComparing(i -> i.name.toLowerCase(Locale.ROOT)).thenComparing(i -> i.id));
                    Map<String, Item> index = new HashMap<>();
                    for (Item i : found) index.put(i.id, i);
                    session.index = index;
                    session.items = found;
                }
                return session.items;
            }
        }

        /** This kind's entry of {@code assetSources} in plugin.json. */
        public Map<String, Object> declaration() {
            Map<String, Object> made = Json.object("kind", kind(), "title", title(), "service", service(), "locations", new ArrayList<>(locations()));
            if (!options().isEmpty()) made.put("options", Json.tree(options()));
            if (conformance() != null) made.put("conformance", Json.tree(conformance()));
            return made;
        }
    }

    /** What {@link Source#list} answers: the items directly in the folder (or the query's matches) and its sub-folders. */
    public record Listing(List<Item> items, List<Folder> folders) {}

    /** The contract's list over a whole list of items. Folders come from the items' paths, each with the number of
     * items below it; a query matches every word in the name, at any depth. */
    public static Listing browse(List<Item> items, String path, String query, List<String> types) {
        String folder = path == null ? "" : path.replaceAll("^/+|/+$", "");
        String prefix = folder.isEmpty() ? "" : folder + "/";
        String[] words = query == null || query.isBlank() ? new String[0] : query.toLowerCase(Locale.ROOT).trim().split("\\s+");
        List<Item> here = new ArrayList<>();
        Map<String, Integer> counts = new TreeMap<>();
        for (Item i : items) {
            if (!i.path.equals(folder) && !i.path.startsWith(prefix)) continue;
            boolean wanted = types == null || types.isEmpty() || types.contains(i.type);
            if (words.length > 0) {
                String name = i.name.toLowerCase(Locale.ROOT);
                if (wanted && Arrays.stream(words).allMatch(name::contains)) here.add(i);
            } else if (i.path.equals(folder)) {
                if (wanted) here.add(i);
            } else {
                String first = i.path.substring(prefix.length()).split("/", 2)[0];
                counts.merge(first, 1, Integer::sum);
            }
        }
        List<Folder> folders = new ArrayList<>();
        if (words.length == 0) counts.forEach((name, count) -> folders.add(new Folder(prefix + name, name, count)));
        return new Listing(here, folders);
    }

    /** One page of a stable list: the cursor is the number of items already given; next is null at the end. */
    public record Page<T>(List<T> items, String next) {}

    public static <T> Page<T> page(List<T> items, Object cursor, Object limit) {
        int start, size;
        try {
            start = cursor == null || "".equals(cursor) ? 0 : cursor instanceof Number n ? n.intValue() : Integer.parseInt(String.valueOf(cursor));
            size = limit == null ? PAGE : limit instanceof Number n ? n.intValue() : Integer.parseInt(String.valueOf(limit));
        } catch (NumberFormatException e) {
            throw new BusException("bad-params", "cursor / limit: not a number");
        }
        if (start < 0 || size < 1) throw new BusException("bad-params", "cursor / limit: out of range");
        int from = Math.min(start, items.size()), to = Math.min(start + size, items.size());
        return new Page<>(new ArrayList<>(items.subList(from, to)), start + size < items.size() ? String.valueOf(start + size) : null);
    }

    static final class SourceService {
        final String name;
        final Jobs jobs;
        final Map<String, Source> kinds = new LinkedHashMap<>();
        final Map<String, Object[]> sessions = new ConcurrentHashMap<>();

        SourceService(String name, Jobs jobs) { this.name = name; this.jobs = jobs; }

        Object call(String method, Object raw, Editor editor) throws Exception {
            Map<String, Object> p = Editor.map(raw);
            switch (method) {
                case "poll": return jobs.poll(p);
                case "cancel": return jobs.cancel(p);
                default: break;
            }
            Job job = new Job();
            job.editor = editor;
            return jobs.run(j -> switch (method) {
                case "open" -> open(p, j);
                case "list" -> list(p);
                case "describe" -> describe(p);
                case "thumbnail" -> thumbnail(p);
                case "fetch" -> fetch(p, j);
                case "close" -> close(p);
                default -> throw new BusException("unknown-method", name + " has no method '" + method + "'");
            }, job, method.equals("open") ? "unavailable" : "not-found");
        }

        Object[] session(Map<String, Object> p) {
            String handle = need(p, "handle");
            Object[] found = sessions.get(handle);
            if (found == null) throw new BusException("not-found", "unknown handle '" + handle + "'");
            return found;
        }

        Object open(Map<String, Object> p, Job job) throws Exception {
            Source source;
            synchronized (kinds) {
                source = p.get("kind") instanceof String k ? kinds.get(k) : kinds.size() == 1 ? kinds.values().iterator().next() : null;
            }
            if (source == null) throw new BusException("bad-params", "kind: " + name + " offers " + String.join(", ", new TreeMap<>(kinds).keySet()) + ", not " + Json.write(p.get("kind")));
            String location = need(p, "location");
            Object options = p.get("options");
            if (options != null && !(options instanceof Map)) throw new BusException("bad-params", "options: an object is needed");
            Path cache = Path.of(need(p, "cache"));
            if (!Files.isDirectory(cache)) throw new BusException("bad-params", "cache: must be an existing folder");
            Session session = new Session(source.kind() + "-" + hex(8), source.kind(), location, Editor.map(options), cache);
            session.job = job;
            source.open(session);
            session.job = null;
            job.check();
            sessions.put(session.handle, new Object[] { source, session });
            Map<String, Object> result = Json.object("handle", session.handle, "title", session.title != null ? session.title : lastPart(location.replaceAll("/+$", "")));
            if (session.revision != null) result.put("revision", session.revision);
            if (session.license != null) result.put("license", session.license.toJson());
            if (session.counts != null) result.put("counts", Json.tree(session.counts));
            else if (session.items != null) {
                Map<String, Object> byType = new TreeMap<>();
                for (Item i : session.items) byType.merge(i.type, 1, (a, b) -> (Integer) a + (Integer) b);
                result.put("counts", Json.object("items", session.items.size(), "byType", byType));
            }
            return result;
        }

        Object list(Map<String, Object> p) throws Exception {
            Object[] found = session(p);
            Object path = p.get("path"), types = p.get("types");
            if ((path != null && !(path instanceof String)) || (types != null && !(types instanceof List)))
                throw new BusException("bad-params", "path: a string, types: an array");
            List<String> wanted = new ArrayList<>();
            if (types instanceof List<?> l) for (Object t : l) wanted.add(String.valueOf(t));
            String query = p.get("query") instanceof String q && !q.isEmpty() ? q : null;
            Listing listing = ((Source) found[0]).list((Session) found[1], path == null ? "" : ((String) path).replaceAll("^/+|/+$", ""), query, types == null ? null : wanted);
            Page<Item> page = page(listing.items(), p.get("cursor"), p.get("limit"));
            List<Object> items = new ArrayList<>(), folders = new ArrayList<>();
            for (Item i : page.items()) items.add(i.toJson());
            for (Folder f : listing.folders()) folders.add(f.toJson());
            Map<String, Object> answer = Json.object("items", items, "folders", folders);
            if (page.next() != null) answer.put("next", page.next());
            return answer;
        }

        Object describe(Map<String, Object> p) throws Exception {
            Object[] found = session(p);
            Source source = (Source) found[0];
            Session session = (Session) found[1];
            Item described = source.describe(session, source.item(session, need(p, "id")).copy());
            Map<String, Object> out = described.toJson();
            out.putIfAbsent("dependsOn", new ArrayList<>());
            return out;
        }

        Object thumbnail(Map<String, Object> p) throws Exception {
            Object[] found = session(p);
            Source source = (Source) found[0];
            Session session = (Session) found[1];
            Item item = source.item(session, need(p, "id"));
            Path into = Path.of(need(p, "into"));
            if (Boolean.FALSE.equals(item.thumbnail)) return Json.object("path", null);
            int size = p.get("size") instanceof Number n ? n.intValue() : 256;
            Path made = source.thumbnail(session, item, size, into);
            if (made == null) return Json.object("path", null);
            Path full = made.isAbsolute() ? made : into.resolve(made);
            inside(into, full, "thumbnail");
            return Json.object("path", full.toString());
        }

        Object fetch(Map<String, Object> p, Job job) throws Exception {
            Object[] found = session(p);
            Source source = (Source) found[0];
            Session session = (Session) found[1];
            if (!(p.get("ids") instanceof List<?> ids)) throw new BusException("bad-params", "ids: is missing");
            Path into = Path.of(need(p, "into"));
            List<Item> items = new ArrayList<>();
            for (Object id : ids) items.add(source.item(session, String.valueOf(id)));   // an unknown id fails before anything is written
            Files.createDirectories(into);
            List<Object> files = new ArrayList<>();
            for (SourceFile f : source.fetch(session, items, into, job)) {
                String relative = inside(into, f.path(), "fetch");
                job.wrote(into.resolve(relative));
                files.add(Json.object("id", f.id(), "path", relative, "format", f.format() != null ? f.format() : formatOf(relative),
                    "role", f.role() != null ? f.role() : "main"));
            }
            return Json.object("files", files);
        }

        Object close(Map<String, Object> p) throws Exception {
            Object[] found = p.get("handle") == null ? null : sessions.remove(String.valueOf(p.get("handle")));
            if (found != null) ((Source) found[0]).close((Session) found[1]);
            return Json.object();
        }
    }

    // ---- importers ----

    /** A raw file of an import: a sibling (sidecar) of the main file, or a dependency's. */
    public record RawFile(String path, String format, String role) {}

    /** What one dependency of the imported item became. */
    public static final class Dep {
        public final String id, name, type;
        /** Its imported files: project-relative paths and types. */
        public final List<Map<String, Object>> assets = new ArrayList<>();
        /** Its fetched raw files (absolute, in the cache). */
        public final List<RawFile> raws = new ArrayList<>();

        Dep(Map<String, Object> data) {
            id = Editor.text(data.get("id")); name = Editor.text(data.get("name")); type = Editor.text(data.get("type"));
            if (data.get("assets") instanceof List<?> l) for (Object o : l) assets.add(Editor.map(o));
            raws.addAll(ImportJob.raws(data.get("raw")));
        }

        /** The project-relative path of its imported file of this type (null = any), or null. */
        public String asset(String type) {
            for (Map<String, Object> a : assets) if (type == null || type.equals(a.get("type"))) return Editor.text(a.get("path"));
            return null;
        }

        /** Its fetched raw file with this role ({@code main} when null), or null. */
        public String raw(String role) {
            String want = role == null ? "main" : role;
            for (RawFile r : raws) if (want.equals(r.role() == null ? "main" : r.role())) return r.path();
            return null;
        }
    }

    /** What {@link Importer#importFile} is given: the contract's params as fields, and helpers that build the answer. */
    public static final class ImportJob extends Job {
        public final Map<String, Object> params;
        public final String importer;
        /** The raw file (read-only: it lives in the cache). */
        public final Path file;
        public final String format;
        /** Write the engine files here. */
        public final Path into;
        /** The project folder into stands for. */
        public final String target;
        public final Map<String, Object> options, item, source;
        /** The item's name: every produced file is named after it. */
        public final String name;
        /** The item's other raw files (sidecars). */
        public final List<RawFile> siblings;
        public final List<Dep> deps = new ArrayList<>();
        final List<Map<String, Object>> produced = new ArrayList<>();
        final List<String> warnings = new ArrayList<>();

        ImportJob(Map<String, Object> p) {
            params = p;
            importer = p.get("importer") instanceof String s ? s : "";
            file = Path.of(need(p, "file"));
            String f = p.get("format") instanceof String s && !s.isEmpty() ? s : formatOf(file.toString());
            format = f.toLowerCase(Locale.ROOT);
            into = Path.of(need(p, "into"));
            target = p.get("target") instanceof String t ? t.replaceAll("^/+|/+$", "") : "";
            options = Editor.map(p.get("options"));
            item = Editor.map(p.get("item"));
            source = Editor.map(p.get("source"));
            siblings = raws(p.get("siblings"));
            if (p.get("deps") instanceof List<?> l) for (Object d : l) deps.add(new Dep(Editor.map(d)));
            String base = file.getFileName().toString();
            name = item.get("name") instanceof String n && !n.isEmpty() ? n : base.contains(".") ? base.substring(0, base.lastIndexOf('.')) : base;
        }

        static List<RawFile> raws(Object list) {
            List<RawFile> out = new ArrayList<>();
            if (list instanceof List<?> l) for (Object o : l) {
                Map<String, Object> m = Editor.map(o);
                out.add(new RawFile(Editor.text(m.get("path")), Editor.text(m.get("format")), Editor.text(m.get("role"))));
            }
            return out;
        }

        /** An option of the project for this importer, or the fallback. */
        public Object option(String name, Object fallback) { Object v = options.get(name); return v == null ? fallback : v; }

        private String relative(String name) { return name.startsWith(".") ? this.name + name : name; }

        /** The absolute path of a file to write: {@code path(".png")} is {@code <into>/<item name>.png}, {@code path("textures/a.png")}
         * a name of your own. It is removed if the job is cancelled; with a type it is also named in the answer. */
        public Path path(String name, String type, boolean main) throws IOException {
            String rel = relative(name);
            Path full = into.resolve(rel);
            inside(into, full, "import");
            Files.createDirectories(full.getParent());
            wrote(full);
            if (type != null) asset(Path.of(rel), type, main);
            return full;
        }

        public Path path(String name) throws IOException { return path(name, null, false); }

        /** Writes bytes as path(name), named in the answer; the type defaults to the usual one for the extension. */
        public Path write(String name, byte[] data, String type, boolean main) throws IOException {
            Path full = path(name, type != null ? type : typeOf(formatOf("x" + name)), main);
            Files.write(full, data);
            return full;
        }

        public Path write(String name, String text, String type, boolean main) throws IOException {
            return write(name, text.getBytes(java.nio.charset.StandardCharsets.UTF_8), type, main);
        }

        public Path write(String name, String text) throws IOException { return write(name, text, null, false); }

        /** Names a produced file (absolute, or relative to into) in the answer. */
        public void asset(Path path, String type, boolean main) {
            String rel = inside(into, path, "import");
            produced.removeIf(a -> rel.equals(a.get("path")));
            Map<String, Object> entry = Json.object("path", rel, "type", type);
            if (main) entry.put("main", true);
            produced.add(entry);
        }

        public void warn(String text) { warnings.add(text); }

        /** How a produced file names another one: project-relative ({@code <target>/wood.png}). */
        public String targetPath(String relative) {
            String r = relative.replaceAll("^/+", "");
            return target.isEmpty() ? r : target + "/" + r;
        }

        /** The path of the item's other raw file with this format and role (null = any), or null. */
        public String sibling(String format, String role) {
            for (RawFile s : siblings) if ((format == null || format.equals(s.format())) && (role == null || role.equals(s.role()))) return s.path();
            return null;
        }

        /** The dependency with this item id, name (case-insensitive) and type (null = any), or null. */
        public Dep dep(String id, String name, String type) {
            for (Dep d : deps)
                if ((id == null || id.equals(d.id)) && (type == null || type.equals(d.type)) && (name == null || name.equalsIgnoreCase(d.name))) return d;
            return null;
        }
    }

    /** The answer of probe. */
    public record Probe(boolean ok, String type, Map<String, Object> details, String reason) {
        public static Probe yes() { return new Probe(true, null, null, null); }
        public static Probe yes(Map<String, Object> details) { return new Probe(true, null, details, null); }
        public static Probe no(String reason) { return new Probe(false, null, null, reason); }
        public static Probe of(boolean ok) { return ok ? yes() : no("not a file this importer reads"); }
        Map<String, Object> toJson(String produces) {
            Map<String, Object> out = Json.object("ok", ok);
            if (ok) out.put("type", type != null ? type : produces);
            if (details != null) out.put("details", Json.tree(details));
            if (!ok) out.put("reason", reason != null ? reason : "not a file this importer reads");
            return out;
        }
    }

    /** An importer: one foreign format into engine files. Extend it, give {@link #id} and {@link #formats}, write
     * {@link #importFile} (see {@link ImportJob}) and, where the extension does not say enough, {@link #probe}. */
    public abstract static class Importer {
        /** Unique within the plugin; its full name is {@code <plugin id>/<id>}. */
        public abstract String id();
        public String title() { return id(); }
        /** File extensions, or {@code <family>.<ext>}. */
        public abstract List<String> formats();
        /** The main asset type. */
        public String produces() { return "other"; }
        /** Change it and assets imported with the old one are offered for re-import. */
        public String version() { return "1"; }
        public int priority() { return 0; }
        /** Default: {@code import-<id>}; several importers may share one service. */
        public String service() { return "import-" + id(); }
        /** {@code {"files": {"<format>": "<relative path>"}}} for {@code agpu-assets conformance}. */
        public Map<String, Object> conformance() { return null; }
        /** Cheap: look at the header, do not convert. An exception is a "no" with its text as the reason. */
        public Probe probe(Path file, String format) throws Exception { return Probe.yes(); }
        public abstract void importFile(ImportJob job) throws Exception;

        /** This importer's entry of {@code importers} in plugin.json. */
        public Map<String, Object> declaration() {
            Map<String, Object> made = Json.object("id", id(), "title", title(), "service", service(), "version", version(),
                "formats", new ArrayList<>(formats()), "produces", produces(), "priority", priority());
            if (conformance() != null) made.put("conformance", Json.tree(conformance()));
            return made;
        }
    }

    static final class ImporterService {
        final String name;
        final Jobs jobs;
        final Map<String, Importer> importers = new LinkedHashMap<>();

        ImporterService(String name, Jobs jobs) { this.name = name; this.jobs = jobs; }

        Importer pick(Map<String, Object> p) {
            synchronized (importers) {
                Importer found = p.get("importer") instanceof String id ? importers.get(id) : importers.size() == 1 ? importers.values().iterator().next() : null;
                if (found == null) throw new BusException("bad-params", "importer: " + name + " offers " + String.join(", ", new TreeMap<>(importers).keySet()) + ", not " + Json.write(p.get("importer")));
                return found;
            }
        }

        Object call(String method, Object raw, Editor editor) throws Exception {
            Map<String, Object> p = Editor.map(raw);
            switch (method) {
                case "poll": return jobs.poll(p);
                case "cancel": return jobs.cancel(p);
                case "probe": return probe(p);
                case "import": return run(p, editor);
                default: throw new BusException("unknown-method", name + " has no method '" + method + "'");
            }
        }

        Object probe(Map<String, Object> p) {
            Importer importer = pick(p);
            Path file = Path.of(need(p, "file"));
            if (!Files.isRegularFile(file)) return Json.object("ok", false, "reason", "no such file: " + file);
            String format = (p.get("format") instanceof String f && !f.isEmpty() ? f : formatOf(file.toString())).toLowerCase(Locale.ROOT);
            try {
                Probe answer = importer.probe(file, format);
                return (answer == null ? Probe.yes() : answer).toJson(importer.produces());
            } catch (BusException e) {
                if (!e.code.equals("plugin-error")) throw e;
                return Json.object("ok", false, "reason", e.getMessage());
            } catch (Exception e) {   // a file the importer cannot read is a "no", not a failure
                return Json.object("ok", false, "reason", e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
            }
        }

        Object run(Map<String, Object> p, Editor editor) throws Exception {
            Importer importer = pick(p);
            Path file = Path.of(need(p, "file"));
            Path into = Path.of(need(p, "into"));
            if (!Files.isRegularFile(file)) throw new BusException("not-found", "no such file: " + file);
            Files.createDirectories(into);
            ImportJob job = new ImportJob(p);
            job.editor = editor;
            return jobs.run(j -> {
                importer.importFile(job);
                if (job.produced.isEmpty()) throw new BusException("plugin-error", "importer " + importer.id() + " produced no asset");
                if (job.produced.stream().noneMatch(a -> Boolean.TRUE.equals(a.get("main")))) job.produced.get(0).put("main", true);
                return Json.object("assets", new ArrayList<>(job.produced), "warnings", new ArrayList<>(job.warnings));
            }, job, "not-found");
        }
    }

    // ---- registering on a plugin, and plugin.json ----

    /** The sources, importers and jobs of one plugin. */
    static final class Registry {
        final Jobs jobs = new Jobs();
        final Map<String, SourceService> sources = new LinkedHashMap<>();
        final Map<String, ImporterService> importers = new LinkedHashMap<>();
    }

    static void register(Plugin plugin, Source source) {
        if (source.kind() == null || source.kind().isEmpty()) throw new IllegalArgumentException(source.getClass().getSimpleName() + ": set kind()");
        Registry r = plugin.assets;
        SourceService service = r.sources.get(source.service());
        if (service == null) {
            SourceService made = service = new SourceService(source.service(), r.jobs);
            r.sources.put(made.name, made);
            for (String method : SOURCE_METHODS) serve(plugin, made.name, method, raw -> made.call(method, raw, plugin.editor));
        }
        synchronized (service.kinds) { service.kinds.put(source.kind(), source); }
    }

    static void register(Plugin plugin, Importer importer) {
        if (importer.id() == null || importer.id().isEmpty() || importer.formats().isEmpty())
            throw new IllegalArgumentException(importer.getClass().getSimpleName() + ": set id() and formats()");
        Registry r = plugin.assets;
        ImporterService service = r.importers.get(importer.service());
        if (service == null) {
            ImporterService made = service = new ImporterService(importer.service(), r.jobs);
            r.importers.put(made.name, made);
            for (String method : IMPORTER_METHODS) serve(plugin, made.name, method, raw -> made.call(method, raw, plugin.editor));
        }
        synchronized (service.importers) { service.importers.put(importer.id(), importer); }
    }

    @FunctionalInterface
    interface Call { Object run(Object params) throws Exception; }

    /** The method runs outside the plugin's gate: a long job never holds up poll, probe or the plugin's views. */
    private static void serve(Plugin plugin, String service, String method, Call call) {
        Function<Object, Object> run = params -> {
            try { return plugin.editor.outside(() -> call.run(params)); }
            catch (RuntimeException e) { throw e; }
            catch (Exception e) { throw failure(e, "not-found"); }
        };
        plugin.services.put(service + "\n" + method, run);
    }

    /** What plugin.json must hold for the sources and importers registered on this plugin: its {@code provides}
     * entries (services with their methods), {@code assetSources} and {@code importers}. */
    public static Map<String, Object> declarations(Plugin plugin) {
        List<Object> provides = new ArrayList<>(), sources = new ArrayList<>(), importers = new ArrayList<>();
        for (SourceService s : plugin.assets.sources.values()) {
            provides.add(Json.object("service", s.name, "methods", new ArrayList<>(SOURCE_METHODS)));
            synchronized (s.kinds) { for (Source k : s.kinds.values()) sources.add(k.declaration()); }
        }
        for (ImporterService s : plugin.assets.importers.values()) {
            provides.add(Json.object("service", s.name, "methods", new ArrayList<>(IMPORTER_METHODS)));
            synchronized (s.importers) { for (Importer i : s.importers.values()) importers.add(i.declaration()); }
        }
        return Json.object("provides", provides, "assetSources", sources, "importers", importers);
    }

    /** What plugin.json lacks or says differently from the code, one line each (empty = it matches). */
    public static List<String> missing(Plugin plugin, Map<String, Object> manifest) {
        Map<String, Object> wanted = declarations(plugin);
        List<String> problems = new ArrayList<>();
        Map<String, List<?>> provided = new HashMap<>();
        if (manifest.get("provides") instanceof List<?> l) for (Object o : l)
            if (o instanceof Map<?, ?> m) provided.put(String.valueOf(m.get("service")), m.get("methods") instanceof List<?> ms ? ms : List.of());
        for (Object o : (List<?>) wanted.get("provides")) {
            Map<String, Object> entry = Editor.map(o);
            List<?> have = provided.get(entry.get("service"));
            if (have == null) { problems.add("\"provides\" needs " + Json.write(entry)); continue; }
            List<String> lacking = new ArrayList<>();
            for (Object m : (List<?>) entry.get("methods")) if (!have.contains(m)) lacking.add(String.valueOf(m));
            if (!lacking.isEmpty()) problems.add("\"provides\": service " + entry.get("service") + " needs the methods " + String.join(", ", lacking));
        }
        Map<String, Map<String, Object>> declared = new HashMap<>();
        if (manifest.get("assetSources") instanceof List<?> l) for (Object o : l) if (o instanceof Map<?, ?>) declared.put(String.valueOf(Editor.map(o).get("kind")), Editor.map(o));
        for (Object o : (List<?>) wanted.get("assetSources")) {
            Map<String, Object> entry = Editor.map(o);
            Map<String, Object> have = declared.get(entry.get("kind"));
            if (have == null) problems.add("\"assetSources\" needs " + Json.write(entry));
            else if (!Objects.equals(have.get("service"), entry.get("service")))
                problems.add("\"assetSources\": kind " + entry.get("kind") + " must name the service " + entry.get("service"));
        }
        declared = new HashMap<>();
        if (manifest.get("importers") instanceof List<?> l) for (Object o : l) if (o instanceof Map<?, ?>) declared.put(String.valueOf(Editor.map(o).get("id")), Editor.map(o));
        for (Object o : (List<?>) wanted.get("importers")) {
            Map<String, Object> entry = Editor.map(o);
            Map<String, Object> have = declared.get(entry.get("id"));
            if (have == null) { problems.add("\"importers\" needs " + Json.write(entry)); continue; }
            for (String key : List.of("service", "version", "formats", "produces")) {
                Object mine = key.equals("version") ? have.getOrDefault("version", "1") : have.get(key);
                boolean same = key.equals("formats") && mine instanceof List<?> a && entry.get(key) instanceof List<?> b
                    ? new java.util.TreeSet<Object>(a).equals(new java.util.TreeSet<Object>(b)) : Objects.equals(String.valueOf(mine), String.valueOf(entry.get(key)));
                if (!same) problems.add("\"importers\": " + entry.get("id") + " must say \"" + key + "\": " + Json.write(entry.get(key)));
            }
        }
        return problems;
    }
}
