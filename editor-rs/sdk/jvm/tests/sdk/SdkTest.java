package sdk;

import static dev.agpu.editor.Ui.*;

import dev.agpu.editor.Assets;
import dev.agpu.editor.BusException;
import dev.agpu.editor.Editor;
import dev.agpu.editor.Json;
import dev.agpu.editor.Plugin;
import dev.agpu.editor.hosting.BusLink;
import dev.agpu.editor.hosting.PluginBinding;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The SDK's tests (a port of sdk/python/tests/test_sdk.py): builders, the editor wrappers' wire shapes, the asset
 * source and importer helper (jobs, cancel, errors), and the README: its ```java blocks are tests/readme/**.java,
 * compiled with these tests, checked to be exactly the README's text, then loaded and called. Run: tests/run.sh.
 */
public final class SdkTest {
    /** Plays the editor: records every request and notification, answers from a table. */
    static final class Recorder implements BusLink {
        final List<Object[]> sent = Collections.synchronizedList(new ArrayList<>());
        final Map<String, Function<Map<String, Object>, Object>> answers = new HashMap<>();
        String project = "";
        @Override public String project() { return project; }
        @Override public CompletableFuture<Object> requestAsync(String method, Map<String, Object> params) {
            try { return CompletableFuture.completedFuture(request(method, params)); }
            catch (RuntimeException e) { return CompletableFuture.failedFuture(e); }
        }
        @Override public Object request(String method, Map<String, Object> params) {
            sent.add(new Object[] { method, new LinkedHashMap<>(params) });
            Function<Map<String, Object>, Object> answer = answers.get(method);
            return answer == null ? new LinkedHashMap<>() : Json.tree(answer.apply(params));
        }
        @Override public void send(String method, Map<String, Object> params) { sent.add(new Object[] { method, new LinkedHashMap<>(params) }); }
        Recorder answer(String method, String json) { answers.put(method, p -> Json.parse(json)); return this; }
        @SuppressWarnings("unchecked")
        Map<String, Object> last(String method) {
            synchronized (sent) {
                for (int i = sent.size() - 1; i >= 0; i--) if (sent.get(i)[0].equals(method)) return (Map<String, Object>) sent.get(i)[1];
            }
            return null;
        }
    }

    public static class Empty extends Plugin {}

    static PluginBinding bind(Class<?> type, Recorder wire, String id) throws Exception {
        return PluginBinding.create(type, id, "", Json.object("id", id), wire);
    }

    static PluginBinding bind(Class<?> type, Recorder wire) throws Exception { return bind(type, wire, "t"); }

    /** JSON values compared without member order and number spelling (480 = 480.0). */
    static Object norm(Object v) {
        v = Json.tree(v);
        if (v instanceof Number n) return n.doubleValue();
        if (v instanceof Map<?, ?> m) { Map<String, Object> out = new HashMap<>(); m.forEach((k, x) -> out.put(String.valueOf(k), norm(x))); return out; }
        if (v instanceof List<?> l) { List<Object> out = new ArrayList<>(); for (Object x : l) out.add(norm(x)); return out; }
        return v;
    }

    static void same(Object got, String want, String what) {
        if (!norm(got).equals(norm(Json.parse(want)))) throw new AssertionError(what + ":\n        expected " + want + "\n        got      " + Json.write(Json.tree(got)));
    }

    static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); }

    interface Body { void run() throws Exception; }

    static String code(Body body) throws Exception {
        try { body.run(); } catch (BusException e) { return e.code; }
        return "no error";
    }

    static String j(Object o) { return Json.write(String.valueOf(o)); }

    // ---- builders ----

    static void nodes() {
        Node section = section("s", "Spinner",
                vector("v", 1, 2, 3).label("Axis").labels("A", "B", "C").step(0.1).min(-1).max(1).mixed(false, true, false),
                color("c", 1, 0.5, 0).label("Tint"),
                picker("p", "Add", List.of(option("Spinner").detail("Motion").badge("GPU").color("green"), "Bouncer")).label("Type").search(false).placeholder("Find").wide(),
                value("Entity", "Cube").live().badge("GPU").color("green"),
                spacer(),
                node("meter", null).prop("value", 0.5))
            .open(false).header(badge("GPU").color("green"), toggle("s.enabled", "", true));
        same(section.toJson(), """
            {"t":"section","id":"s","title":"Spinner","open":false,
             "header":[{"t":"badge","text":"GPU","color":"green"},{"t":"toggle","id":"s.enabled","text":"","value":true}],
             "children":[
              {"t":"vector","id":"v","value":[1,2,3],"label":"Axis","labels":["A","B","C"],"step":0.1,"min":-1,"max":1,"mixed":[false,true,false]},
              {"t":"color","id":"c","value":[1,0.5,0],"label":"Tint"},
              {"t":"picker","id":"p","text":"Add","options":[{"value":"Spinner","text":"Spinner","detail":"Motion","badge":"GPU","color":"green"},"Bouncer"],
               "label":"Type","search":false,"placeholder":"Find","wide":true},
              {"t":"value","label":"Entity","text":"Cube","style":"live","badge":"GPU","color":"green"},
              {"t":"spacer"},
              {"t":"meter","value":0.5}]}""", "section with every v0.1 node");
        same(column(
                number("n", 2).slider().integer().mixed(true),
                slider("w", 0.5, 0, 1).width(120),
                toggle("t", "On", false).mixed(true),
                field("f", "").placeholder("type here"),
                button("g", "Ghost").ghost(), button("d", "Delete").danger(),
                list("l", List.of(item("Cube").detail("box").badge("GPU").color("green").badges(badge("2").color("blue")), "Sun")).selectedMany(0, 1).multi())
            .toJson().get("children"), """
            [{"t":"number","id":"n","value":2,"slider":true,"integer":true,"mixed":true},
             {"t":"slider","id":"w","value":0.5,"min":0,"max":1,"width":120},
             {"t":"toggle","id":"t","text":"On","value":false,"mixed":true},
             {"t":"field","id":"f","value":"","placeholder":"type here"},
             {"t":"button","id":"g","text":"Ghost","style":"ghost"},{"t":"button","id":"d","text":"Delete","style":"danger"},
             {"t":"list","id":"l","items":[{"text":"Cube","detail":"box","badge":"GPU","color":"green","badges":[{"text":"2","color":"blue"}]},"Sun"],"selected":[0,1],"multi":true}]""",
            "the v0.1 props of the v0 nodes");
        check(java.util.Arrays.equals(indexed("c3.Speed", "c"), new Object[] { 3, "Speed" }) && java.util.Arrays.equals(indexed("c3", "c"), new Object[] { 3, "" })
            && indexed("count", "c") == null, "indexed");
    }

    public static class Clicky extends Plugin {
        final List<String> seen = new ArrayList<>();
        @Override public Node render(String view) {
            return column(
                section("s", "S", number("n", 1).onChange(v -> seen.add("n=" + v.intValue())))
                    .header(toggle("h", "", true).onChange(on -> seen.add("h=" + on)))
                    .onToggle(open -> seen.add("open=" + open)),
                list("l", List.of("a", "b")).multi().onPick((i, mode) -> seen.add("l=" + i + ":" + mode)));
        }
    }

    static void handlers() throws Exception {
        PluginBinding b = bind(Clicky.class, new Recorder());
        b.render(b.ticket(), "main");
        b.event(b.ticket(), "main", "h", "change", false);
        b.event(b.ticket(), "main", "s", "toggle", true);
        b.event(b.ticket(), "main", "n", "change", 3L);
        b.event(b.ticket(), "main", "l", "select", 1L);
        b.event(b.ticket(), "main", "l", "select", Json.object("index", 0L, "mode", "toggle"));
        check(String.join(" ", ((Clicky) b.plugin()).seen).equals("h=false open=true n=3 l=1:null l=0:toggle"), "what the handlers saw: " + ((Clicky) b.plugin()).seen);
    }

    // ---- editor wrappers ----

    static void scene() throws Exception {
        Recorder wire = new Recorder()
            .answer("scene.addComponent", "{\"index\":1}").answer("scene.createEntity", "{\"id\":7}").answer("scene.duplicateEntity", "{\"id\":8}")
            .answer("scene.save", "{\"saved\":true,\"path\":\"/p/scene.json\"}").answer("scene.isDirty", "{\"dirty\":true,\"unsavedEdits\":2,\"readOnly\":false}")
            .answer("scene.components", "{\"entity\":2,\"components\":[{\"index\":0,\"type\":\"Spinner\",\"ordinal\":0,\"enabled\":true,\"title\":\"Spinner\",\"runs\":\"GPU\",\"values\":{\"Speed\":120,\"Axis\":[0,1,0]}}]}")
            .answer("scene.componentTypes", "{\"types\":[{\"type\":\"Spinner\",\"title\":\"Spinner\",\"category\":\"Motion\",\"runs\":\"GPU\",\"file\":\"Code/Spinner.gs\",\"fields\":[{\"name\":\"Speed\",\"type\":\"float\",\"default\":90,\"max\":720}]}]}");
        Editor.Scene s = bind(Empty.class, wire).plugin().editor().scene;
        s.setComponent(3L, Editor.Component.of("Spinner"), "Speed", 480);
        same(wire.last("scene.setComponent"), "{\"plugin\":\"t\",\"entity\":3,\"type\":\"Spinner\",\"field\":\"Speed\",\"value\":480}", "setComponent by type");
        s.setComponent(3L, Editor.Component.of("Spinner", 1), Json.object("Speed", 1, "enabled", false));
        same(wire.last("scene.setComponent"), "{\"plugin\":\"t\",\"entity\":3,\"type\":\"Spinner\",\"ordinal\":1,\"values\":{\"Speed\":1,\"enabled\":false}}", "setComponent values");
        s.setComponent(3L, 0, "enabled", false);
        same(wire.last("scene.setComponent"), "{\"plugin\":\"t\",\"entity\":3,\"index\":0,\"field\":\"enabled\",\"value\":false}", "setComponent by index");
        s.removeComponent(3L, 2);
        same(wire.last("scene.removeComponent"), "{\"plugin\":\"t\",\"entity\":3,\"index\":2}", "removeComponent");
        check(s.addComponent(3L, "Bouncer", Json.object("Height", 2), 1) == 1, "addComponent's index");
        same(wire.last("scene.addComponent"), "{\"plugin\":\"t\",\"entity\":3,\"type\":\"Bouncer\",\"values\":{\"Height\":2},\"index\":1}", "addComponent");
        s.moveComponent(3L, 0, 2);
        same(wire.last("scene.moveComponent"), "{\"plugin\":\"t\",\"entity\":3,\"index\":0,\"to\":2}", "moveComponent");
        check(Long.valueOf(7).equals(s.createEntity(new Editor.NewEntity().name("Crate").mesh("box").position(0, 1, 0).component("Spinner", Json.object("Speed", 90)))), "createEntity's id");
        same(wire.last("scene.createEntity"), "{\"plugin\":\"t\",\"name\":\"Crate\",\"mesh\":\"box\",\"position\":[0,1,0],\"components\":[{\"type\":\"Spinner\",\"Speed\":90}]}", "createEntity");
        s.deleteEntity(4L);
        same(wire.last("scene.deleteEntity"), "{\"plugin\":\"t\",\"entity\":4}", "deleteEntity one");
        s.deleteEntity(4L, 5L);
        same(wire.last("scene.deleteEntity"), "{\"plugin\":\"t\",\"entities\":[4,5]}", "deleteEntity several");
        check(Long.valueOf(8).equals(s.duplicateEntity(4L)), "duplicateEntity's id");
        var saved = s.save();
        check(saved.saved() && "/p/scene.json".equals(saved.path()), "save");
        var dirty = s.isDirty();
        check(dirty.dirty() && dirty.unsavedEdits() == 2 && !dirty.readOnly(), "isDirty");
        s.setField(2L, "Spinner", 1, "Speed", 3);
        same(wire.last("scene.set"), "{\"plugin\":\"t\",\"entity\":2,\"component\":\"Spinner\",\"ordinal\":1,\"field\":\"Speed\",\"value\":3}", "set with an ordinal");
        var c = s.components(2L).get(0);
        check(c.index() == 0 && c.type().equals("Spinner") && c.runs().equals("GPU") && c.enabled() && String.join(",", c.values().keySet()).equals("Speed,Axis"), "a typed component: " + c);
        var t = s.componentTypes().get(0);
        check(t.category().equals("Motion") && t.fields().get(0).name().equals("Speed") && t.fields().get(0).max() == 720 && "Code/Spinner.gs".equals(t.raw().get("file")), "a typed component type: " + t);
    }

    static void assetsCommandsTopics() throws Exception {
        Recorder wire = new Recorder()
            .answer("assets.list", "{\"assets\":[{\"path\":\"Assets/a.png\",\"name\":\"a\",\"type\":\"texture\",\"size\":12,\"modified\":1.5,\"usedBy\":2}],\"total\":40}")
            .answer("assets.get", "{\"path\":\"Assets/a.png\",\"name\":\"a\",\"type\":\"texture\",\"usedByList\":[]}")
            .answer("selection.get", "{\"entities\":[3,\"x\"]}");
        wire.answers.put("commands.run", p -> { throw new BusException("not-found", "no command"); });
        PluginBinding b = bind(Empty.class, wire);
        Editor e = b.plugin().editor();
        var list = e.assets.list(new Editor.AssetQuery().type("texture").limit(10));
        same(wire.last("assets.list"), "{\"plugin\":\"t\",\"type\":\"texture\",\"limit\":10}", "assets.list");
        check(list.total() == 40 && list.assets().get(0).path().equals("Assets/a.png") && list.assets().get(0).usedBy() == 2, "a typed asset list");
        check(e.assets.get("Assets/a.png").raw().containsKey("usedByList"), "assets.get keeps the details in raw");
        same(e.selection.get(), "[3,\"x\"]", "selection keeps the ids as they came");
        check(code(() -> e.commands.run("component.set", 2, "Spinner", "Speed", 480, true, 0.5)).equals("not-found"), "an editor error is a BusException with its code");
        same(wire.last("commands.run"), "{\"plugin\":\"t\",\"command\":\"component.set 2 Spinner Speed 480 true 0.5\"}", "commands.run joins the arguments");
        check(Editor.SCENE_CHANGED.equals("scene.changed") && Editor.SELECTION_CHANGED.equals("selection.changed") && Editor.SCENE_SAVED.equals("scene.saved")
            && Editor.ASSETS_CHANGED.equals("assets.changed") && Editor.ASSETS_PROGRESS.equals("assets/progress"), "topics");
        var change = Json.as(Json.parse("{\"entity\":2,\"plugin\":\"other\",\"what\":\"scene.setComponent\"}"), Editor.SceneChange.class);
        check(change.what().equals("scene.setComponent") && ((Number) change.entity()).intValue() == 2, "a typed payload: " + change);
    }

    static void library() throws Exception {
        Path project = Files.createTempDirectory("agpu-jvm-sdk");
        Recorder wire = new Recorder();
        wire.project = project.toString();
        Plugin p = bind(Empty.class, wire, "hello-library/hello notes").plugin();
        check("hello-library".equals(p.library()) && p.localId().equals("hello notes"), "library " + p.library() + ", local " + p.localId());
        check(p.cacheDir().equals(project.resolve(".sgpu/plugins/hello-library/hello_notes")) && Files.isDirectory(p.cacheDir()), "cache folder " + p.cacheDir());
        check(p.projectPath("Assets", "a.png").equals(project.resolve("Assets/a.png")) && p.projectPath("/abs").toString().equals("/abs"), "project path");
        Plugin own = bind(Empty.class, wire, "mine").plugin();
        check(own.library() == null && own.localId().equals("mine") && project.toString().equals(own.project()), "a project's own plugin");
        delete(project);
    }

    static void callJob() throws Exception {
        int[] polls = { 0 };
        Recorder wire = new Recorder();
        wire.answers.put("bus.call", p -> switch (String.valueOf(p.get("method"))) {
            case "fetch" -> Json.parse("{\"pending\":true,\"job\":\"j1\"}");
            case "poll" -> ++polls[0] < 2 ? Json.parse("{\"done\":false,\"progress\":{\"done\":1,\"total\":2}}") : Json.parse("{\"done\":true,\"result\":{\"files\":[]}}");
            default -> Json.object();
        });
        Editor e = bind(Empty.class, wire).plugin().editor();
        same(e.callJob("source-x", "fetch", Json.object("ids", List.of("a")), null), "{\"files\":[]}", "polled to the result");
        check(polls[0] == 2, "polls");
        wire.answers.put("bus.call", p -> switch (String.valueOf(p.get("method"))) {
            case "fetch" -> Json.parse("{\"pending\":true,\"job\":\"j2\"}");
            case "poll" -> Json.parse("{\"done\":false,\"progress\":{\"done\":1,\"total\":2,\"message\":\"half\"}}");
            default -> Json.object();
        });
        Assets.Jobs jobs = new Assets.Jobs();
        jobs.quickMillis = 50;
        Object pending = jobs.run(job -> e.callJob("source-x", "fetch", null, job));
        Object id = ((Map<?, ?>) pending).get("job");
        Thread.sleep(400);
        same(jobs.poll(Json.object("job", id)), "{\"done\":false,\"progress\":{\"done\":1,\"total\":2,\"message\":\"half\"}}", "their progress is ours");
        jobs.cancel(Json.object("job", id));
        Thread.sleep(400);
        boolean forwarded = false;
        synchronized (wire.sent) {
            for (Object[] s : wire.sent) forwarded |= s[0].equals("bus.call") && "cancel".equals(((Map<?, ?>) s[1]).get("method")) && "j2".equals(((Map<?, ?>) ((Map<?, ?>) s[1]).get("params")).get("job"));
        }
        check(forwarded, "the cancel is forwarded");
        check(code(() -> jobs.poll(Json.object("job", id))).equals("cancelled"), "our job ends cancelled");
    }

    // ---- the asset helper ----

    static void helpers() {
        check(Assets.formatOf("a/B.PNG").equals("png") && Assets.formatOf("Makefile").equals("bin") && Assets.formatOf(".txt").equals("bin"), "formatOf");
        check(Assets.typeOf("png").equals("texture") && Assets.typeOf("unity.mat").equals("material") && Assets.typeOf("xyz").equals("other"), "typeOf");
        same(Assets.item("models/crate.glb").toJson(), "{\"id\":\"models/crate.glb\",\"name\":\"crate\",\"path\":\"models\",\"type\":\"model\",\"format\":\"glb\"}", "item defaults");
        same(Assets.item("a.txt").dependsOn("b").size(5).thumbnail(false).with("metadata", Json.object("x", 1)).toJson(),
            "{\"id\":\"a.txt\",\"name\":\"a\",\"path\":\"\",\"type\":\"text\",\"format\":\"txt\",\"dependsOn\":[\"b\"],\"size\":5,\"thumbnail\":false,\"metadata\":{\"x\":1}}", "item members");
        same(Assets.license("CC-BY-4.0").withAttribution("me").toJson(), "{\"id\":\"CC-BY-4.0\",\"redistributable\":true,\"attribution\":\"me\"}", "licence");
        List<Assets.Item> items = List.of(Assets.item("a.txt"), Assets.item("t/wood.png"), Assets.item("t/old/wood dark.png"), Assets.item("s/hit.wav"));
        var root = Assets.browse(items, "", null, null);
        check(root.items().size() == 1 && root.items().get(0).id.equals("a.txt"), "browse the root");
        same(root.folders().stream().map(Assets.Folder::toJson).toList(), "[{\"path\":\"s\",\"name\":\"s\",\"count\":1},{\"path\":\"t\",\"name\":\"t\",\"count\":2}]", "folders");
        var query = Assets.browse(items, "t", "WOOD", null);
        check(query.items().size() == 2 && query.folders().isEmpty(), "a query at any depth");
        check(Assets.browse(items, "t", null, List.of("sound")).items().isEmpty(), "types");
        var page = Assets.page(items, "1", 2L);
        check(page.items().size() == 2 && "3".equals(page.next()), "a page");
        check(Assets.page(items, 2L, 2L).next() == null, "the last page");
    }

    /** A pack of files on disk as a source; slow makes each fetch take a while (for jobs and cancel). */
    static final class Pack extends Assets.Source {
        volatile long slow;
        @Override public String kind() { return "pack"; }
        @Override public Map<String, Object> conformance() { return Json.object("location", "fixture"); }
        @Override public void open(Assets.Session s) throws Exception {
            if (!Files.isDirectory(s.path())) throw new java.nio.file.NoSuchFileException(s.location);
            s.license = Assets.license("CC-BY-4.0").withAttribution("the test");
        }
        @Override public List<Assets.Item> items(Assets.Session s) throws Exception {
            try (var walk = Files.walk(s.path())) {
                return walk.filter(Files::isRegularFile).map(f -> {
                    String id = s.path().relativize(f).toString().replace('\\', '/');
                    Assets.Item item = Assets.item(id).size(f.toFile().length());
                    return id.endsWith(".txt") ? item.thumbnail(false) : item;
                }).toList();
            }
        }
        @Override public Assets.Item describe(Assets.Session s, Assets.Item item) { return item.with("metadata", Json.object("from", "the test")); }
        @Override public List<Path> fetchItem(Assets.Session s, Assets.Item item, Path into, Assets.Job job) throws Exception {
            Path target = job.wrote(into.resolve(item.id));
            Files.createDirectories(target.getParent());
            Files.copy(s.path().resolve(item.id), target, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            for (long waited = 0; waited < slow; waited += 20) { Thread.sleep(20); job.check(); }
            return List.of(target);
        }
    }

    static final class Escaping extends Assets.Source {
        @Override public String kind() { return "escaping"; }
        @Override public List<Assets.Item> items(Assets.Session s) { return List.of(Assets.item("a.txt")); }
        @Override public List<Path> fetchItem(Assets.Session s, Assets.Item item, Path into, Assets.Job job) throws Exception {
            Path outside = into.resolve("../escaped.txt");
            Files.writeString(outside, "x");
            return List.of(outside);
        }
    }

    static final class Shout extends Assets.Importer {
        @Override public String id() { return "shout"; }
        @Override public List<String> formats() { return List.of("txt"); }
        @Override public String produces() { return "text"; }
        @Override public void importFile(Assets.ImportJob job) throws Exception {
            job.write(".txt", Files.readString(job.file).toUpperCase() + "!", null, true);
            Assets.Dep dep = job.dep(null, null, "texture");
            job.write(".deps.txt", (dep == null ? "" : dep.asset(null)) + " " + job.targetPath("x.png"));
            if (Boolean.TRUE.equals(job.option("loud", false))) job.warn("loud");
        }
    }

    static final class Nothing extends Assets.Importer {
        @Override public String id() { return "nothing"; }
        @Override public List<String> formats() { return List.of("txt"); }
        @Override public Assets.Probe probe(Path file, String format) { throw new IllegalStateException("unreadable"); }
        @Override public void importFile(Assets.ImportJob job) {}
    }

    /** A plugin with the pack source and the two importers. */
    public static class PackPlugin extends Plugin {
        final Pack pack = new Pack();
        @Override public void start() { source(pack); importer(new Shout()); importer(new Nothing()); quick(100); }
    }

    record Fixture(Path root, PluginBinding binding) {
        Object call(String service, String method, String json) throws Exception { return binding.call(binding.ticket(), service, method, Json.parse(json)); }
        String p(String relative) { return j(root.resolve(relative)); }
        Object open() throws Exception {
            return ((Map<?, ?>) call("source-pack", "open", "{\"kind\":\"pack\",\"location\":" + p("pack") + ",\"options\":{},\"cache\":" + p("cache") + "}")).get("handle");
        }
    }

    static Fixture pack() throws Exception {
        Path root = Files.createTempDirectory("agpu-jvm-pack");
        for (String[] f : new String[][] { { "crate.obj", "o crate" }, { "readme.txt", "hello" }, { "textures/wood.png", "\u0089PNG" }, { "textures/old/wood dark.png", "\u0089PNG" }, { "sounds/hit.wav", "RIFF" } }) {
            Path path = root.resolve("pack").resolve(f[0]);
            Files.createDirectories(path.getParent());
            Files.writeString(path, f[1]);
        }
        Files.createDirectories(root.resolve("cache"));
        Files.createDirectories(root.resolve("into"));
        PluginBinding b = bind(PackPlugin.class, new Recorder());
        b.start();
        return new Fixture(root, b);
    }

    static List<String> ids(Object listing) {
        List<String> out = new ArrayList<>();
        for (Object i : (List<?>) ((Map<?, ?>) listing).get("items")) out.add(String.valueOf(((Map<?, ?>) i).get("id")));
        return out;
    }

    static void declarations() throws Exception {
        PluginBinding b = bind(PackPlugin.class, new Recorder());
        b.start();
        Map<String, Object> wanted = Assets.declarations(b.plugin());
        same(wanted.get("provides"), "[{\"service\":\"source-pack\",\"methods\":[\"open\",\"list\",\"describe\",\"thumbnail\",\"fetch\",\"close\",\"poll\",\"cancel\"]},"
            + "{\"service\":\"import-shout\",\"methods\":[\"probe\",\"import\",\"poll\",\"cancel\"]},{\"service\":\"import-nothing\",\"methods\":[\"probe\",\"import\",\"poll\",\"cancel\"]}]", "provides");
        same(wanted.get("assetSources"), "[{\"kind\":\"pack\",\"title\":\"pack\",\"service\":\"source-pack\",\"locations\":[\"folder\"],\"conformance\":{\"location\":\"fixture\"}}]", "assetSources");
        List<String> lacking = Assets.missing(b.plugin(), Json.object("id", "t"));
        check(lacking.size() == 6, "lacking: " + lacking);
        Map<String, Object> full = new LinkedHashMap<>(wanted);
        check(Assets.missing(b.plugin(), full).isEmpty(), "the declarations satisfy themselves: " + Assets.missing(b.plugin(), full));
    }

    static void sourceCalls() throws Exception {
        Fixture f = pack();
        Object handle = f.open();
        Object root = f.call("source-pack", "list", "{\"handle\":" + j(handle) + ",\"path\":\"\"}");
        same(((Map<?, ?>) root).get("folders"), "[{\"path\":\"sounds\",\"name\":\"sounds\",\"count\":1},{\"path\":\"textures\",\"name\":\"textures\",\"count\":2}]", "folders with counts");
        check(ids(root).equals(List.of("crate.obj", "readme.txt")), "the root's items " + ids(root));
        Object query = f.call("source-pack", "list", "{\"handle\":" + j(handle) + ",\"path\":\"\",\"query\":\"WOOD\"}");
        check(ids(query).size() == 2 && ((List<?>) ((Map<?, ?>) query).get("folders")).isEmpty(), "query: any depth, no folders");
        check(ids(f.call("source-pack", "list", "{\"handle\":" + j(handle) + ",\"path\":\"textures\",\"types\":[\"sound\"]}")).isEmpty(), "types");
        Object first = f.call("source-pack", "list", "{\"handle\":" + j(handle) + ",\"path\":\"\",\"limit\":1}");
        Object second = f.call("source-pack", "list", "{\"handle\":" + j(handle) + ",\"path\":\"\",\"limit\":1,\"cursor\":" + j(((Map<?, ?>) first).get("next")) + "}");
        check(ids(first).equals(List.of("crate.obj")) && ids(second).equals(List.of("readme.txt")) && !((Map<?, ?>) second).containsKey("next"), "paging");
        Map<?, ?> described = (Map<?, ?>) f.call("source-pack", "describe", "{\"handle\":" + j(handle) + ",\"id\":\"readme.txt\"}");
        same(List.of(described.get("dependsOn"), described.get("metadata")), "[[],{\"from\":\"the test\"}]", "describe");
        String into = f.p("into");
        same(f.call("source-pack", "thumbnail", "{\"handle\":" + j(handle) + ",\"id\":\"readme.txt\",\"size\":64,\"into\":" + into + "}"), "{\"path\":null}", "thumbnail: none");
        same(f.call("source-pack", "fetch", "{\"handle\":" + j(handle) + ",\"ids\":[\"textures/wood.png\"],\"into\":" + into + "}"),
            "{\"files\":[{\"id\":\"textures/wood.png\",\"path\":\"textures/wood.png\",\"format\":\"png\",\"role\":\"main\"}]}", "fetch");
        check(Files.isRegularFile(f.root().resolve("into/textures/wood.png")), "the fetched file");
        same(f.call("source-pack", "close", "{\"handle\":" + j(handle) + "}"), "{}", "close");
        delete(f.root());
    }

    static void sourceErrors() throws Exception {
        Fixture f = pack();
        Object handle = f.open();
        String cache = f.p("cache"), into = f.p("into"), h = j(handle);
        String[][] cases = {
            { "not-found", "list", "{\"handle\":\"nope\",\"path\":\"\"}" },
            { "not-found", "describe", "{\"handle\":" + h + ",\"id\":\"nope\"}" },
            { "not-found", "fetch", "{\"handle\":" + h + ",\"ids\":[\"readme.txt\",\"nope\"],\"into\":" + into + "}" },
            { "not-found", "poll", "{\"job\":\"nope\"}" },
            { "bad-params", "list", "{}" },
            { "bad-params", "open", "{\"kind\":\"pack\",\"options\":{},\"cache\":" + cache + "}" },
            { "bad-params", "open", "{\"kind\":\"pack\",\"location\":\"x\",\"options\":{},\"cache\":\"/no/such/folder\"}" },
            { "bad-params", "open", "{\"kind\":\"other\",\"location\":\"x\",\"options\":{},\"cache\":" + cache + "}" },
            { "unavailable", "open", "{\"kind\":\"pack\",\"location\":" + f.p("gone") + ",\"options\":{},\"cache\":" + cache + "}" },
        };
        for (String[] c : cases) {
            String got = code(() -> f.call("source-pack", c[1], c[2]));
            check(got.equals(c[0]), c[1] + " " + c[2] + ": " + got + ", want " + c[0]);
        }
        check(!Files.exists(f.root().resolve("into/readme.txt")), "an unknown id fails before anything is written");
        delete(f.root());
    }

    public static class EscapingPlugin extends Plugin { @Override public void start() { source(new Escaping()); } }

    static void escape() throws Exception {
        Path root = Files.createTempDirectory("agpu-jvm-escape");
        Files.createDirectories(root.resolve("into"));
        PluginBinding b = bind(EscapingPlugin.class, new Recorder());
        b.start();
        Object handle = ((Map<?, ?>) b.call(b.ticket(), "source-escaping", "open", Json.parse("{\"kind\":\"escaping\",\"location\":" + j(root) + ",\"options\":{},\"cache\":" + j(root) + "}"))).get("handle");
        check(code(() -> b.call(b.ticket(), "source-escaping", "fetch", Json.parse("{\"handle\":" + j(handle) + ",\"ids\":[\"a.txt\"],\"into\":" + j(root.resolve("into")) + "}"))).equals("plugin-error"), "a fetch outside into");
        delete(root);
    }

    static void longFetch() throws Exception {
        Fixture f = pack();
        ((PackPlugin) f.binding().plugin()).pack.slow = 400;
        Object handle = f.open();
        Map<?, ?> pending = (Map<?, ?>) f.call("source-pack", "fetch", "{\"handle\":" + j(handle) + ",\"ids\":[\"crate.obj\",\"readme.txt\"],\"into\":" + f.p("into") + "}");
        check(Boolean.TRUE.equals(pending.get("pending")), "a slow fetch answers pending: " + pending);
        String job = j(pending.get("job"));
        Thread.sleep(500);
        same(f.call("source-pack", "poll", "{\"job\":" + job + "}"), "{\"done\":false,\"progress\":{\"done\":1,\"total\":2,\"message\":\"readme\"}}", "progress while it runs");
        same(f.call("source-pack", "cancel", "{\"job\":" + job + "}"), "{}", "cancel");
        Thread.sleep(300);
        check(code(() -> f.call("source-pack", "poll", "{\"job\":" + job + "}")).equals("cancelled"), "the next poll");
        check(!Files.exists(f.root().resolve("into/crate.obj")) && !Files.exists(f.root().resolve("into/readme.txt")), "what it wrote is removed");
        delete(f.root());
    }

    static void importer() throws Exception {
        Fixture f = pack();
        String raw = f.p("pack/readme.txt"), gone = j(f.root().resolve("pack/readme.txt.gone")), into = f.p("into");
        same(f.call("import-shout", "probe", "{\"importer\":\"shout\",\"file\":" + raw + ",\"format\":\"txt\"}"), "{\"ok\":true,\"type\":\"text\"}", "probe");
        check(Boolean.FALSE.equals(((Map<?, ?>) f.call("import-shout", "probe", "{\"importer\":\"shout\",\"file\":" + gone + "}")).get("ok")), "probe of a missing file");
        Object result = f.call("import-shout", "import", "{\"importer\":\"shout\",\"file\":" + raw + ",\"format\":\"txt\",\"into\":" + into + ",\"target\":\"Assets/pack\","
            + "\"options\":{\"loud\":true},\"item\":{\"id\":\"readme.txt\",\"name\":\"readme\",\"path\":\"\",\"type\":\"text\"},\"source\":{\"id\":\"pack\",\"kind\":\"pack\"},\"siblings\":[],"
            + "\"deps\":[{\"id\":\"textures/wood.png\",\"name\":\"wood\",\"type\":\"texture\",\"assets\":[{\"path\":\"Assets/pack/textures/wood.png\",\"type\":\"texture\"}],\"raw\":[]}]}");
        same(result, "{\"assets\":[{\"path\":\"readme.txt\",\"type\":\"text\",\"main\":true},{\"path\":\"readme.deps.txt\",\"type\":\"text\"}],\"warnings\":[\"loud\"]}", "import's answer");
        check(Files.readString(f.root().resolve("into/readme.txt")).equals("HELLO!"), "the produced file");
        check(Files.readString(f.root().resolve("into/readme.deps.txt")).equals("Assets/pack/textures/wood.png Assets/pack/x.png"), "dep and targetPath");
        check(code(() -> f.call("import-shout", "import", "{\"importer\":\"shout\",\"file\":" + gone + ",\"into\":" + into + "}")).equals("not-found"), "a missing raw file");
        check(code(() -> f.call("import-shout", "import", "{\"importer\":\"nope\",\"file\":" + raw + ",\"into\":" + into + "}")).equals("bad-params"), "an unknown importer");
        check(code(() -> f.call("import-nothing", "import", "{\"importer\":\"nothing\",\"file\":" + raw + ",\"into\":" + into + ",\"item\":{\"name\":\"r\"}}")).equals("plugin-error"), "an import that produced nothing");
        check(Boolean.FALSE.equals(((Map<?, ?>) f.call("import-nothing", "probe", "{\"importer\":\"nothing\",\"file\":" + raw + "}")).get("ok")), "a probe that throws is a no");
        delete(f.root());
    }

    // ---- README ----

    static void readme(Path sdk) throws Exception {
        String text = Files.readString(sdk.resolve("README.md"));
        List<String> blocks = new ArrayList<>();
        Matcher m = Pattern.compile("```java\n(.*?)```", Pattern.DOTALL).matcher(text);
        while (m.find()) blocks.add(m.group(1));
        List<Path> files;
        try (var walk = Files.walk(sdk.resolve("tests/readme"))) { files = walk.filter(p -> p.toString().endsWith(".java")).sorted(Comparator.naturalOrder()).toList(); }
        check(blocks.size() >= 4, "only " + blocks.size() + " java blocks");
        for (Path file : files) check(blocks.contains(Files.readString(file)), file + " is not in the README");
        for (String block : blocks) {
            boolean found = false;
            for (Path file : files) found |= Files.readString(file).equals(block);
            check(found, "a README block is none of tests/readme:\n" + block);
        }

        Path root = Files.createTempDirectory("agpu-jvm-readme");
        // the components panel
        Recorder wire = new Recorder()
            .answer("selection.get", "{\"entities\":[1]}").answer("scene.isDirty", "{\"dirty\":false,\"unsavedEdits\":0,\"readOnly\":false}")
            .answer("scene.components", "{\"entity\":1,\"components\":[{\"index\":0,\"type\":\"Spinner\",\"ordinal\":0,\"enabled\":true,\"title\":\"Spinner\",\"runs\":\"GPU\",\"values\":{\"Speed\":2,\"Axis\":[0,1,0]}}]}")
            .answer("scene.componentTypes", "{\"types\":[{\"type\":\"Spinner\",\"title\":\"Spinner\",\"category\":\"Motion\",\"runs\":\"GPU\"}]}")
            .answer("scene.addComponent", "{\"index\":1}");
        PluginBinding panel = bind(panel.ComponentsPanel.class, wire);
        panel.start();
        panel.render(panel.ticket(), "components");
        panel.event(panel.ticket(), "components", "c0.Speed", "change", 9L);
        same(wire.last("scene.setComponent"), "{\"plugin\":\"t\",\"entity\":1,\"index\":0,\"field\":\"Speed\",\"value\":9}", "the panel's number");
        panel.event(panel.ticket(), "components", "add", "change", "Spinner");
        same(wire.last("scene.addComponent"), "{\"plugin\":\"t\",\"entity\":1,\"type\":\"Spinner\"}", "the panel's picker");
        panel.event(panel.ticket(), "components", "c0.enabled", "change", false);
        check("enabled".equals(wire.last("scene.setComponent").get("field")), "the header's toggle");

        // the source
        Files.writeString(root.resolve("a.txt"), "hi");
        Files.createDirectories(root.resolve("c"));
        Files.createDirectories(root.resolve("out"));
        PluginBinding notes = bind(notes.NotesSource.class, new Recorder());
        notes.start();
        Object handle = ((Map<?, ?>) notes.call(notes.ticket(), "source-notes", "open", Json.parse("{\"kind\":\"notes\",\"location\":" + j(root) + ",\"options\":{},\"cache\":" + j(root.resolve("c")) + "}"))).get("handle");
        check(ids(notes.call(notes.ticket(), "source-notes", "list", Json.parse("{\"handle\":" + j(handle) + ",\"path\":\"\"}"))).equals(List.of("a.txt")), "the source lists");
        same(notes.call(notes.ticket(), "source-notes", "fetch", Json.parse("{\"handle\":" + j(handle) + ",\"ids\":[\"a.txt\"],\"into\":" + j(root.resolve("out")) + "}")),
            "{\"files\":[{\"id\":\"a.txt\",\"path\":\"a.txt\",\"format\":\"txt\",\"role\":\"main\"}]}", "the source fetches");

        // the importer
        PluginBinding upper = bind(upper.UpperImporter.class, new Recorder());
        upper.start();
        same(upper.call(upper.ticket(), "import-upper", "import", Json.parse("{\"importer\":\"upper\",\"file\":" + j(root.resolve("a.txt")) + ",\"format\":\"txt\",\"into\":" + j(root.resolve("imported")) + ",\"item\":{\"name\":\"a\"}}")),
            "{\"assets\":[{\"path\":\"a.txt\",\"type\":\"text\",\"main\":true}],\"warnings\":[]}", "the importer imports");
        check(Files.readString(root.resolve("imported/a.txt")).equals("HI"), "what the importer wrote");
        check(Boolean.TRUE.equals(((Map<?, ?>) upper.call(upper.ticket(), "import-upper", "probe", Json.parse("{\"importer\":\"upper\",\"file\":" + j(root.resolve("a.txt")) + ",\"format\":\"txt\"}"))).get("ok")), "the importer probes");

        // the complete plugin of the first section
        Recorder counterWire = new Recorder().answer("scene.entities", "{\"entities\":[{\"id\":1,\"name\":\"A\",\"components\":[]}]}");
        PluginBinding counter = bind(counter.Counter.class, counterWire);
        counter.start();
        counter.event(counter.ticket(), "main", "inc", "click", null);
        check(Json.write(counter.render(counter.ticket(), "main")).contains("count: 1"), "the counter counts");
        same(counter.call(counter.ticket(), "counter", "add", Json.parse("{\"by\":2}")), "{\"count\":3}", "its service");
        delete(root);
    }

    static void delete(Path root) throws Exception {
        try (var walk = Files.walk(root)) { for (Path p : walk.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(p); }
    }

    public static void main(String[] args) throws Exception {
        Path sdk = Path.of(args.length > 0 ? args[0] : ".").toAbsolutePath();
        Object[][] tests = {
            { "v0.1 nodes and the extended v0 nodes", (Body) SdkTest::nodes },
            { "handlers in a section's header, the toggle event, a multi list's pick", (Body) SdkTest::handlers },
            { "scene wrappers: the wire shapes and typed answers", (Body) SdkTest::scene },
            { "assets, selection, commands, topics", (Body) SdkTest::assetsCommandsTopics },
            { "library, project and cache folder of a plugin whose id has a slash", (Body) SdkTest::library },
            { "callJob polls to the result; passes progress on and forwards a cancel", (Body) SdkTest::callJob },
            { "helpers: item, formats, types, licence, browse, page", (Body) SdkTest::helpers },
            { "declarations and what plugin.json lacks", (Body) SdkTest::declarations },
            { "source: open, list (folders, query, types, paging), describe, thumbnail, fetch", (Body) SdkTest::sourceCalls },
            { "source: errors", (Body) SdkTest::sourceErrors },
            { "source: a fetch outside into is refused", (Body) SdkTest::escape },
            { "source: a long fetch is a job; cancel removes its files", (Body) SdkTest::longFetch },
            { "importer: probe, import, the job's helpers, errors", (Body) SdkTest::importer },
            { "README: the java blocks are tests/readme, and they load and answer", (Body) () -> readme(sdk) },
        };
        int passed = 0;
        for (Object[] t : tests) {
            try { ((Body) t[1]).run(); passed++; System.out.println("ok    " + t[0]); }
            catch (Throwable e) { System.out.println("FAIL  " + t[0] + "\n      " + e); e.printStackTrace(System.out); }
        }
        System.out.println("\n" + passed + "/" + tests.length + " tests passed");
        System.exit(passed == tests.length ? 0 : 1);
    }
}
