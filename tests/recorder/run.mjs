#!/usr/bin/env node
// Video recorder (sgpu.h sg_view_record_*, the player's P key) end to end: the player records a headless run of a
// small project with a 440 Hz tone (tone/, a copy of tests/onaudio/tone) with Vulkan validation on, and ffprobe /
// ffmpeg (.toolchain/ffmpeg, used for checking only) inspect the .mp4. Output in tests/recorder/out/.
//
//   node tests/recorder/run.mjs          all tests
//   node tests/recorder/run.mjs odd      only the named tests
//
// tone3s   --record-start 30 --record-stop 210 at 640x360: h264 High + aac LC 48 kHz stereo, 3.0 s (+-0.2), 640x360,
//          180 frames, none dropped, the tone is audible, a sane size per second, and the last recorded frame
//          matches a screenshot of the same (still) scene
// odd      a 333x201 view: recorded as 332x200 (H.264 wants even sizes)
// pause    P at 10 starts, P at 70 pauses, P at 130 resumes, O (79) at 190 saves: 2.0 s (the pause cut out), 120 frames
//          of 1/60 s each (no frozen frame), audio as long as the video, continuous and click-free through the cut, which
//          sits at 1.000 s in the audio as in the video; then P at 220 / O at 280 save a second 1.0 s file
// cfr      the windowed path (wall clock) with the game paced at 40 fps: a constant 60 fps file (late slots repeat the
//          last frame, no pts gap over 17.5 ms), nothing dropped by the recorder, the audio ends with the video
// hotkey   the recorder's key (P = 80) scripted through --input at frames 10 and 70: a ~1 s file; no --audio-capture,
//          so the audio track is silence that lasts as long as the video
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", "sgpu-player.exe");
const TOOLCHAIN = path.join(NATIVE, ".toolchain");
const FFPROBE = path.join(TOOLCHAIN, "ffmpeg", "bin", "ffprobe.exe");
const FFMPEG = path.join(TOOLCHAIN, "ffmpeg", "bin", "ffmpeg.exe");
const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(TOOLCHAIN, "vvl") };
delete env.SGPU_AUDIO_CAPTURE;
const only = process.argv.slice(2).filter(a => !a.startsWith("--"));

fs.mkdirSync(OUT, { recursive: true });

const results = [];
function check(test, name, cond, detail) {
  results.push({ test, name, ok: !!cond });
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`);
}

// runs the tone project headless with `args`, recording into out/<name>/; returns { result, record, file, dir }
function record(name, width, height, frames, args) {
  const dir = path.join(OUT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const proj = path.join(dir, "project");
  fs.cpSync(path.join(HERE, "tone"), proj, { recursive: true, filter: s => !s.includes(`${path.sep}.sgpu`) });
  const shot = path.join(dir, "last.png");
  const r = spawnSync(PLAYER, [proj, "--headless", "--frames", String(frames), "--width", String(width), "--height", String(height),
    "--validation", "--tools", TOOLCHAIN, "--record-dir", dir, "--screenshot", shot, ...args],
    { env, encoding: "utf8", timeout: 600000, windowsHide: true });
  const output = (r.stdout || "") + (r.stderr || "");
  const m = /SGPU_RESULT (\{.*\})/.exec(output);
  const rec = /SGPU_RECORD (\{.*\})/.exec(output);
  const result = m ? JSON.parse(m[1]) : null;
  const recordInfo = rec ? JSON.parse(rec[1]) : null;
  check(name, "player ran without validation errors", r.status === 0 && result && result.validation_errors === 0,
    result ? `exit ${r.status}, ${result.validation_errors} validation errors` : output.slice(-600));
  check(name, "recording reported", recordInfo && !recordInfo.error, recordInfo ? (recordInfo.error || recordInfo.encoder) : output.slice(-600));
  const file = recordInfo && recordInfo.path;
  check(name, "file written next to --record-dir with a timestamped name",
    file && fs.existsSync(file) && path.dirname(file) === dir && /^project_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.mp4$/.test(path.basename(file)),
    file && path.basename(file));
  return { result, rec: recordInfo, file: file && fs.existsSync(file) ? file : null, dir, shot };
}

function probe(file) {
  const r = spawnSync(FFPROBE, ["-v", "error", "-show_entries",
    "format=duration,size:stream=codec_type,codec_name,profile,width,height,sample_rate,channels,duration,color_space,color_range",
    "-of", "json", file], { encoding: "utf8" });
  return JSON.parse(r.stdout || "{}");
}

function meanVolume(file) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-i", file, "-af", "volumedetect", "-vn", "-f", "null", "-"], { encoding: "utf8" });
  const m = /mean_volume: (-?[\d.]+|-inf) dB/.exec(r.stderr || "");
  return m ? (m[1] === "-inf" ? -Infinity : parseFloat(m[1])) : NaN;
}

// raw RGB24 of an image or of a video's last frame
function rgb(file, last) {
  const args = ["-v", "error", ...(last ? ["-sseof", "-0.1"] : []), "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"];
  return spawnSync(FFMPEG, args, { maxBuffer: 1 << 28 }).stdout;
}

function common(name, run, w, h, seconds, opts = {}) {
  if (!run.file) return;
  const p = probe(run.file);
  const v = (p.streams || []).find(s => s.codec_type === "video");
  const a = (p.streams || []).find(s => s.codec_type === "audio");
  check(name, "video stream is H.264 High", v && v.codec_name === "h264" && v.profile === "High", v && `${v.codec_name} ${v.profile}`);
  check(name, "video is BT.709 limited range", v && v.color_space === "bt709" && v.color_range === "tv", v && `${v.color_space} ${v.color_range}`);
  check(name, `resolution ${w}x${h}`, v && v.width === w && v.height === h, v && `${v.width}x${v.height}`);
  check(name, "audio stream is AAC 48 kHz stereo", a && a.codec_name === "aac" && +a.sample_rate === 48000 && a.channels === 2,
    a && `${a.codec_name} ${a.sample_rate} ${a.channels}`);
  const dur = p.format ? parseFloat(p.format.duration) : NaN;
  check(name, `duration ${seconds} s +-0.2`, Math.abs(dur - seconds) <= 0.2, `${dur} s`);
  check(name, "audio lasts as long as the video", a && v && Math.abs(parseFloat(a.duration) - parseFloat(v.duration)) <= 0.1,
    a && v && `audio ${a.duration} s, video ${v.duration} s`);
  const bytes = fs.statSync(run.file).size;
  const bps = bytes / dur;
  // ~1 Mbps video cap + 192 kbps audio at this size: under 250 KB/s; a real encode of a still scene is over 15 KB/s
  check(name, "size per second is sane", bps > 15000 && bps < 250000, `${bytes} bytes, ${(bps / 1024).toFixed(1)} KB/s`);
  const vol = meanVolume(run.file);
  if (opts.silent) check(name, "audio is silence", vol < -80, `mean ${vol} dB`);
  else check(name, "audio is not silent", vol > -30, `mean ${vol} dB`);
}

const tests = {
  tone3s() {
    const run = record("tone3s", 640, 360, 240, ["--record-start", "30", "--record-stop", "210"]);
    check("tone3s", "180 frames, none dropped", run.rec && run.rec.frames === 180 && run.rec.dropped === 0,
      run.rec && `${run.rec.frames} frames, ${run.rec.dropped} dropped`);
    common("tone3s", run, 640, 360, 3.0);
    if (run.file && fs.existsSync(run.shot)) {
      // the scene is still: the last recorded frame (NV12 → RGB again) matches the screenshot of the last frame
      const a = rgb(run.file, true), b = rgb(run.shot, false);
      let sum = 0;
      for (let i = 0; i < Math.min(a.length, b.length); i++) sum += Math.abs(a[i] - b[i]);
      const mad = sum / Math.max(1, Math.min(a.length, b.length));
      check("tone3s", "last frame matches the screenshot (colour conversion)", a.length === b.length && mad < 4, `mean abs diff ${mad.toFixed(2)}`);
    }
  },
  odd() {
    const run = record("odd", 333, 201, 90, ["--record-start", "0", "--record-stop", "60"]);
    common("odd", run, 332, 200, 1.0);
  },
  pause() {
    // P at 10 starts, P at 70 pauses, P at 130 resumes, O at 190 saves; P at 220 starts a second file, O at 280 saves
    const name = "pause", dir = path.join(OUT, name);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const proj = path.join(dir, "project");
    fs.cpSync(path.join(HERE, "tone"), proj, { recursive: true, filter: s => !s.includes(`${path.sep}.sgpu`) });
    const keys = [[10, 80], [70, 80], [130, 80], [190, 79], [220, 80], [280, 79]].map(([f, k]) => `${f}:${k}:down;${f + 1}:${k}:up`).join(";");
    const r = spawnSync(PLAYER, [proj, "--headless", "--frames", "300", "--width", "320", "--height", "180", "--validation",
      "--tools", TOOLCHAIN, "--record-dir", dir, "--audio-capture", path.join(dir, "mix.wav"), "--input", keys],
      { env, encoding: "utf8", timeout: 600000, windowsHide: true });
    const output = (r.stdout || "") + (r.stderr || "");
    const m = /SGPU_RESULT (\{.*\})/.exec(output);
    const result = m ? JSON.parse(m[1]) : null;
    check(name, "player ran without validation errors", r.status === 0 && result && result.validation_errors === 0,
      result ? `exit ${r.status}, ${result.validation_errors} validation errors` : output.slice(-600));
    const recs = [...output.matchAll(/SGPU_RECORD (\{.*\})/g)].map(x => JSON.parse(x[1]));
    check(name, "O saved two files", recs.length === 2 && recs.every(x => !x.error && fs.existsSync(x.path)) && recs[0].path !== recs[1].path,
      recs.map(x => path.basename(x.path)).join(", "));
    if (recs.length !== 2) return;
    check(name, "first file: 2 x 60 frames (the pause is cut out)", recs[0].frames === 120 && recs[0].dropped === 0, `${recs[0].frames} frames`);
    check(name, "second file: 60 frames", recs[1].frames === 60, `${recs[1].frames} frames`);
    const p = probe(recs[0].path);
    const v = (p.streams || []).find(s => s.codec_type === "video"), a = (p.streams || []).find(s => s.codec_type === "audio");
    check(name, "duration 2.0 s", v && Math.abs(parseFloat(p.format.duration) - 2.0) <= 0.05, p.format && `${p.format.duration} s`);
    check(name, "audio and video end together (re-anchored at the resume)", a && v && Math.abs(parseFloat(a.duration) - parseFloat(v.duration)) <= 0.03,
      a && v && `audio ${a.duration} s, video ${v.duration} s`);
    // no frozen frame at the cut: every frame lasts 1/60 s
    const pts = spawnSync(FFPROBE, ["-v", "error", "-select_streams", "v", "-show_entries", "packet=pts_time", "-of", "csv=p=0", recs[0].path],
      { encoding: "utf8" }).stdout.trim().split(/\r?\n/).map(Number).sort((x, y) => x - y);
    let worst = 0;
    for (let i = 1; i < pts.length; i++) worst = Math.max(worst, pts[i] - pts[i - 1]);
    check(name, "no frozen frame at the cut (every frame 1/60 s)", pts.length === 120 && worst < 1.5 / 60, `${pts.length} frames, longest ${(worst * 1000).toFixed(1)} ms`);
    // the audio is continuous and click-free through the cut
    const raw = spawnSync(FFMPEG, ["-v", "error", "-i", recs[0].path, "-map", "0:a", "-ac", "1", "-f", "f32le", "-"], { maxBuffer: 1 << 28 }).stdout;
    const x = new Float32Array(raw.buffer, raw.byteOffset, raw.length >> 2);
    let run = 0, gap = 0, gapAt = -1, d2 = 0;
    for (let i = 960; i < x.length - 960; i++) {
      if (Math.abs(x[i]) < 0.02) { if (++run > gap) { gap = run; gapAt = i - run / 2; } } else run = 0;
      d2 = Math.max(d2, Math.abs(x[i + 1] - 2 * x[i] + x[i - 1]));
    }
    check(name, "audio continuous through the cut (no gap over 5 ms)", x.length > 90000 && gap < 240, `${x.length} samples, longest quiet run ${gap} samples`);
    check(name, "no click at the cut", d2 < 0.05, `max second difference ${d2.toFixed(4)}`);
    // the faded cut (the quietest stretch) sits where the video cut is: 1.000 s
    check(name, "audio cut at the video cut (A/V in sync)", Math.abs(gapAt / 48000 - 1.0) < 0.01, `audio cut at ${(gapAt / 48000).toFixed(4)} s`);
    const p2 = probe(recs[1].path);
    check(name, "second file: 1.0 s", p2.format && Math.abs(parseFloat(p2.format.duration) - 1.0) <= 0.05, p2.format && `${p2.format.duration} s`);
  },
  cfr() {
    // the windowed path (wall clock) with a game presenting at 40 fps: the file is still a constant 60 fps (late slots
    // repeat the last frame), nothing is dropped by the recorder, and the audio ends with the video
    const run = record("cfr", 640, 360, 240 + 160, ["--pace", "0.025", "--dt", "0.025", "--record-start", "240", "--record-realtime",
      "--audio-capture", path.join(OUT, "cfr_mix.wav")]);
    if (!run.file || !run.rec) return;
    check("cfr", "no frames dropped by the recorder", run.rec.dropped === 0, `${run.rec.dropped} dropped`);
    check("cfr", "late slots repeat a frame (40 fps game → 60 fps file)", run.rec.duplicated > 0.25 * run.rec.frames && run.rec.duplicated < 0.42 * run.rec.frames,
      `${run.rec.presented} presents, ${run.rec.frames} frames, ${run.rec.duplicated} repeated`);
    const pts = spawnSync(FFPROBE, ["-v", "error", "-select_streams", "v", "-show_entries", "packet=pts_time", "-of", "csv=p=0", run.file],
      { encoding: "utf8" }).stdout.trim().split(/\r?\n/).map(Number).sort((x, y) => x - y);
    let worst = 0;
    for (let i = 1; i < pts.length; i++) worst = Math.max(worst, pts[i] - pts[i - 1]);
    const p = probe(run.file);
    const v = p.streams.find(s => s.codec_type === "video"), a = p.streams.find(s => s.codec_type === "audio");
    check("cfr", "constant 60 fps: no pts gap over 17.5 ms", pts.length > 120 && worst < 0.0175 && Math.abs(pts.length / v.duration - 60) < 0.5,
      `${pts.length} frames over ${(+v.duration).toFixed(3)} s, longest ${(worst * 1000).toFixed(1)} ms`);
    check("cfr", "audio ends with the video", Math.abs(a.duration - v.duration) < 0.05, `audio ${a.duration} s, video ${v.duration} s`);
  },
  hotkey() {
    const run = record("hotkey", 320, 180, 100, ["--input", "10:80:down;11:80:up;70:80:down;71:80:up"]);
    check("hotkey", "60 frames", run.rec && run.rec.frames === 60, run.rec && `${run.rec.frames} frames`);
    common("hotkey", run, 320, 180, 1.0, { silent: true });
  },
};

if (!fs.existsSync(FFPROBE)) { console.error(`ffprobe not found at ${FFPROBE}`); process.exit(1); }
for (const [name, fn] of Object.entries(tests)) {
  if (only.length && !only.includes(name)) continue;
  console.log(name);
  fn();
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
