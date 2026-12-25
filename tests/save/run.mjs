// sg_game_save_enable: a game that was closed is there again. A counter runs, is closed, and goes on counting from there;
// what is a [Property] stays the scene's; a new field gets its default; another "version" starts afresh and keeps the old file.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const exe = path.join(root, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agpu-save-"));
const project = path.join(dir, "game"), kept = path.join(dir, "kept"), file = path.join(kept, "t.sav");
fs.mkdirSync(path.join(project, "Code"), { recursive: true });
fs.mkdirSync(kept, { recursive: true });
const code = extra => `public sealed class Counter : GpuComponent
{
	[Property] public int Step { get; set; } = 1;
	[State] public int Count;
	[State, Size( 4 )] public int[] Marks;
	[Local] public float Seen;
	${extra}
	protected override void OnStart() { Count = 100; }
	protected override void OnFixedUpdate() { Count += Step; Seen += 0.5f; }
}
`;
const write = (version, extra = "") => {
    fs.writeFileSync(path.join(project, "Code", "Counter.gs"), code(extra));
    fs.writeFileSync(path.join(project, "scene.json"), JSON.stringify({
        schema: 1, camera: { position: [0, 2, 5], target: [0, 0, 0], fov: 50 }, meshes: [], materials: [], lights: [],
        entities: [
            { id: 1, name: "One", position: [0, 0, 0], components: [{ type: "Counter" }] },
            { id: 2, name: "Two", position: [0, 0, 0], components: [{ type: "Counter", Step: 3 }] }],
    }));
    fs.writeFileSync(path.join(project, "project.json"), JSON.stringify({
        info: { name: "SaveTest" }, renderpass: [],
        sgpu: { tickRate: 60, components: "Code", scene: "scene.json", save: { file: "t.sav", every: 0.2, version, resumed: "Counter.Marks[2]" } },
    }));
};
const play = frames => execFileSync(exe, [project, "--headless", "--frames", String(frames), "--width", "64", "--height", "64", "--tools", path.join(root, ".toolchain"), "--save-dir", kept],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, SGPU_AUDIO_BACKEND: "null" } });
const read = () => {
    const d = fs.readFileSync(file), out = {};
    let p = 12;
    const u = () => (p += 4, d.readUInt32LE(p - 4));
    const s = () => { const n = u(); p += n; return d.toString("utf8", p - n, p); };
    for (let parts = u(); parts > 0; parts--) {
        const type = s(), count = u(), nf = u(), fields = [], who = [];
        for (let i = 0; i < nf; i++) { const name = s(); fields.push([name, u()]); }
        for (let i = 0; i < count; i++) { const id = u(); u(); who.push(id); }
        for (const id of who) for (const [name, size] of fields) {
            out[`${type}.${id}.${name}`] = name === "Seen" ? d.readFloatLE(p) : size === 4 ? d.readInt32LE(p) : Array.from({ length: size / 4 }, (_, k) => d.readInt32LE(p + 4 * k));
            p += size;
        }
    }
    return out;
};
let wrong = 0;
const check = (what, ok, ...seen) => { console.log(ok ? "ok   " : "WRONG", what, ok ? "" : JSON.stringify(seen)); if (!ok) wrong++; };

write(1);
play(60);
const a = read();
check("both counters are kept", a["Counter.1.Count"] > 140 && a["Counter.2.Count"] > a["Counter.1.Count"], a);
play(30);
const b = read();
check("they go on from there", b["Counter.1.Count"] > a["Counter.1.Count"] + 15 && b["Counter.1.Count"] <= a["Counter.1.Count"] + 30, a, b);
check("each with its own step", b["Counter.2.Count"] - a["Counter.2.Count"] === 3 * (b["Counter.1.Count"] - a["Counter.1.Count"]), a, b);
check("[Local] fields too", b["Counter.1.Seen"] > a["Counter.1.Seen"] + 7, a, b);
check("and the game is told", a["Counter.1.Marks"][2] === 0 && b["Counter.1.Marks"][2] === 1, a, b);
write(1, "[State] public int Later = 7;");
play(30);
const c = read();
check("a new field has its default, the rest goes on", c["Counter.1.Later"] === 7 && c["Counter.1.Count"] > b["Counter.1.Count"], c);
write(2);
play(20);
check("another version starts afresh, the old file is put aside", read()["Counter.1.Count"] < 130 && fs.existsSync(file + ".old"), read());
fs.writeFileSync(file, fs.readFileSync(file).subarray(0, 60));
play(20);
check("half a file changes nothing", read()["Counter.1.Count"] < 130, read());
fs.rmSync(dir, { recursive: true, force: true });
console.log(wrong ? `${wrong} wrong` : "save: ok");
process.exit(wrong ? 1 : 0);
