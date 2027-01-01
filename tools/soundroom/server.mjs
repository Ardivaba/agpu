#!/usr/bin/env node
// The sound room: what a game just played, each of its sounds, and new ones from ElevenLabs.
// The player opens it with F10: on a Mac over the game (mac/player/soundroom.m), on Windows in a window of the browser (src/player/soundroom.c). Without a game: node tools/soundroom/server.mjs <project>, and open the address it says.
//
//   sounds-made/          in the project, belongs into git: every sound that was put into the game here (the file itself); made.json says how each was made,
//                         notes.json what somebody noted about a sound. A tool that writes the project's sounds has to leave those in made.json alone.
//                         variants.json: the sounds that have more or fewer variants than the game's list. The same file lies beside the sounds, where the engine reads it
//                         (src/audio/audio.c), and so do the added ones (ember_v5.flac): the game's code never has to know how many there are.
//   .sgpu/soundroom/      takes that were only tried, the long recordings they were cut out of, and each replaced sound as it was before
//   soundroom.json        in the project, optional: { "hall": 0..1,
//                         "sounds": "a .json file of the project, { family: { says, group } }: what each sound is, in plain words, and with which others it stands",
//                         "style": "a .css file of the project, over the page's own: the look of the game's windows" }
//
// SOUNDROOM_OUT=FOLDER: the game is a finished one (from a shop, say), and nothing of its files is touched: sounds-made/ and all the rest lie in that folder, a sound that was replaced or added in its in-game/,
// and swaps.txt there says what the player has to put in the place of what at every start (src/player/soundroom.c): the sound's name, how many bytes its own file has (another number: the game has a newer one, and
// that counts), the new file. A tab between them.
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
import { cut, piece, inOneGo, lengthOf } from "./cut.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] || ".");
/** a player without a page of its own (Windows): it and the page talk through this program, a line of standard input or output at a time (src/player/soundroom.c says which) */
const PIPED = !!process.env.SOUNDROOM_PLAYER;
const TOKEN = process.env.SOUNDROOM_TOKEN || crypto.randomBytes(16).toString("hex");
const APART = process.env.SOUNDROOM_OUT ? path.resolve(process.env.SOUNDROOM_OUT) : null;
const MADE = path.join(APART || ROOT, "sounds-made"), ROOM = APART ? path.join(APART, "workshop") : path.join(ROOT, ".sgpu", "soundroom"), TAKES = path.join(ROOM, "takes"), BEFORE = path.join(ROOM, "before");
const SR = 48000, MOST = 12, LONG = path.join(ROOM, "recordings");      // MOST: variants of one sound (src/audio/audio.c SG_AUDIO_MAX_FILES)
for (const d of [TAKES, BEFORE, LONG]) fs.mkdirSync(d, { recursive: true });

const read = (f, other) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return other; } };
const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + ".part", JSON.stringify(v, null, 1) + "\n"); fs.renameSync(f + ".part", f); };
const fail = (code, text) => Object.assign(new Error(text), { code });
const newId = () => Date.now().toString(36) + crypto.randomBytes(2).toString("hex");
const project = read(path.join(ROOT, "project.json"), {});
const NAME = project.info?.name || path.basename(ROOT), SLUG = NAME.split(",")[0].toLowerCase().replace(/[^a-z0-9]+/g, "-");
const settings = { hall: 0.25, ...read(path.join(ROOT, "soundroom.json"), {}) };
const made = read(path.join(MADE, "made.json"), {}), notes = read(path.join(MADE, "notes.json"), {}), takes = read(path.join(ROOM, "takes.json"), []), recordings = read(path.join(ROOM, "recordings.json"), []);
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
// what was added here stands behind the game's list, so that a sound's number stays its place in it
const BESIDE = path.posix.dirname(files.find(f => f.includes("/")) || "sounds/x"), sets = read(path.join(MADE, "variants.json"), null) || read(path.join(ROOT, BESIDE, "variants.json"), {}), history = read(path.join(ROOM, "variants-before.json"), {});
const slots = f => sounds.filter(s => s.family === f && !s.extra), variantsOf = f => sets[f] ? sets[f].files.map(stem) : slots(f).map(s => s.name);
function extra(f, name) { let s = sounds.find(k => k.name === name); if (!s) { const o = slots(f)[0]; sounds.push(s = { i: -1, extra: true, file: `${BESIDE}/${name}.flac`, name, family: f, music: false, says: o?.says, group: o?.group }); } return s; }
for (const f of Object.keys(sets)) if (!slots(f).length || !Array.isArray(sets[f].files)) delete sets[f]; else for (const n of variantsOf(f)) extra(f, n);
function find(n) { const s = sounds.find(k => k.name === n) || sounds.find(k => k.family === n && variantsOf(n).includes(k.name)); if (!s) throw fail(404, "no sound called " + n); return s; }
const shipped = s => path.join(ROOT, s.file), apart = s => path.join(APART, "in-game", path.basename(s.file));
const inGame = s => APART && fs.existsSync(apart(s)) ? apart(s) : shipped(s);
/** where a new content goes: over the project's own file, or, with a finished game, beside it */
const goesTo = s => { if (!APART) return shipped(s); fs.mkdirSync(path.join(APART, "in-game"), { recursive: true }); return apart(s); };
const kept = s => path.join(BEFORE, path.basename(s.file));      // as it was before it was replaced here
const original = s => fs.existsSync(kept(s)) ? kept(s) : inGame(s);

// ------------------------------------------------------------------ sound as numbers: left, right, left...
const RAW = ["-f", "f32le", "-ac", "2", "-ar", String(SR)], bytes = x => Buffer.from(x.buffer, x.byteOffset, x.byteLength);
function ff(args, input) {
    const own = process.env.SOUNDROOM_FFMPEG, script = own?.endsWith(".mjs"), r = spawnSync(script ? process.execPath : own || "ffmpeg", [...(script ? [own] : []), "-v", "error", "-y", ...args], { input, maxBuffer: 1 << 29 });      // (another ffmpeg than the one in the PATH; the tests have a stand-in)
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
/** what can be said about a sound without ears */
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
    const r = await fetch((/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.SOUNDROOM_ELEVEN || "") ? process.env.SOUNDROOM_ELEVEN : "https://api.elevenlabs.io") + url, { method: body ? "POST" : "GET", headers: { "xi-api-key": key, "Content-Type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(120000) });
    if (r.ok) return r;
    let why = await r.text(); try { const d = JSON.parse(why).detail; why = d?.message || d?.[0]?.msg || JSON.stringify(d); } catch { /* as it came */ }
    throw fail(502, `ElevenLabs (${r.status}): ${String(why).slice(0, 300)}`);
}
let credits = null;
/** credits a second of sound really cost this account: known after the first purchase. Until then what others were charged: 11, and what ElevenLabs' page says: 40 */
let rate = read(path.join(ROOM, "rate.json"), null)?.per_second || null, buying = 0;
async function askCredits() { try { const d = await (await eleven("/v1/user/subscription")).json(); credits = { left: d.character_limit - d.character_count, plan: d.tier }; say("credits", { ...credits, per_second: rate }); } catch { /* it is only shown */ } }

const shown = t => ({ ...t, path: undefined });
function keep(x, take) {
    take.id = newId(); take.path = path.join(TAKES, take.id + ".flac"); store(x, take.path); take.seconds = +(x.length / 2 / SR).toFixed(2); take.time = Date.now(); takes.push(take);
    if (takes.length > 400) for (const old of takes.splice(0, takes.length - 400)) fs.rmSync(old.path, { force: true });
    write(path.join(ROOM, "takes.json"), takes); say("take", shown(take)); return take;
}
const within = (v, lo, hi, other) => v !== "" && v != null && Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : other;

async function make({ sound, prompt, seconds, influence, count, loop = false, hall, by = "you" }) {
    const s = find(sound); prompt = String(prompt || "").trim();
    if (!prompt) throw fail(400, "say what it should sound like");
    if (prompt.length > 450) throw fail(400, "that description is too long (450 letters at most)");
    if (s.music) throw fail(400, "music isn't made here: listen to it, or note what is wrong with it");
    count = Math.round(within(count, 1, 6, 3)); seconds = within(seconds, .5, 22, 1); influence = within(influence, 0, 1, .5); hall = loop ? 0 : within(hall, 0, 1, settings.hall);
    const goal = loudness(load(original(s)), loop), busy = newId(); say("busy", { id: busy, family: s.family, count, by });
    try {
        const done = await Promise.allSettled(Array.from({ length: count }, async () => {
            const x = await buy({ text: prompt, duration_seconds: seconds, prompt_influence: influence }, s.name);
            let y = loop ? goingRound(x) : trimmed(x); if (hall > 0) y = trimmed(inHall(gained(y, .5 / peakOf(y)), hall));
            return keep(gained(y, 10 ** ((goal - loudness(y, loop)) / 20)), { sound: s.name, family: s.family, prompt, influence, asked: seconds, loop, hall, by });
        }));
        askCredits(); const good = done.filter(d => d.status === "fulfilled").map(d => shown(d.value));
        if (!good.length) throw done[0].reason;
        return good;
    } finally { say("done", { id: busy }); }
}
/** one line for every purchase, the failed ones too: when, for which sound, how long, how many credits, what was asked for. So nobody has to guess later where they went */
function bought(body, sound, cost) {
    const two = v => String(v).padStart(2, "0"), d = new Date(), s = body.duration_seconds;
    const line = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}  ${sound}  ${s} s  ${cost}  "${body.text.replace(/\s+/g, " ")}"\n`;
    try { fs.appendFileSync(path.join(ROOM, "bought.txt"), line); } catch { /* what was paid for counts more than its line */ }
}
async function buy(body, sound) {
    const before = credits?.left, alone = !buying++; let told = false;
    try {
        const answer = await eleven("/v1/sound-generation?output_format=pcm_48000", { model_id: "eleven_text_to_sound_v3", ...body }), said = Number(answer.headers.get("character-cost"));
        bought(body, sound, said > 0 ? `${said} credits` : rate ? `about ${Math.ceil(body.duration_seconds * rate)} credits` : `${Math.ceil(body.duration_seconds * 11)} to ${Math.ceil(body.duration_seconds * 40)} credits`); told = true;
        const raw = Buffer.from(await answer.arrayBuffer());
        const x = new Float32Array((raw.length >> 2) * 2); for (let i = 0; i < x.length; i++) x[i] = raw.readInt16LE(i * 2) / 32768;
        if (peakOf(x) < .001) throw fail(502, "ElevenLabs sent silence");
        if (alone && buying === 1 && before != null) { await askCredits(); const per = (before - credits.left) / body.duration_seconds; if (buying === 1 && per >= 2 && per <= 100) { rate = +per.toFixed(1); write(path.join(ROOM, "rate.json"), { per_second: rate }); say("credits", { ...credits, per_second: rate }); } }
        return x;
    } catch (e) { if (!told) bought(body, sound, `FAILED (${e.message})`); throw e; } finally { buying--; }
}
/** one take out of a long recording: its place in there, the hall, as loud as the sound it is for */
function taken(rec, x, from, to, id) {
    const s = find(rec.sound); let y = piece(x, from, to, rec.round); if (y.length < SR * .02 * 2 || peakOf(y) < .0005) throw fail(400, "nothing is there");
    if (rec.hall > 0) y = trimmed(inHall(gained(y, .5 / peakOf(y)), rec.hall));
    y = gained(y, 10 ** ((loudness(load(original(slots(s.family)[0] || s))) - loudness(y)) / 20));
    const old = id && takes.find(t => t.id === id); if (!old) return keep(y, { sound: rec.sound, family: rec.family, prompt: rec.prompt, influence: rec.influence, asked: +(to - from).toFixed(2), hall: rec.hall, by: rec.by, recording: rec.id });
    store(y, old.path); old.seconds = +(y.length / 2 / SR).toFixed(2); old.version = (old.version || 0) + 1; write(path.join(ROOM, "takes.json"), takes); say("take", shown(old)); return old;
}
const saveLong = () => write(path.join(ROOM, "recordings.json"), recordings), longFile = id => path.join(LONG, path.basename(String(id)) + ".flac");
/** several variants out of ONE long recording: one description, one purchase, cut at the silences. round: the recording is asked for as a loop, and one may lie over its end */
async function makeRow({ sound, prompt, seconds, influence, count, round = false, hall, by = "you" }) {
    const s = find(sound); prompt = String(prompt || "").trim();
    if (!prompt) throw fail(400, "say what it should sound like");
    if (prompt.length > 300) throw fail(400, "that description is too long (300 letters at most)");
    if (s.music) throw fail(400, "music isn't made here: listen to it, or note what is wrong with it");
    count = Math.round(within(count, 2, 8, 5)); seconds = within(seconds, .2, 5, .8); influence = within(influence, 0, 1, .5); hall = within(hall, 0, 1, settings.hall); round = !!round;
    const long = lengthOf(seconds, count), busy = newId(); say("busy", { id: busy, family: s.family, count, by });
    try {
        const x = await buy({ text: inOneGo(prompt, count), duration_seconds: long, prompt_influence: influence, ...(round ? { loop: true } : {}) }, s.name);
        return addLong(x, { sound: s.name, family: s.family, prompt, influence, count, round, hall, by });
    } finally { say("done", { id: busy }); }
}
function addLong(x, about) {
    const rec = { id: newId(), ...about, seconds: +(x.length / 2 / SR).toFixed(2), time: Date.now() }; store(x, longFile(rec.id));
    rec.cuts = cut(x, { round: rec.round }).map(c => ({ ...c, take: c.good ? taken(rec, x, c.from, c.to).id : null }));
    recordings.push(rec); for (const old of recordings.splice(0, Math.max(0, recordings.length - 60))) fs.rmSync(longFile(old.id), { force: true });
    saveLong(); say("recording", rec); return rec;
}
/** a hand moves the edges of a cut, takes one that was left out, or leaves one out. Costs nothing */
function recut({ recording, at, from, to, out }) {
    const rec = recordings.find(k => k.id === recording); if (!rec || !fs.existsSync(longFile(rec.id))) throw fail(404, "that recording isn't there any more");
    at = Math.round(Number(at)); const c = rec.cuts[at] ?? (at === rec.cuts.length && from != null ? (rec.cuts[at] = { from: 0, to: 0, good: true, why: "", take: null }) : null); if (!c) throw fail(404, "no such piece");
    if (out) { const t = takes.findIndex(k => k.id === c.take); if (t >= 0) { fs.rmSync(takes[t].path, { force: true }); const [gone] = takes.splice(t, 1); write(path.join(ROOM, "takes.json"), takes); say("untake", { id: gone.id, family: gone.family }); } c.take = null; c.good = false; c.why = "left out"; }
    else { const most = rec.round ? rec.seconds * 2 : rec.seconds, a = within(from, 0, most, c.from), b = within(to, 0, most, c.to); if (b - a < .02) { if (!rec.cuts[at].to) rec.cuts.pop(); throw fail(400, "that is too short"); } c.from = +a.toFixed(4); c.to = +b.toFixed(4); c.take = taken(rec, load(longFile(rec.id)), a, b, c.take).id; c.good = true; c.why = ""; }
    saveLong(); say("recording", rec); return rec;
}

// ------------------------------------------------------------------ how many variants a sound has, and which
const live = {};      // name: where the running game has its newest content from
function setTo(f, names, remember = true) {
    const own = slots(f).map(s => s.name); if (!own.length || find(f).music) throw fail(400, "music has no variants");
    if (!names.length) throw fail(400, "the last one stays: a sound needs at least one"); if (names.length > MOST) throw fail(400, `${MOST} variants are the most`); if (new Set(names).size !== names.length) throw fail(400, "one is in there twice");
    if (remember) { (history[f] ??= []).push(variantsOf(f)); history[f] = history[f].slice(-40); write(path.join(ROOM, "variants-before.json"), history); }
    if (names.join() === own.join()) delete sets[f]; else sets[f] = { for: own, files: names.map(n => find(n).file) };
    for (const to of [path.join(MADE, "variants.json"), ...(APART ? [] : [path.join(ROOT, BESIDE, "variants.json")])]) if (Object.keys(sets).length) write(to, sets); else fs.rmSync(to, { force: true });
    tellGame(f); say("sets", { sets, sounds, back: Object.fromEntries(Object.entries(history).map(([k, v]) => [k, v.length])) }); return { variants: variantsOf(f) };
}
/** every sound of the list that is called so plays any of its variants from now on */
function tellGame(f) {
    const where = n => live[n] || inGame(find(n)), dir = path.join(ROOM, "live"); fs.mkdirSync(dir, { recursive: true });
    for (const k of fs.readdirSync(dir).filter(k => k.startsWith(f + "@") && k.endsWith(".sound")).sort().slice(0, -3)) fs.rmSync(path.join(dir, k), { force: true });      // (the player may not have read the newest yet)
    let to = null; if (sets[f]) { to = path.join(dir, `${f}@${newId()}.sound`); write(to, { SelectionMode: "Random", Sounds: variantsOf(f).map(n => where(n).replace(/\\/g, "/")) }); }
    for (const s of slots(f)) { const from = to || where(s.name); if (PIPED) toPlayer(`swap ${s.i} ${from}`); say("swap", { i: s.i, name: s.name, path: from }); }
    if (APART) saveSwaps();
}
/** with a finished game: what the player puts in at every start */
function saveSwaps() {
    const rows = [], dir = path.join(APART, "in-game");
    for (const f of new Set(sounds.filter(s => !s.music).map(s => s.family))) {
        let all = null; if (sets[f]) { all = path.join(dir, f + ".sound"); write(all, { SelectionMode: "Random", Sounds: variantsOf(f).map(n => inGame(find(n)).replace(/\\/g, "/")) }); }
        for (const s of slots(f)) if (all || fs.existsSync(apart(s))) { let size = 0; try { size = fs.statSync(shipped(s)).size; } catch { /* the game hasn't got it any more */ } rows.push([s.name, size, all || apart(s)].join("\t")); }
    }
    const to = path.join(APART, "swaps.txt"); fs.writeFileSync(to + ".part", rows.map(r => r + "\n").join("")); fs.renameSync(to + ".part", to);
}
/** a take becomes one more variant */
function addOne(f, take) {
    const t = takes.find(k => k.id === take); if (!t) throw fail(404, "no such take");
    let k = slots(f).length + 1; const there = n => sounds.some(s => s.name === n) || fs.existsSync(path.join(MADE, n + ".flac")) || fs.existsSync(path.join(ROOT, BESIDE, n + ".flac")); while (there(`${f}_v${k}`)) k++;
    const s = extra(f, `${f}_v${k}`); fs.mkdirSync(MADE, { recursive: true }); fs.copyFileSync(t.path, path.join(MADE, s.name + ".flac")); fs.copyFileSync(t.path, goesTo(s));
    made[s.name] = { prompt: t.prompt, influence: t.influence, seconds: t.asked, rework: t.rework, hall: t.hall, by: t.by, added: true, time: new Date().toISOString().slice(0, 16) }; return s.name;
}
function variants({ family, add, remove, order, instead, back }) {
    const f = find(family).family, now = variantsOf(f);
    if (back) { const was = history[f]?.pop(); if (!was) throw fail(400, "nothing to undo"); for (const n of was) if (!sounds.some(k => k.name === n)) extra(f, n); write(path.join(ROOM, "variants-before.json"), history); return setTo(f, was, false); }
    if (find(family).music) throw fail(400, "music has no variants");
    if (order) { if (!Array.isArray(order) || order.length !== now.length || order.some(n => !now.includes(n))) throw fail(400, "those aren't its variants"); return setTo(f, order); }
    if (remove) { if (!now.includes(remove)) throw fail(404, "no such variant"); return setTo(f, now.filter(n => n !== remove)); }      // (its file stays, so it can come back)
    const come = [].concat(add || instead || []); if (!come.length) throw fail(400, "which one?"); if (come.length + (instead ? 0 : now.length) > MOST) throw fail(400, `${MOST} variants are the most: take some away first`);
    if (come.some(id => !takes.some(t => t.id === id))) throw fail(404, "no such take");
    const names = come.map(id => addOne(f, id)); write(path.join(MADE, "made.json"), made); say("made", made); return { ...setTo(f, instead ? names : [...now, ...names]), added: names };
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
    if (/\.flac$/i.test(s.file)) fs.copyFileSync(t.path, goesTo(s)); else ff(["-i", t.path, goesTo(s)]);
    made[s.name] = { prompt: t.prompt, influence: t.influence, seconds: t.asked, rework: t.rework, hall: t.hall, by: t.by, time: new Date().toISOString().slice(0, 16) }; write(path.join(MADE, "made.json"), made);
    swap(s); say("made", made); return { now_in_the_game: s.name };
}
function undo({ sound }) {
    const s = find(sound); if (!fs.existsSync(kept(s))) throw fail(404, s.name + " was never replaced here");
    if (APART) fs.rmSync(apart(s), { force: true }); else fs.copyFileSync(kept(s), shipped(s)); fs.rmSync(path.join(MADE, s.name + ".flac"), { force: true }); delete made[s.name]; write(path.join(MADE, "made.json"), made);
    swap(s); say("made", made); return { as_before: s.name };
}
function swap(s) {      // the running game takes a sound from a new path, for the old one stays decoded
    const dir = path.join(ROOM, "live"); fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (f.startsWith(s.name + "@") && !f.endsWith(".sound")) fs.rmSync(path.join(dir, f), { force: true });
    const to = path.join(dir, `${s.name}@${newId()}${path.extname(s.file)}`); fs.copyFileSync(inGame(s), to); live[s.name] = to; say("swap", { i: -1, name: s.name, path: to }); tellGame(s.family);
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
    return { name: s.name, says: s.says, group: s.group, file: s.file, variants: variantsOf(s.family), measured: measured(inGame(s)), before_it_was_replaced: fs.existsSync(kept(s)) ? measured(kept(s)) : undefined, made: made[s.name], note: notes[s.family], takes: takes.filter(t => t.family === s.family).slice(-12).map(shown) };
}
function list(part) {
    const by = {}, q = String(part || "").toLowerCase(); for (const s of sounds) if (!q || `${s.name} ${s.says || ""}`.toLowerCase().includes(q)) (by[s.family] ??= []).push(s.name);
    return Object.entries(by).map(([f, v]) => ({ family: f, says: find(f).says, variants: v.length, note: notes[f], replaced: v.filter(n => made[n]).length || undefined }));
}

// ------------------------------------------------------------------ the page
const listeners = new Set();
function say(what, data) { for (const r of listeners) r.write(`event: ${what}\ndata: ${JSON.stringify(data)}\n\n`); }
const toPlayer = line => { if (PIPED) console.log("PLAYER " + line); };
function fromPlayer(line) { const m = JSON.parse(line); if (m.hidden) return say("hidden", {}); if (Array.isArray(m.list)) { heard = { now: Number(m.now) || 0, list: m.list }; isLive = !!m.live; say("heard", { ...heard, live: isLive }); } }
let gone = null, isLive = false;
const does = {
    "POST /api/player": m => { if (m.ready) toPlayer("ready"); else if (m.close) toPlayer("close"); else if ("live" in m) toPlayer("live " + (m.live ? 1 : 0)); },
    "GET /api/state": () => ({ name: NAME, sounds, made, notes, takes: takes.map(shown), credits, key: !!key, hall: settings.hall, perSecond: rate, piped: PIPED, sets, recordings, back: Object.fromEntries(Object.entries(history).map(([k, v]) => [k, v.length])) }),
    "POST /api/make": make, "POST /api/row": makeRow, "POST /api/cut": recut, "POST /api/variants": variants, "POST /api/rework": rework, "POST /api/use": use, "POST /api/undo": undo, "POST /api/note": note, "POST /api/play": play,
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
            const p = url.searchParams, file = p.get("recording") ? longFile(p.get("recording")) : p.get("take") ? takes.find(k => k.id === p.get("take"))?.path : p.get("before") ? original(find(p.get("sound"))) : inGame(find(p.get("sound")));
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
const end = () => process.exit(0);
process.on("SIGTERM", end); process.on("SIGINT", end);
if (PIPED) { let rest = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", d => { rest += d; let at; while ((at = rest.indexOf("\n")) >= 0) { const l = rest.slice(0, at); rest = rest.slice(at + 1); try { fromPlayer(l); } catch (e) { console.error("from the player: " + e.message); } } }); }
if (process.env.SOUNDROOM_CHILD) { process.stdin.on("end", end); process.stdin.on("error", end); process.stdin.resume(); }      // (the player is gone: so is this)
