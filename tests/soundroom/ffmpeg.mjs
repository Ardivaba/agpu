// A stand-in for ffmpeg, for the tests of the sound room: it reads 16-bit .wav files and what it has written itself (bare samples), and knows no filters.
import fs from "node:fs";
const a = process.argv.slice(2), from = a[a.indexOf("-i") + 1], to = a.at(-1), all = from === "-" ? fs.readFileSync(0) : fs.readFileSync(from); let raw = all;
if (all.subarray(0, 4).toString() === "RIFF") { const at = all.indexOf("data") + 8, two = all.readUInt16LE(22) === 2, n = (all.length - at) >> (two ? 2 : 1), x = new Float32Array(n * 2); for (let i = 0; i < n; i++) for (const c of [0, 1]) x[i * 2 + c] = all.readInt16LE(at + (two ? (i * 2 + c) : i) * 2) / 32768; raw = Buffer.from(x.buffer); }
if (to === "-") fs.writeSync(1, raw); else fs.writeFileSync(to, raw);
