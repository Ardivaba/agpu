// SPDX-License-Identifier: GPL-3.0-only
// learned-net.mjs — Delirium Physics' learned controller weights (learned.rs Net::save / Net::load) as G# data textures.
// Derived from Delirium Physics (crates/delirium/src/learned.rs: Net::len, grown, save, load), GPL-3.0-only; see
// docs/ragdoll-port.md.
//
//   node examples/island-gs/tools/learned-net.mjs <in.net> <out.bin> [--grow N]   .net -> data texture
//   node examples/island-gs/tools/learned-net.mjs --to-net <in.bin> <out.net>     data texture -> .net
//   node examples/island-gs/tools/learned-net.mjs --stats <file.net|file.bin>     sizes and per-layer stats
//   node examples/island-gs/tools/learned-net.mjs --delirium <dir>                <dir>/getup.net and
//        <dir>/walk.net -> ragdoll/learned-getup.bin and ragdoll/learned-walk.bin (the RagdollBrain defaults)
//
// The .net file (Net::save): sizes [4 x u32 LE] (inputs, hidden, hidden, outputs), then Net::len(sizes) f32 LE weights.
// Net::load accepts it when: length >= kv54 (16) bytes, (length - 16) % kv1 (4) == 0, no size is 0, the layer sum
// over kv0 (3) layers of n * m + m (checked against overflow) equals (length - 16) / 4, and every weight is finite.
// Weight layout, layer l = 0..2 with n = sizes[l], m = sizes[l + 1]: n * m weights row-major (output j, input i at
// o + j * n + i), then m biases; o advances by n * m + m. forward: a_j = tanh(b_j + sum_i w[j * n + i] * a_i).
//
// The data texture (the project's DataTexture: int32 width, int32 height, then width * height RGBA32F texels, row
// major): rows of 2048 texels; texel t is at (t & 2047, t >> 11). Texel 0 = the 4 sizes as floats; weight k (the .net
// order above) is component k & 3 of texel 1 + (k >> 2); the tail of the last row is zero. Code/RagdollXLearned.gs reads
// it with LnTexel. Pure Node, no dependencies.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "..");
const LAYERS = 3, HEADER = 16, F32 = 4, ROW = 2048;

/** Net::len: the weight count of a network of these sizes. */
const netLen = s => { let n = 0; for (let l = 0; l < LAYERS; l++) n += s[l] * s[l + 1] + s[l + 1]; return n; };

/** Net::load: the sizes and weights, or an error saying which check failed. */
function loadNet(file) {
	const b = fs.readFileSync(file);
	if (b.length < HEADER || (b.length - HEADER) % F32 !== 0) throw new Error(`${file}: ${b.length} bytes is not a 16-byte header plus f32 weights`);
	const sizes = [0, 1, 2, 3].map(i => b.readUInt32LE(i * 4));
	let count = 0;
	for (let l = 0; l < LAYERS; l++) {
		count += sizes[l] * sizes[l + 1] + sizes[l + 1];
		if (!Number.isSafeInteger(count) || count > 0xFFFFFFFF) throw new Error(`${file}: sizes ${sizes} overflow`);
	}
	if (sizes.includes(0)) throw new Error(`${file}: a size is 0 (${sizes})`);
	if (count !== (b.length - HEADER) / F32) throw new Error(`${file}: sizes ${sizes} need ${count} weights, the file holds ${(b.length - HEADER) / F32}`);
	const w = new Float32Array(count);
	for (let i = 0; i < count; i++) w[i] = b.readFloatLE(HEADER + i * F32);
	for (let i = 0; i < count; i++) if (!Number.isFinite(w[i])) throw new Error(`${file}: weight ${i} is not finite`);
	return { sizes, w };
}

/** Net::save. */
function saveNet(file, net) {
	const b = Buffer.alloc(HEADER + net.w.length * F32);
	net.sizes.forEach((s, i) => b.writeUInt32LE(s, i * 4));
	net.w.forEach((x, i) => b.writeFloatLE(x, HEADER + i * F32));
	fs.writeFileSync(file, b);
}

/** Net::grown(out): more outputs, the new rows of the last layer and their biases zero. */
function grown(net, out) {
	const m = net.sizes[LAYERS];
	if (out <= m) return net;
	const n = net.sizes[2], w = Array.from(net.w);
	const b = w.splice(w.length - m, m);
	for (let i = 0; i < (out - m) * n; i++) w.push(0);
	w.push(...b);
	for (let i = 0; i < out - m; i++) w.push(0);
	const sizes = net.sizes.slice(); sizes[LAYERS] = out;
	return { sizes, w: Float32Array.from(w) };
}

function writeBin(file, net) {
	const texels = 1 + Math.ceil(net.w.length / 4);
	const width = Math.min(texels, ROW), height = Math.ceil(texels / ROW);
	const f = new Float32Array(width * height * 4);
	net.sizes.forEach((s, i) => { f[i] = s; });
	f.set(net.w, 4);
	const head = Buffer.alloc(8); head.writeInt32LE(width, 0); head.writeInt32LE(height, 4);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, Buffer.concat([head, Buffer.from(f.buffer)]));
	console.log(`wrote ${file}: sizes [${net.sizes.join(", ")}], ${net.w.length} weights, ${width} x ${height} texels`);
}

function readBin(file) {
	const b = fs.readFileSync(file);
	const width = b.readInt32LE(0), height = b.readInt32LE(4);
	const f = new Float32Array(b.buffer.slice(b.byteOffset + 8, b.byteOffset + 8 + width * height * 16));
	const sizes = [0, 1, 2, 3].map(i => Math.round(f[i]));
	const w = f.slice(4, 4 + netLen(sizes));
	if (w.length !== netLen(sizes)) throw new Error(`${file}: sizes ${sizes} need ${netLen(sizes)} weights, the texture holds ${w.length}`);
	return { sizes, w };
}

function stats(net) {
	const lines = [`sizes [${net.sizes.join(", ")}], ${net.w.length} weights`];
	const seg = (a, b) => {
		let s = 0, q = 0, lo = Infinity, hi = -Infinity;
		for (let i = a; i < b; i++) { const x = net.w[i]; s += x; q += x * x; lo = Math.min(lo, x); hi = Math.max(hi, x); }
		const c = b - a, mean = s / c;
		return `mean ${mean.toFixed(4)} std ${Math.sqrt(Math.max(q / c - mean * mean, 0)).toFixed(4)} min ${lo.toFixed(3)} max ${hi.toFixed(3)}`;
	};
	let o = 0;
	for (let l = 0; l < LAYERS; l++) {
		const n = net.sizes[l], m = net.sizes[l + 1];
		lines.push(`  layer ${l} ${n} -> ${m}: weights ${seg(o, o + n * m)}; biases ${seg(o + n * m, o + n * m + m)}`);
		o += n * m + m;
	}
	return lines.join("\n");
}

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
if (args[0] === "--to-net") {
	saveNet(args[2], readBin(args[1]));
	console.log(`wrote ${args[2]}`);
} else if (args[0] === "--stats") {
	console.log(stats(args[1].endsWith(".bin") ? readBin(args[1]) : loadNet(args[1])));
} else if (args[0] === "--delirium") {
	for (const [src, dst] of [["getup.net", "learned-getup.bin"], ["walk.net", "learned-walk.bin"]]) {
		const net = loadNet(path.join(args[1], src));
		console.log(`${src}: ${stats(net)}`);
		writeBin(path.join(root, "ragdoll", dst), net);
	}
} else if (args.length >= 2) {
	let net = loadNet(args[0]);
	if (opt("--grow")) net = grown(net, Number(opt("--grow")));
	writeBin(args[1], net);
} else {
	console.log("usage: learned-net.mjs <in.net> <out.bin> [--grow N] | --to-net <in.bin> <out.net> | --stats <file> | --delirium <dir>");
	process.exit(1);
}
