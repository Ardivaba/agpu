#!/usr/bin/env node
// The sound room's helper with a player that has no page of its own (Windows, src/player/soundroom.c): what goes over its standard input and output,
// and who it answers. No game and no browser is started, nothing is asked of ElevenLabs or Codex. A few seconds.
//
//   node tests/soundroom/run.mjs [--player]      --player: the real player too, without a window (F10 at frame 60)
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "..", ".."), OUT = path.join(HERE, "out"), WIN = process.platform === "win32";
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(path.join(OUT, "a game", "snd"), { recursive: true }); fs.mkdirSync(path.join(OUT, "a game", "Code"), { recursive: true });
let failed = 0; const check = (ok, what, more = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || !more ? "" : ": " + more}`); if (!ok) failed++; };
const GAME = path.join(OUT, "a game"), wav = n => { const b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(48000, 24); b.writeUInt32LE(96000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 20)), 44 + i * 2); return b; };
fs.writeFileSync(path.join(GAME, "snd", "ping.wav"), wav(4800)); fs.writeFileSync(path.join(GAME, "snd", "thud.wav"), wav(9600));
fs.writeFileSync(path.join(GAME, "project.json"), JSON.stringify({ info: { name: "Room Test" }, renderpass: [], sgpu: { tickRate: 60, scene: "scene.json", components: "Code", events: { sounds: ["snd/ping.wav", "snd/thud.wav"] } } }));
fs.writeFileSync(path.join(GAME, "scene.json"), JSON.stringify({ schema: 1, camera: { position: [0, 2, 6], target: [0, 0, 0], fov: 55 }, meshes: [], entities: [{ id: 1, name: "Clock", components: [{ type: "Clock" }] }] }));
fs.writeFileSync(path.join(GAME, "Code", "Clock.glsl"), "[State] int Ticks;\nvoid OnFixedUpdate() { Ticks++; }\n");
const wait = async (f, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 40)); } return null; };
const env = { ...process.env, SOUNDROOM_CHILD: "1", SOUNDROOM_PLAYER: "1", ELEVENLABS_API_KEY: "", HOME: OUT, USERPROFILE: OUT };

async function helper() {
    const p = spawn(process.execPath, [path.join(ROOT, "tools", "soundroom", "server.mjs"), GAME], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true }); let said = "", err = "", over = null;
    p.stdout.on("data", d => (said += d)); p.stderr.on("data", d => (err += d)); p.on("close", c => (over = c));
    const url = await wait(() => said.match(/^SOUNDROOM (http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+)\r?$/m)?.[1]); check(url, "helper: it says where it is, on this PC only", said + err); if (!url) return p.kill();
    const at = new URL(url), t = at.searchParams.get("t"), base = at.origin, ask = (w, body, secret = t) => fetch(base + "/api/" + w, { method: body ? "POST" : "GET", headers: { "x-soundroom": secret, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    check((await ask("state", null, "0123")).status === 403, "helper: nobody without the secret is answered"); const s = await (await ask("state")).json(); check(s.piped === true && s.sounds.length === 2, "helper: the page is told that it talks through it", JSON.stringify(s).slice(0, 200));
    const page = await (await fetch(url)).text(); check(page.includes("S.piped"), "helper: the page is there");
    p.stdin.write('{"now":2.5,"live":false,"list":[{"sound":0,"flags":0,"from":2.000,"to":2.000,"volume":0.700,"pitch":1.000}]}\n'); await wait(async () => (await (await ask("heard?seconds=3")).json()).heard?.length);
    const stop = new AbortController(); let events = ""; (async () => { try { const r = await fetch(`${base}/events?t=${t}`, { signal: stop.signal }); for await (const d of r.body) events += Buffer.from(d).toString(); } catch { /* closed below */ } })(); await wait(() => events.includes("hello"));
    check(await wait(() => events.includes('"volume":0.7'), 2000), "helper: a page that comes later is told what was played before", events);
    p.stdin.write('{"now":5.5,"live":true,"list":[{"sound":1,"flags":0,"from":5.000,"to":5.000,"volume":0.800,"pitch":1.100}]}\n'); check(await wait(() => events.includes("event: heard") && events.includes('"live":true') && events.includes('"pitch":1.1')), "helper: what was played reaches the page", events);
    check((await (await ask("heard?seconds=3")).json()).heard?.[0]?.family === "thud", "helper: and is there for Codex to ask");
    p.stdin.write('{"hidden":true}\n'); check(await wait(() => events.includes("event: hidden")), "helper: F10 once more reaches the page"); p.stdin.write("nonsense\n");
    for (const [m, l] of [[{ ready: true }, "ready"], [{ close: true }, "close"], [{ live: true }, "live 1"], [{ live: false }, "live 0"]]) { await ask("player", m); check(await wait(() => said.split(/\r?\n/).includes("PLAYER " + l), 2000), "helper: the page's word reaches the player: " + l, said); }
    const kept = path.join(GAME, ".sgpu", "soundroom"); const before = fs.existsSync(kept) && fs.readdirSync(kept, { recursive: true }); await ask("note", { sound: "ping", text: "too sharp" }); check(fs.readFileSync(path.join(GAME, "sounds-made", "notes.json"), "utf8").includes("too sharp"), "helper: a note is kept", String(before));
    const dir = fs.readFileSync(path.join(ROOT, "tools", "soundroom", "server.mjs"), "utf8").match(/BEFORE = path\.join\(ROOM, "([^"]+)"\)/)?.[1]; if (dir) { fs.mkdirSync(path.join(kept, dir), { recursive: true }); fs.copyFileSync(path.join(GAME, "snd", "ping.wav"), path.join(kept, dir, "ping.wav")); await ask("undo", { sound: "ping" }); const l = await wait(() => said.match(/^PLAYER swap (\d+) (.+?)\r?$/m), 3000); check(l && l[1] === "0" && fs.existsSync(l[2]), "helper: a changed sound goes to the player at once", said); } else check(false, "helper: where the old sounds lie");
    stop.abort(); check(await wait(() => said.includes("PLAYER gone"), 5000), "helper: the last page closed: the player hears it", said); p.stdin.end(); check(await wait(() => over !== null, 4000), "helper: it ends with the player"); if (over === null) p.kill();
}
async function player() {
    const exe = process.env.SGPU_TEST_PLAYER || path.join(ROOT, "build", "sgpu-player.exe"); let out = "", over = null;
    const p = spawn(exe, [GAME, "--tools", path.join(ROOT, ".toolchain"), "--headless", "--realtime", "--width", "64", "--height", "64", "--frames", "2400", "--sound-room", "60"], { windowsHide: true, env: { ...env, SOUNDROOM_CHILD: "", SOUNDROOM_PLAYER: "", SGPU_AUDIO_BACKEND: "null" } });
    p.stdout.on("data", d => (out += d)); p.stderr.on("data", d => (out += d)); p.on("close", c => (over = c)); check(await wait(() => out.includes("sound room: it is up"), 60000), "player: F10 starts the helper", out.slice(-800)); check(out.includes("suspended at frame"), "player: alone, the game stands still"); await wait(() => over !== null, 90000);
    check(over === 0, "player: and ends as ever", `exit ${over}\n${out.slice(-600)}`); if (over === null) p.kill();
}
await helper(); if (process.argv.includes("--player") && WIN) await player();
console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
