#!/usr/bin/env node
// The sound room: what a game just played, each of its sounds, new ones from ElevenLabs, and Codex to talk it over with.
// The player opens it with F10: on a Mac over the game (mac/player/soundroom.m), on Windows in a window of the browser (src/player/soundroom.c). Without a game: node tools/soundroom/server.mjs <project>, and open the address it says.
//
//   sounds-made/          in the project, belongs into git: every sound that was put into the game here (the file itself); made.json says how each was made,
//                         notes.json what somebody noted about a sound. A tool that writes the project's sounds has to leave those in made.json alone.
//   .sgpu/soundroom/      takes that were only tried, and each replaced sound as it was before
//   soundroom.json        in the project, optional: { "hall": 0..1, "about": "what Codex should know about this game's sounds",
//                         "sounds": "a .json file of the project, { family: { says, group } }: what each sound is, in plain words, and with which others it stands",
//                         "style": "a .css file of the project, over the page's own: the look of the game's windows" }
//
// The key: ELEVENLABS_API_KEY, or ~/.config/<the game's name>/elevenlabs.key, or the macOS Keychain (elevenlabs-api-key). It is never written down or sent to the page.
// It listens on this computer only, and every request needs the token of the address: what is asked here costs credits and starts programs.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] || ".");
/** a player without a page of its own (Windows): it and the page talk through this program, a line of standard input or output at a time (src/player/soundroom.c says which) */
const PIPED = !!process.env.SOUNDROOM_PLAYER;
const TOKEN = process.env.SOUNDROOM_TOKEN || crypto.randomBytes(16).toString("hex");
const MADE = path.join(ROOT, "sounds-made"), ROOM = path.join(ROOT, ".sgpu", "soundroom"), TAKES = path.join(ROOM, "takes"), BEFORE = path.join(ROOM, "before");
const SR = 48000, PER_SECOND = 11;      // (credits a second of sound costs, about)
const AGENT_MAY = Number(process.env.SOUNDROOM_AGENT_CREDITS || 1500);      // credits Codex may spend in one conversation
for (const d of [TAKES, BEFORE]) fs.mkdirSync(d, { recursive: true });

const read = (f, other) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return other; } };
const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + ".part", JSON.stringify(v, null, 1) + "\n"); fs.renameSync(f + ".part", f); };
const fail = (code, text) => Object.assign(new Error(text), { code });
const newId = () => Date.now().toString(36) + crypto.randomBytes(2).toString("hex");
const project = read(path.join(ROOT, "project.json"), {});
const NAME = project.info?.name || path.basename(ROOT), SLUG = NAME.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const settings = { hall: 0.25, about: "", ...read(path.join(ROOT, "soundroom.json"), {}) };
const made = read(path.join(MADE, "made.json"), {}), notes = read(path.join(MADE, "notes.json"), {}), takes = read(path.join(ROOM, "takes.json"), []);
let heard = { now: 0, list: [] }, selected = null;

// ------------------------------------------------------------------ the project's sounds
const files = project.sgpu?.events?.sounds || [];
const stem = f => path.basename(f).replace(/\.[^.]+$/, "");
const says = settings.sounds ? read(path.join(ROOT, settings.sounds), {}) : {};
const sounds = (() => {      // ember1..ember4 are one sound with four variants. Music never is, and a piece that is called like a sound says so
    const isMusic = f => /\.mp3$/i.test(f), all = new Set(files.filter(f => !isMusic(f)).map(stem));
    return files.map((file, i) => {
        const s = stem(file), music = isMusic(file), m = !music && s.match(/^(.*?)(\d+)$/), name = music && all.has(s) ? s + "-music" : s;
        const family = m && all.has(m[1] + "1") && all.has(m[1] + "2") && !all.has(m[1]) ? m[1] : name, about = music ? null : says[family];
        return { i, file, name, family, music, says: about?.says, group: music ? "Music" : about?.group };
    });
})();
function find(n) { const s = sounds.find(k => k.name === n) || sounds.find(k => k.family === n); if (!s) throw fail(404, "no sound called " + n); return s; }
const inGame = s => path.join(ROOT, s.file);
const kept = s => path.join(BEFORE, path.basename(s.file));      // as it was before it was replaced here
const original = s => fs.existsSync(kept(s)) ? kept(s) : inGame(s);

// ------------------------------------------------------------------ sound as numbers: left, right, left...
const RAW = ["-f", "f32le", "-ac", "2", "-ar", String(SR)], bytes = x => Buffer.from(x.buffer, x.byteOffset, x.byteLength);
function ff(args, input) {
    const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...args], { input, maxBuffer: 1 << 29 });
    if (r.error) throw fail(500, process.platform === "win32" ? "ffmpeg is missing (winget install ffmpeg)" : "ffmpeg is missing (brew install ffmpeg)");
    if (r.status) throw fail(500, "ffmpeg: " + r.stderr.toString().slice(0, 300));
    return r.stdout;
}
const f32 = b => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~7)));
const load = (file, filter) => f32(ff(["-i", file, ...(filter ? ["-af", filter] : []), ...RAW, "-"]));
const store = (x, file) => ff([...RAW, "-i", "-", "-sample_fmt", "s16", file], bytes(x));
const peakOf = x => { let p = 0; for (const v of x) { const a = Math.abs(v); if (a > p) p = a; } return p; };
/** how loud it is where it is loudest (50 ms), the lows weighed as little as the ear does, in decibels. whole: all of it (loops) */
function loudness(x, whole) {
    const k = Math.exp(-2 * Math.PI * 170 / SR), n = x.length / 2, e = new Float64Array(n);
    let l = 0, r = 0, pl = 0, pr = 0;
    for (let i = 0; i < n; i++) { const a = x[i * 2], b = x[i * 2 + 1]; l = k * (l + a - pl); r = k * (r + b - pr); pl = a; pr = b; e[i] = (l * l + r * r) / 2; }
    const w = Math.max(1, whole ? n : Math.min(n, SR / 20)); let s = 0, most = 0;
    for (let i = 0; i < n; i++) { s += e[i]; if (i >= w) s -= e[i - w]; if (i >= w - 1 && s > most) most = s; }
    return 10 * Math.log10(most / w + 1e-12);
}
function gained(x, gain) {      // never over the top: the tips are rounded
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) { const v = x[i] * gain, a = Math.abs(v); y[i] = a < .5 ? v : Math.sign(v) * (.5 + .45 * Math.tanh((a - .5) / .45)); }
    return y;
}
function faded(x, seconds) { const n = x.length / 2, m = Math.min(n, Math.round(seconds * SR)); for (let i = 0; i < m; i++) { x[(n - 1 - i) * 2] *= i / m; x[(n - 1 - i) * 2 + 1] *= i / m; } return x; }
function trimmed(x) {      // it begins at once, and ends when it is over
    const top = peakOf(x), n = x.length / 2, at = i => Math.max(Math.abs(x[i * 2]), Math.abs(x[i * 2 + 1])); let a = 0, b = n - 1;
    while (a < n - 1 && at(a) < top * .03) a++;
    while (b > a && at(b) < top * .003) b--;
    a = Math.max(0, a - Math.round(SR * .004)); b = Math.min(n, b + Math.round(SR * .03));
    return faded(x.slice(a * 2, b * 2), .02);
}
function goingRound(x) {      // a loop: its end flows into its beginning
    const n = x.length / 2, f = Math.min(Math.floor(n / 4), SR / 2), y = x.slice(0, (n - f) * 2);
    for (let i = 0; i < f; i++) { const a = Math.sin(i / f * Math.PI / 2), b = Math.cos(i / f * Math.PI / 2); for (const c of [0, 1]) y[i * 2 + c] = x[i * 2 + c] * a + x[(n - f + i) * 2 + c] * b; }
    return y;
}
const HALL = path.join(ROOM, "hall.wav");
function inHall(x, wet) {      // the same stone hall for all: a few early echoes and a tail that loses its highs
    if (!(wet > 0)) return x;
    if (!fs.existsSync(HALL)) {
        let seed = 5; const rnd = () => (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1, n = Math.round(SR * 1.1), h = new Float32Array(n * 2);
        for (let i = 0; i < n * 2; i++) h[i] = rnd() * Math.exp(-(i >> 1) / n * 6);
        const y = f32(ff([...RAW, "-i", "-", "-af", "highpass=f=140,lowpass=f=3200", ...RAW, "-"], bytes(h)));
        let e = 0; for (const v of y) e += v * v; const k = 1 / Math.sqrt(e / 2); for (let i = 0; i < y.length; i++) y[i] *= k;
        for (const [d, g] of [[.013, .5], [.021, .42], [.034, .33], [.049, .25]]) for (const c of [0, 1]) y[Math.floor((d + c * .0037) * SR) * 2 + c] += g;
        ff([...RAW, "-i", "-", "-c:a", "pcm_f32le", HALL], bytes(y));
    }
    const dry = path.join(ROOM, `dry-${newId()}.wav`), long = new Float32Array(x.length + Math.round(SR * 1.2) * 2); long.set(x);
    try {
        ff([...RAW, "-i", "-", "-c:a", "pcm_f32le", dry], bytes(long));
        const tail = f32(ff(["-i", dry, "-i", HALL, "-filter_complex", "[0:a][1:a]afir=dry=1:wet=1:irnorm=-1", ...RAW, "-"]));
        for (let i = 0; i < long.length; i++) long[i] += (tail[i] || 0) * wet;
        return long;
    } finally { fs.rmSync(dry, { force: true }); }
}
function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(-2 * Math.PI / len * k), s = Math.sin(-2 * Math.PI / len * k);
        for (let u = k; u < n; u += len) { const v = u + len / 2, tr = re[v] * c - im[v] * s, ti = re[v] * s + im[v] * c; re[v] = re[u] - tr; im[v] = im[u] - ti; re[u] += tr; im[u] += ti; }
    }
}
/** what can be said about a sound without ears, for Codex has none */
function measure(file) {
    const x = load(file).subarray(0, SR * 60 * 2), n = x.length / 2, size = 4096, re = new Float64Array(size), im = new Float64Array(size), power = new Float64Array(size / 2);
    for (let at = 0; at < Math.max(1, n - size); at += size / 2) {
        for (let i = 0; i < size; i++) { const k = at + i; re[i] = k < n ? (x[k * 2] + x[k * 2 + 1]) / 2 * (.5 - .5 * Math.cos(2 * Math.PI * i / size)) : 0; im[i] = 0; }
        fft(re, im); for (let i = 0; i < size / 2; i++) power[i] += re[i] * re[i] + im[i] * im[i];
    }
    const hz = i => i * SR / size, between = (lo, hi) => { let s = 0; for (let i = 1; i < size / 2; i++) if (hz(i) >= lo && hz(i) < hi) s += power[i]; return s; }, all = between(0, SR) + 1e-12;
    let weighed = 0; for (let i = 1; i < size / 2; i++) weighed += power[i] * hz(i);
    const env = [], w = SR / 50; for (let i = 0; i < n; i += w) { let p = 0; for (let k = i; k < Math.min(n, i + w); k++) p = Math.max(p, Math.abs(x[k * 2]), Math.abs(x[k * 2 + 1])); env.push(p); }
    const top = Math.max(1e-9, peakOf(x));
    return { seconds: +(n / SR).toFixed(2), loudness_db: +loudness(x).toFixed(1), peak: +top.toFixed(2), half_its_height_after_s: Math.max(0, env.findIndex(v => v > top * .5)) / 50, gone_after_s: (env.findLastIndex(v => v > top * .1) + 1) / 50, centre_hz: Math.round(weighed / all),
        percent_in: { "below 80 Hz": between(0, 80), "80-300": between(80, 300), "300-1000": between(300, 1000), "1000-3000": between(1000, 3000), "3000-8000": between(3000, 8000), "above 8000": between(8000, SR) } , all };
}
const measured = file => { const m = measure(file); for (const k in m.percent_in) m.percent_in[k] = Math.round(100 * m.percent_in[k] / m.all); delete m.all; return m; };

// ------------------------------------------------------------------ ElevenLabs
let key = process.env.ELEVENLABS_API_KEY || "";
if (!key) try { key = fs.readFileSync(path.join(os.homedir(), ".config", SLUG, "elevenlabs.key"), "utf8").trim(); } catch { /* the next place */ }
if (!key && process.platform === "darwin") try { key = execFileSync("security", ["find-generic-password", "-s", "elevenlabs-api-key", "-w"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { /* none */ }
async function eleven(url, body) {
    if (!key) throw fail(400, `no ElevenLabs key: put it into ~/.config/${SLUG}/elevenlabs.key`);
    const r = await fetch("https://api.elevenlabs.io" + url, { method: body ? "POST" : "GET", headers: { "xi-api-key": key, "Content-Type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(120000) });
    if (r.ok) return r;
    let why = await r.text(); try { const d = JSON.parse(why).detail; why = d?.message || d?.[0]?.msg || JSON.stringify(d); } catch { /* as it came */ }
    throw fail(502, `ElevenLabs (${r.status}): ${String(why).slice(0, 300)}`);
}
let credits = null;
async function askCredits() { try { const d = await (await eleven("/v1/user/subscription")).json(); credits = { left: d.character_limit - d.character_count, plan: d.tier }; say("credits", credits); } catch { /* it is only shown */ } }

const shown = t => ({ ...t, path: undefined });
function keep(x, take) {
    take.id = newId(); take.path = path.join(TAKES, take.id + ".flac"); store(x, take.path); take.seconds = +(x.length / 2 / SR).toFixed(2); take.time = Date.now(); takes.push(take);
    if (takes.length > 400) for (const old of takes.splice(0, takes.length - 400)) fs.rmSync(old.path, { force: true });
    write(path.join(ROOM, "takes.json"), takes); say("take", shown(take)); return take;
}
const within = (v, lo, hi, other) => v !== "" && v != null && Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : other;

let spent = 0;      // by Codex, in this conversation
async function make({ sound, prompt, seconds, influence, count, loop = false, hall, by = "you" }) {
    const s = find(sound); prompt = String(prompt || "").trim();
    if (!prompt) throw fail(400, "say what it should sound like");
    if (prompt.length > 450) throw fail(400, "that description is too long (450 letters at most)");
    if (s.music) throw fail(400, "music isn't made here: listen to it, or note what is wrong with it");
    count = Math.round(within(count, 1, 6, 3)); seconds = within(seconds, .5, 22, 1); influence = within(influence, 0, 1, .5); hall = loop ? 0 : within(hall, 0, 1, settings.hall);
    const cost = Math.ceil(count * seconds * PER_SECOND);
    if (by === "Codex") {
        if (spent + cost > AGENT_MAY) throw fail(402, `that would go over the ${AGENT_MAY} credits you may spend in one conversation (${spent} are spent). The user can press Make themselves, or begin a new conversation`);
        spent += cost;
    }
    const goal = loudness(load(original(s)), loop), busy = newId(); say("busy", { id: busy, family: s.family, count, by });
    try {
        const done = await Promise.allSettled(Array.from({ length: count }, async () => {
            const raw = Buffer.from(await (await eleven("/v1/sound-generation?output_format=pcm_48000", { text: prompt, duration_seconds: seconds, prompt_influence: influence, model_id: "eleven_text_to_sound_v3" })).arrayBuffer());
            const x = new Float32Array((raw.length >> 2) * 2); for (let i = 0; i < x.length; i++) x[i] = raw.readInt16LE(i * 2) / 32768;
            if (peakOf(x) < .001) throw fail(502, "ElevenLabs sent silence");
            let y = loop ? goingRound(x) : trimmed(x); if (hall > 0) y = trimmed(inHall(gained(y, .5 / peakOf(y)), hall));
            return keep(gained(y, 10 ** ((goal - loudness(y, loop)) / 20)), { sound: s.name, family: s.family, prompt, influence, asked: seconds, loop, hall, by });
        }));
        askCredits(); const good = done.filter(d => d.status === "fulfilled").map(d => shown(d.value));
        if (!good.length) throw done[0].reason;
        return good;
    } finally { say("done", { id: busy }); }
}
/** a take, or the sound as it is, changed without ElevenLabs: costs nothing */
function rework({ sound, take, by = "you", ...o }) {
    const s = find(sound), t = take && takes.find(k => k.id === take);
    if (s.music) throw fail(400, "music isn't changed here");
    if (take && !t) throw fail(404, "no such take");
    const gain = within(o.gain, -24, 24, 0), pitch = within(o.pitch, -24, 24, 0), speed = within(o.speed, .5, 2, 1), from = within(o.from, 0, 30, 0), to = within(o.to, 0, 30, 0), low = within(o.low, 0, 8000, 0), high = within(o.high, 0, 20000, 0), fade = within(o.fade, 0, 10, 0), hall = within(o.hall, 0, 1, 0);
    const k = 2 ** (pitch / 12), filter = ["aresample=" + SR];
    if (from || to) filter.push(`atrim=start=${from}${to > from ? ":end=" + to : ""}`, "asetpts=PTS-STARTPTS");
    if (k !== 1) filter.push("asetrate=" + Math.round(SR * k), "aresample=" + SR);
    for (let left = speed / k; Math.abs(left - 1) > .001;) { const step = Math.max(.5, Math.min(2, left)); filter.push("atempo=" + step.toFixed(5)); left /= step; }
    if (low) filter.push("highpass=f=" + low);
    if (high) filter.push("lowpass=f=" + high);
    let x = load(t ? t.path : inGame(s), filter.join(",")); if (!x.length) throw fail(400, "nothing is left of it");
    if (fade) faded(x, fade);
    if (hall) x = trimmed(inHall(x, hall));
    x = gained(x, 10 ** (gain / 20));
    const plus = v => (v > 0 ? "+" : "") + v, what = [gain && plus(gain) + " dB", pitch && plus(pitch) + " half tones", speed !== 1 && "speed ×" + speed, (from || to) && `cut to ${from}–${to || "the end"} s`, low && `nothing below ${low} Hz`, high && `nothing above ${high} Hz`, fade && `fades ${fade} s`, hall && "hall " + hall].filter(Boolean).join(", ") || "as it was";
    return shown(keep(x, { sound: s.name, family: s.family, prompt: t?.prompt, rework: (t?.rework ? t.rework + "; " : "") + what, from: take || "the game's", by }));
}
/** puts a take into the game: the file itself, at once. What was there is kept */
function use({ take, sound }) {
    const t = takes.find(k => k.id === take); if (!t) throw fail(404, "no such take");
    const s = find(sound || t.sound); if (s.music) throw fail(400, "music isn't replaced here");
    if (!fs.existsSync(kept(s))) fs.copyFileSync(inGame(s), kept(s));
    fs.mkdirSync(MADE, { recursive: true }); fs.copyFileSync(t.path, path.join(MADE, s.name + ".flac"));
    if (/\.flac$/i.test(s.file)) fs.copyFileSync(t.path, inGame(s)); else ff(["-i", t.path, inGame(s)]);
    made[s.name] = { prompt: t.prompt, influence: t.influence, seconds: t.asked, rework: t.rework, hall: t.hall, by: t.by, time: new Date().toISOString().slice(0, 16) }; write(path.join(MADE, "made.json"), made);
    swap(s); say("made", made); return { now_in_the_game: s.name };
}
function undo({ sound }) {
    const s = find(sound); if (!fs.existsSync(kept(s))) throw fail(404, s.name + " was never replaced here");
    fs.copyFileSync(kept(s), inGame(s)); fs.rmSync(path.join(MADE, s.name + ".flac"), { force: true }); delete made[s.name]; write(path.join(MADE, "made.json"), made);
    swap(s); say("made", made); return { as_before: s.name };
}
function swap(s) {      // the running game takes a sound from a new path, for the old one stays decoded
    const live = path.join(ROOM, "live"); fs.mkdirSync(live, { recursive: true });
    for (const f of fs.readdirSync(live)) if (f.startsWith(s.name + "@")) fs.rmSync(path.join(live, f), { force: true });
    const to = path.join(live, `${s.name}@${newId()}${path.extname(s.file)}`); fs.copyFileSync(inGame(s), to); if (PIPED) toPlayer(`swap ${s.i} ${to}`); say("swap", { i: s.i, name: s.name, path: to });
}
function note({ sound, text }) {
    const s = find(sound), t = String(text || "").trim().slice(0, 500); if (t) notes[s.family] = t; else delete notes[s.family];
    write(path.join(MADE, "notes.json"), notes); say("notes", notes); return notes;
}
function justHeard(seconds) {
    const rows = {};
    for (const h of heard.list) {
        const ago = heard.now - h.to, s = sounds[h.sound]; if (!s || ago > seconds || (h.flags & 1 && h.volume < .02)) continue;      // (a loop too quiet to hear)
        const r = rows[s.family] ??= { family: s.family, says: s.says, count: 0, seconds_ago: 99, variants: {}, loop: false };
        r.count++; r.seconds_ago = Math.min(r.seconds_ago, +ago.toFixed(2)); r.variants[s.name] = (r.variants[s.name] || 0) + 1; r.loop ||= !!(h.flags & 1); r.volume = +h.volume.toFixed(2); r.pitch = +h.pitch.toFixed(2);
    }
    return Object.values(rows).sort((a, b) => a.seconds_ago - b.seconds_ago);
}
function play({ sound, take }) {
    const t = take && takes.find(k => k.id === take); if (take && !t) throw fail(404, "no such take");
    const s = find(sound || t?.sound); say("play", { family: s.family, name: s.name, take: t?.id }); return { plays: t ? "a take for " + t.sound : s.name };
}
function info(n) {
    const s = find(n);
    return { name: s.name, says: s.says, group: s.group, file: s.file, variants: sounds.filter(k => k.family === s.family).map(k => k.name), measured: measured(inGame(s)), before_it_was_replaced: fs.existsSync(kept(s)) ? measured(kept(s)) : undefined, made: made[s.name], note: notes[s.family], takes: takes.filter(t => t.family === s.family).slice(-12).map(shown) };
}
function list(part) {
    const by = {}, q = String(part || "").toLowerCase(); for (const s of sounds) if (!q || `${s.name} ${s.says || ""}`.toLowerCase().includes(q)) (by[s.family] ??= []).push(s.name);
    return Object.entries(by).map(([f, v]) => ({ family: f, says: find(f).says, variants: v.length, note: notes[f], replaced: v.filter(n => made[n]).length || undefined }));
}

// ------------------------------------------------------------------ Codex
let codex = null, thinking = false, thread = read(path.join(ROOM, "thread.json"), null);
let chat = read(path.join(ROOM, "talk.json"), []);
const chatSaved = () => write(path.join(ROOM, "talk.json"), chat.slice(-200));
const threadIs = id => { thread = id; write(path.join(ROOM, "thread.json"), id); };
const thinks = on => { thinking = on; say("thinking", on); };
const ABOUT = `You are the sound designer in the sound room of the game "${NAME}": a page that lies over the paused game (F10). The person beside you plays the game, hears something they don't like, and wants it better with as little effort as possible.
You can't hear. You know a sound by what it is (list, info), by its numbers (info), by the code that plays it (grep for it in Code/; Sfx.X is the sound "x"), and by what the person says about it. Never claim to have listened: say what you made, and which take to try first and why.
You change sounds only with the tools of "soundroom", and nothing else in the project: you may read files, not write them.
A second of sound costs about ${PER_SECOND} credits; you may spend ${AGENT_MAY} in one conversation. Make 2 to 4 takes at a time. If only loudness, length, pitch or brightness is wrong, rework it instead of making it anew: that costs nothing.
Put a take into the game (use) only when the person asked for it or picked it. A sound with variants needs new ones for each of them, alike but not the same. When you made something, play the one you would take.
A good description for ElevenLabs is one short, physical sentence: what happens, of which material, how large, how it ends ("Small icicle snapping, one crisp glassy tick, dry, one-shot"). No names from the game, and never the word microphone. What is heard often is short and soft.
Do what is asked right away instead of asking back, unless it can't be guessed. Don't announce what you are about to do. Answer in two or three plain sentences, no headings, no lists, and without the ids of takes: on the page the newest stand at the top, so say "the top one", "the second".
${settings.about}`;
/** the command codex. On Windows npm puts a .cmd there, which spawn can't start without a shell, and a shell would read the arguments anew: so the program behind it */
function codexIs() {
    if (process.platform !== "win32") return ["codex"];
    for (const d of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
        const js = path.join(d, "node_modules", "@openai", "codex", "bin", "codex.js");
        if (fs.existsSync(path.join(d, "codex.exe"))) return [path.join(d, "codex.exe")];
        if (fs.existsSync(path.join(d, "codex.cmd")) && fs.existsSync(js)) return [process.execPath, js];
    }
    return ["codex"];
}
/** the model of the player's own Codex; its other settings (more tools, for one) are left out here */
const MODEL = process.env.SOUNDROOM_MODEL || (() => { try { return fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "config.toml"), "utf8").split(/^\[/m)[0].match(/^model\s*=\s*"([^"]+)"/m)?.[1]; } catch { return null; } })();
function line(who, text) { const l = { id: newId(), who, text }; chat.push(l); chatSaved(); say("line", l); return l; }
function talk({ text }) {
    text = String(text || "").trim(); if (!text) throw fail(400, "nothing to say");
    if (thinking) throw fail(409, "it is still busy with the last one");
    line("you", text); thinks(true);
    const set = { sandbox_mode: "read-only", approval_policy: "never", model_reasoning_effort: "medium", developer_instructions: ABOUT, "mcp_servers.soundroom.command": process.execPath, "mcp_servers.soundroom.args": [path.join(HERE, "mcp.mjs")],
        "mcp_servers.soundroom.env_vars": ["SOUNDROOM_URL", "SOUNDROOM_TOKEN"], "mcp_servers.soundroom.default_tools_approval_mode": "approve", "mcp_servers.soundroom.tool_timeout_sec": 180 };
    const args = ["exec", ...(thread ? ["resume"] : []), "--json", "--ignore-user-config", "--skip-git-repo-check", ...(MODEL ? ["-m", MODEL] : []), ...Object.entries(set).flatMap(([k, v]) => ["-c", `${k}=${JSON.stringify(v)}`]), ...(thread ? [thread] : []), "-"];
    const env = { ...process.env, SOUNDROOM_URL: `http://127.0.0.1:${server.address().port}`, SOUNDROOM_TOKEN: TOKEN }; delete env.ELEVENLABS_API_KEY;
    const [command, ...before] = codexIs(), me = codex = spawn(command, [...before, ...args], { cwd: ROOT, env, stdio: ["pipe", "pipe", "pipe"] }); let rest = "", err = "", wrong = "";
    me.stdout.setEncoding("utf8"); me.stdout.on("data", d => {
        rest += d; let at;
        while ((at = rest.indexOf("\n")) >= 0) { const l = rest.slice(0, at); rest = rest.slice(at + 1); if (l.trim() && me === codex) try { wrong = fromCodex(JSON.parse(l)) || wrong; } catch (e) { console.error("codex:", e.message); } }
    });
    me.stderr.on("data", d => { err = (err + d).slice(-600); });
    me.stdin.on("error", () => {});
    const over = why => { if (me !== codex) return; codex = null; if (why) line("error", why); thinks(false); };
    me.on("error", e => over(e.code === "ENOENT" ? "Codex isn't installed here (there is no command \"codex\")." : e.message));
    me.on("close", c => over(wrong || c ? "Codex stopped: " + (wrong || err.trim() || "code " + c).slice(0, 400) : ""));
    me.stdin.end(`[The page now: selected sound: ${selected || "none"}. Heard in the last 3 seconds: ${justHeard(3).map(r => `${r.family} x${r.count}`).join(", ") || "nothing"}.]\n${text}`);
}
function fromCodex(j) {      // -> what went wrong, if something did
    const i = j.item;
    if (j.type === "thread.started") threadIs(j.thread_id);
    else if (j.type === "item.completed" && i.type === "agent_message" && i.text.trim()) line("agent", i.text.trim());
    else if (j.type === "item.started" && i.type === "mcp_tool_call") line("does", [i.tool, ...Object.entries(i.arguments || {}).map(([k, v]) => k === "sound" || k === "prompt" || k === "text" ? v : k === "take" ? "a take" : `${k} ${v}`)].join(" "));
    else if (j.type === "item.started" && i.type === "command_execution") { if (chat.at(-1)?.text !== "reads the code") line("does", "reads the code"); }
    else if (j.type === "turn.failed") return j.error?.message || "the turn failed";
}
function quiet() { const c = codex; codex = null; c?.kill(); thinks(false); }

// ------------------------------------------------------------------ the page
const listeners = new Set();
function say(what, data) { for (const r of listeners) r.write(`event: ${what}\ndata: ${JSON.stringify(data)}\n\n`); }
const toPlayer = line => { if (PIPED) console.log("PLAYER " + line); };
function fromPlayer(line) { const m = JSON.parse(line); if (m.hidden) return say("hidden", {}); if (Array.isArray(m.list)) { heard = { now: Number(m.now) || 0, list: m.list }; isLive = !!m.live; say("heard", { ...heard, live: isLive }); } }
let gone = null, isLive = false;
const does = {
    "POST /api/player": m => { if (m.ready) toPlayer("ready"); else if (m.close) toPlayer("close"); else if ("live" in m) toPlayer("live " + (m.live ? 1 : 0)); },
    "GET /api/state": () => ({ name: NAME, sounds, made, notes, takes: takes.map(shown), chat, credits, key: !!key, hall: settings.hall, perSecond: PER_SECOND, thinking, piped: PIPED }),
    "POST /api/make": make, "POST /api/rework": rework, "POST /api/use": use, "POST /api/undo": undo, "POST /api/note": note, "POST /api/talk": talk, "POST /api/quiet": quiet, "POST /api/play": play,
    "POST /api/anew": () => { quiet(); threadIs(null); spent = 0; chat = []; chatSaved(); },
    "POST /api/heard": b => { if (Array.isArray(b.list)) heard = { now: Number(b.now) || 0, list: b.list }; if ("selected" in b) selected = b.selected; },
    "GET /api/heard": b => ({ heard: justHeard(Number(b.seconds) || 3), selected }),
    "GET /api/list": b => list(b.part), "GET /api/info": b => info(b.sound),
};
const TYPES = { ".flac": "audio/flac", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg" };
const LOOKS = { ".css": "text/css; charset=utf-8", ".png": "image/png", ".webp": "image/webp", ".ttf": "font/ttf" };
const server = http.createServer(async (q, r) => {
    const url = new URL(q.url, "http://x");
    const send = (code, body, type) => { r.writeHead(code, { "Content-Type": type || "application/json", "Cache-Control": "no-store" }); r.end(type ? body : JSON.stringify(body ?? {})); };
    try {
        const look = url.pathname.match(/^\/game\/([0-9a-f]+)\/(.+)$/);      // what the project's style asks for: the token stands in the path, for a style can't add it
        if (look && look[1] === TOKEN) {
            const f = path.resolve(ROOT, decodeURIComponent(look[2])), type = LOOKS[path.extname(f).toLowerCase()];
            return type && f.startsWith(ROOT + path.sep) && fs.existsSync(f) ? send(200, fs.readFileSync(f), type) : send(404, { error: "it isn't there" });
        }
        if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(q.headers.host || "") || (q.headers["x-soundroom"] || url.searchParams.get("t")) !== TOKEN) return send(403, { error: "not for you" });
        if (url.pathname === "/") return send(200, fs.readFileSync(path.join(HERE, "page.html"), "utf8").replace("<!--style-->", settings.style ? `<link rel="stylesheet" href="/game/${TOKEN}/${settings.style}">` : ""), "text/html; charset=utf-8");
        if (url.pathname === "/events") { r.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" }); r.write(": hello\n\n"); if (PIPED) r.write(`event: heard\ndata: ${JSON.stringify({ ...heard, live: isLive })}\n\n`); listeners.add(r); clearTimeout(gone); q.on("close", () => { listeners.delete(r); if (!listeners.size) { clearTimeout(gone); gone = setTimeout(() => { if (!listeners.size) toPlayer("gone"); }, 1500); } }); return; }      // (a page that is loaded anew is back at once)
        if (url.pathname === "/audio") {
            const p = url.searchParams, file = p.get("take") ? takes.find(k => k.id === p.get("take"))?.path : p.get("before") ? original(find(p.get("sound"))) : inGame(find(p.get("sound")));
            if (!file || !fs.existsSync(file)) return send(404, { error: "it isn't there" });
            return send(200, fs.readFileSync(file), TYPES[path.extname(file).toLowerCase()] || "application/octet-stream");
        }
        const act = does[q.method + " " + url.pathname]; if (!act) return send(404, { error: "no such thing" });
        let body = Object.fromEntries(url.searchParams);
        if (q.method === "POST") { let t = ""; for await (const d of q) { t += d; if (t.length > 4e6) throw fail(413, "too much"); } body = JSON.parse(t || "{}"); }
        send(200, await act(body));
    } catch (e) { const known = typeof e.code === "number"; if (!known) console.error(e); send(known ? e.code : 500, { error: e.message }); }
});
server.listen(Number(process.env.SOUNDROOM_PORT || 0), "127.0.0.1", () => { console.log(`SOUNDROOM http://127.0.0.1:${server.address().port}/?t=${TOKEN}`); askCredits(); });
const end = () => { codex?.kill(); process.exit(0); };
process.on("SIGTERM", end); process.on("SIGINT", end);
if (PIPED) { let rest = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", d => { rest += d; let at; while ((at = rest.indexOf("\n")) >= 0) { const l = rest.slice(0, at); rest = rest.slice(at + 1); try { fromPlayer(l); } catch (e) { console.error("from the player: " + e.message); } } }); }
if (process.env.SOUNDROOM_CHILD) { process.stdin.on("end", end); process.stdin.on("error", end); process.stdin.resume(); }      // (the player is gone: so is this)
