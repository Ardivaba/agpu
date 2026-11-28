#!/usr/bin/env node
// sheet.mjs — a contact sheet: PNG frames laid out in a grid, each scaled down, with a thin gap. Pure Node.
//
//   node tests/ragdoll/sheet.mjs --out sheet.png [--cols 6] [--width 320] a.png b.png ...
//
// Also a module: sheet(files, { cols, width }) -> { w, h, rgb }, pngDecode(buffer), pngEncode(w, h, rgb).
import fs from "node:fs";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";

export function pngDecode(buf) {
	let o = 8, w = 0, h = 0, depth = 0, type = 0;
	const idat = [];
	while (o < buf.length) {
		const len = buf.readUInt32BE(o), tag = buf.toString("latin1", o + 4, o + 8), data = buf.subarray(o + 8, o + 8 + len);
		if (tag === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; if (data[12]) throw new Error("interlaced png"); }
		else if (tag === "IDAT") idat.push(data);
		o += 12 + len;
	}
	const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[type];
	if (depth !== 8 || !ch) throw new Error(`png: depth ${depth} type ${type} not supported`);
	const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * ch, px = Buffer.alloc(h * stride);
	for (let y = 0; y < h; y++) {
		const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
		for (let x = 0; x < stride; x++) {
			const a = x >= ch ? px[dst + x - ch] : 0, b = y ? px[dst + x - stride] : 0, c = x >= ch && y ? px[dst + x - stride - ch] : 0;
			let p = 0;
			if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
			else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
			px[dst + x] = (raw[src + x] + p) & 255;
		}
	}
	const rgb = Buffer.alloc(w * h * 3);
	for (let i = 0; i < w * h; i++) { if (ch >= 3) { rgb[i * 3] = px[i * ch]; rgb[i * 3 + 1] = px[i * ch + 1]; rgb[i * 3 + 2] = px[i * ch + 2]; } else rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = px[i * ch]; }
	return { w, h, rgb };
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function chunk(tag, data) {
	const b = Buffer.alloc(12 + data.length);
	b.writeUInt32BE(data.length, 0); b.write(tag, 4, "latin1"); data.copy(b, 8);
	let c = 0xffffffff;
	for (let i = 4; i < 8 + data.length; i++) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8);
	b.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length);
	return b;
}
export function pngEncode(w, h, rgb) {
	const raw = Buffer.alloc(h * (w * 3 + 1));
	for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 6 })), chunk("IEND", Buffer.alloc(0))]);
}
/** box-filtered resize to width w2 (keeps the aspect) */
export function resize(img, w2) {
	const h2 = Math.max(1, Math.round(img.h * w2 / img.w)), out = Buffer.alloc(w2 * h2 * 3);
	for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
		const x0 = Math.floor(x * img.w / w2), x1 = Math.max(x0 + 1, Math.floor((x + 1) * img.w / w2)), y0 = Math.floor(y * img.h / h2), y1 = Math.max(y0 + 1, Math.floor((y + 1) * img.h / h2));
		let r = 0, g = 0, b = 0, n = 0;
		for (let v = y0; v < y1 && v < img.h; v++) for (let u = x0; u < x1 && u < img.w; u++) { const i = (v * img.w + u) * 3; r += img.rgb[i]; g += img.rgb[i + 1]; b += img.rgb[i + 2]; n++; }
		const o = (y * w2 + x) * 3;
		out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
	}
	return { w: w2, h: h2, rgb: out };
}
/** files (missing ones leave a dark cell) -> one image */
export function sheet(files, { cols = 6, width = 320, gap = 4 } = {}) {
	const cells = files.map(f => { try { return resize(pngDecode(fs.readFileSync(f)), width); } catch { return null; } });
	const ch = Math.max(1, ...cells.map(c => c ? c.h : 0)), rows = Math.ceil(files.length / cols);
	const W = cols * width + (cols + 1) * gap, H = rows * ch + (rows + 1) * gap, rgb = Buffer.alloc(W * H * 3, 24);
	cells.forEach((c, i) => {
		if (!c) return;
		const ox = gap + (i % cols) * (width + gap), oy = gap + Math.floor(i / cols) * (ch + gap);
		for (let y = 0; y < c.h; y++) c.rgb.copy(rgb, ((oy + y) * W + ox) * 3, y * c.w * 3, (y + 1) * c.w * 3);
	});
	return { w: W, h: H, rgb };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
	const args = process.argv.slice(2), files = [], opt = { cols: 6, width: 320 };
	let out = null;
	for (let i = 0; i < args.length; i++) { if (args[i] === "--out") out = args[++i]; else if (args[i] === "--cols") opt.cols = +args[++i]; else if (args[i] === "--width") opt.width = +args[++i]; else files.push(args[i]); }
	if (!out || !files.length) { console.error("usage: sheet.mjs --out sheet.png [--cols 6] [--width 320] a.png b.png ..."); process.exit(1); }
	const s = sheet(files, opt);
	fs.writeFileSync(out, pngEncode(s.w, s.h, s.rgb));
	console.log(`wrote ${out} (${s.w} x ${s.h}, ${files.length} frames)`);
}
