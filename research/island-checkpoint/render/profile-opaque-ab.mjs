import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const selectedManifest = process.argv.find(a => a.startsWith("--manifest="))?.slice(11);
if (!selectedManifest) throw Error("Pass --manifest=<fresh lighting manifest.json>");
const manifest = path.resolve(selectedManifest);
const source = JSON.parse(fs.readFileSync(manifest, "utf8"));
const out = path.join(path.dirname(manifest), "comparison");
const tools = path.resolve(".toolchain");
const compiler = path.resolve("build/gsharp/gsc.exe");
const cache = path.resolve("tests/lighting/out/shared-spv");
const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const codeHashes = dir => Object.fromEntries(fs.readdirSync(path.join(dir, "Code")).filter(n => /\.(gs|glsl)$/.test(n)).sort().map(n => [n, hash(path.join(dir, "Code", n))]));
const compilerHashes = () => Object.fromEntries(fs.readdirSync(path.dirname(compiler)).filter(n => /\.(exe|dll|json)$/.test(n)).sort().map(n => [n, hash(path.join(path.dirname(compiler), n))]));
fs.mkdirSync(out, { recursive: true });
const baseline = source.fixtures["current-day"].dir;
const candidate = path.join(out, "candidate");
if (!fs.existsSync(candidate)) {
    fs.cpSync(baseline, candidate, { recursive: true, filter: p => !p.split(path.sep).includes(".sgpu") });
    const file = path.join(candidate, "Code/Terrain.gs");
    let text = fs.readFileSync(file, "utf8");
    const limit = "float tmax = MathF.Min( hitT * Isl.Inch, 700f );";
    const step = "tPrev = t;\n\t\t\tt += MathF.Max( d * 0.5f, 0.02f + t * 0.005f );\n\t\t\tif ( t > tmax ) break;";
    if (!text.includes(limit) || !text.includes(step)) throw Error("Expected authored traversal changed");
    text = text.replace(limit, "float tmax = MathF.Min( MathF.Min( hitT, Render.OpaqueDistance ) * Isl.Inch, 700f );");
    text = text.replace(step, "tPrev = t;\n\t\t\tif ( t >= tmax ) break;\n\t\t\tt = MathF.Min( t + MathF.Max( d * 0.5f, 0.02f + t * 0.005f ), tmax );");
    fs.writeFileSync(file, text);
}
const identity = {
    manifest, player: source.player, playerSha256: hash(source.player), dllSha256: hash(source.dll), compiler: compilerHashes(),
    sources: { baseline: codeHashes(baseline), candidate: codeHashes(candidate) },
    scenes: { baseline: hash(path.join(baseline, "scene.json")), candidate: hash(path.join(candidate, "scene.json")) },
    profiling: true, kernelIndirect: 1, validation: false, frames: 360, warmup: 240,
    changes: "Candidate reads opaque mesh distance as tmax and evaluates the final clamped march endpoint. Same native/compiler, authored scene and other sources."
};
if (identity.scenes.baseline !== identity.scenes.candidate) throw Error("Scene mismatch");
for (const name of Object.keys(identity.sources.baseline)) {
    if (name !== "Terrain.gs" && identity.sources.baseline[name] !== identity.sources.candidate[name]) throw Error("Unrelated source change");
}
fs.writeFileSync(path.join(out, "identity.json"), JSON.stringify(identity, null, 2));
if (!process.argv.includes("--run")) {
    console.log("Prepared same-binary opaque bound pair: " + out);
    process.exit(0);
}
function guard() {
    const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('sgpu-player.exe','sbox.exe') -or $_.Name -match '^(testhost(?:\\.x86)?|[a-z0-9_-]+_test)\\.exe$' }).Count"], { windowsHide: true, encoding: "utf8" });
    if (r.status || Number(r.stdout.trim())) throw Error("GPU lane occupied");
    if (hash(source.player) !== identity.playerSha256 || hash(source.dll) !== identity.dllSha256 || JSON.stringify(compilerHashes()) !== JSON.stringify(identity.compiler)) throw Error("Native/compiler identity changed");
}
guard();
for (const fixture of [baseline, candidate]) {
    const r = spawnSync(path.resolve(".toolchain/python/python.exe"), [path.resolve("research/island-checkpoint/render/prewarm.py"), fixture, "--copy-shared"], {
        windowsHide: true, encoding: "utf8", timeout: 240000, env: { ...process.env, SGPU_TEST_PLAYER: source.player, SGPU_GSC: compiler }
    });
    console.log(r.stdout);
    if (r.status) throw Error(r.stderr);
}
const results = [];
for (const [view, width, height] of [[0, 1280, 768], [7, 1280, 768], [0, 1920, 1080], [7, 1920, 1080]]) {
    for (const [variant, fixture] of [["baseline", baseline], ["candidate", candidate]]) {
        guard();
        const name = `${view === 0 ? "arrival" : "cave"}-${width}-${variant}`;
        const log = path.join(out, name + ".log"), times = path.join(out, name + "-times.txt"), dump = path.join(out, name + "-state.json");
        const input = "0:49:1;1:49:0" + (view ? ";" + Array.from({ length: view }, (_, i) => `${2 + i * 2}:86:1;${3 + i * 2}:86:0`).join(";") : "");
        console.log(name + ": 360 frames, profilerON, validationOFF");
        const fd = fs.openSync(log, "w");
        const r = spawnSync(source.player, [fixture, "--headless", "--tools", tools, "--cache", cache, "--frames", "360", "--dt", ".0166666667", "--width", String(width), "--height", String(height), "--input", input, "--gpu-times", times, "--dump-components", dump, "--screenshot", path.join(out, name + ".png")], {
            windowsHide: true, stdio: ["ignore", fd, fd], timeout: 240000,
            env: { ...process.env, SGPU_TOOL_DIR: tools, SGPU_GSC: compiler, SGPU_GPU_PROFILE: "1", SGPU_KERNEL_INDIRECT: "1", SGPU_PARTICLES_SKIP: "0", SGPU_PARTICLES_PROFILE: "0" }
        });
        fs.closeSync(fd); guard();
        const text = fs.readFileSync(log, "utf8"), result = /SGPU_RESULT (\{.*\})/.exec(text), stats = result ? JSON.parse(result[1]) : null;
        if (r.status || !stats?.ok || stats.frames !== 360 || stats.ticks !== 360 || /\[error\]/i.test(text)) throw Error("Runtime failure: " + log);
        const state = JSON.parse(fs.readFileSync(dump, "utf8")), player = state.find(c => c.type === "IslandPlayer"), weather = state.find(c => c.type === "Weather"), cave = state.find(c => c.type === "CaveShelter");
        if (player?.View !== view || weather?.NightBlend !== 0 || cave?.CacheRenderProfile !== false || cave.ProfileReady || cave.ProfileBakes !== 0 || Math.abs(player.Feet[0] - (view ? 19 : 69)) > .001 || Math.abs(player.Feet[2] - (view ? 42 : 61)) > .001) throw Error("Wrong runtime mode/pose");
        for (const type of ["Terrain", "Ocean", "Grass", "Sky", "BioTide", "CoastalOcclusion"]) if (!state.some(c => c.type === type && c.alive && c.enabled)) throw Error("Missing active " + type);
        if (state.filter(c => c.type === "Prop" && c.alive && c.enabled).length !== 122) throw Error("Wrong prop count");
        const profiles = [...text.matchAll(/SGPU_PROFILE (\{.*\})/g)].map(m => JSON.parse(m[1]));
        const scopes = profiles.filter(p => p.frame_end === 359 && p.scope);
        if (!scopes.some(p => p.scope === "trace:Terrain[0]")) throw Error("Incomplete profile");
        const rows = fs.readFileSync(times, "utf8").trim().split(/\r?\n/).map(l => l.split(/\s+/).map(Number)).filter(r => r[0] >= 240);
        if (rows.length !== 120 || rows.some(r => r.some(v => !Number.isFinite(v)))) throw Error("Timing coverage invalid");
        function summary(column) {
            const values = rows.map(r => r[column]).sort((a, b) => a - b);
            const q = p => { const i = (values.length - 1) * p; return values[Math.floor(i)] + (values[Math.ceil(i)] - values[Math.floor(i)]) * (i - Math.floor(i)); };
            return { median: q(.5), p95: q(.95), p99: q(.99), max: values.at(-1), overBudget: values.filter(v => v > 1000 / 120).length };
        }
        const record = { name, variant, view, resolution: [width, height], gpu: summary(1), wall: summary(2), scopes, stats, log };
        results.push(record); fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ identity, results }, null, 2));
        console.log(JSON.stringify({ name, gpu: record.gpu, wall: record.wall, terrain: scopes.find(s => s.scope === "trace:Terrain[0]").mean_ms }));
    }
}
