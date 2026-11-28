// Albedo atlases: every transparent texel (alpha < 8) takes the colour of the nearest visible texel of its own atlas tile.
//
//   node tools/dilate-atlases.mjs                 every models/**/*_albedo.png
//   node tools/dilate-atlases.mjs <file.png> ...  the given files
//
// One convention for every cut-out (leaves, fronds, cards), the one foliage pipelines use: the colour bleeds past the
// alpha edge. A coarse mip then still holds the leaf's colour, so a far crown keeps its true albedo, and a bilinear tap
// on the cut edge never darkens towards black. The atlases used to mix two conventions (Synty's sources keep leaf colour
// in their transparent texels, the coastal and stylized sets black), and the shading's "un-premultiply from black" step
// made the coloured ones two to four times too bright far away: those trees read as unlit by day and lit at night.
// Alpha is never changed. Idempotent; the prop converters call dilateFile on every atlas they write.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const toolchain = path.resolve(here, "../../../.toolchain/ffmpeg/bin");
const ffmpeg = path.join(toolchain, "ffmpeg.exe");
const ffprobe = path.join(toolchain, "ffprobe.exe");

/** Dilates rgba (w x h) in place, tile by tile (tiles x tiles tiles). Returns the number of texels filled. */
export function dilateRgba(rgba, w, h, tiles = 2) {
  const tw = Math.floor(w / tiles), th = Math.floor(h / tiles);
  const queue = new Int32Array(w * h);
  const seen = new Uint8Array(w * h);
  let filled = 0;
  // the mean visible colour: a tile with no visible texel at all takes it
  let mr = 0, mg = 0, mb = 0, mn = 0;
  for (let i = 0; i < w * h; i++) if (rgba[i * 4 + 3] >= 8) { mr += rgba[i * 4]; mg += rgba[i * 4 + 1]; mb += rgba[i * 4 + 2]; mn++; }
  if (!mn) return 0;
  mr = Math.round(mr / mn); mg = Math.round(mg / mn); mb = Math.round(mb / mn);
  for (let ty = 0; ty < tiles; ty++) for (let tx = 0; tx < tiles; tx++) {
    const x0 = tx * tw, y0 = ty * th, x1 = tx === tiles - 1 ? w : x0 + tw, y1 = ty === tiles - 1 ? h : y0 + th;
    let head = 0, tail = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * w + x;
      if (rgba[i * 4 + 3] >= 8) { seen[i] = 1; queue[tail++] = i; }
    }
    // breadth first from every visible texel: each transparent texel copies the texel it was reached from
    while (head < tail) {
      const i = queue[head++], x = i % w, y = (i / w) | 0;
      for (let k = 0; k < 4; k++) {
        const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0), ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (nx < x0 || nx >= x1 || ny < y0 || ny >= y1) continue;
        const j = ny * w + nx;
        if (seen[j]) continue;
        seen[j] = 1;
        if (rgba[j * 4] !== rgba[i * 4] || rgba[j * 4 + 1] !== rgba[i * 4 + 1] || rgba[j * 4 + 2] !== rgba[i * 4 + 2]) filled++;
        rgba[j * 4] = rgba[i * 4]; rgba[j * 4 + 1] = rgba[i * 4 + 1]; rgba[j * 4 + 2] = rgba[i * 4 + 2];
        queue[tail++] = j;
      }
    }
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * w + x;
      if (seen[i]) continue;
      if (rgba[i * 4] !== mr || rgba[i * 4 + 1] !== mg || rgba[i * 4 + 2] !== mb) filled++;
      rgba[i * 4] = mr; rgba[i * 4 + 1] = mg; rgba[i * 4 + 2] = mb;
    }
  }
  return filled;
}

/** Dilates a PNG in place (rewritten only when a texel changes). Returns the number of texels filled. */
export function dilateFile(file) {
  const [w, h] = execFileSync(ffprobe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file], { encoding: "utf8" }).trim().split(",").map(Number);
  const rgba = execFileSync(ffmpeg, ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"], { maxBuffer: w * h * 4 + (1 << 20) });
  let transparent = false;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 8) { transparent = true; break; }
  if (!transparent) return 0;
  const filled = dilateRgba(rgba, w, h, w >= 1024 && h >= 1024 ? 2 : 1);
  if (filled) execFileSync(ffmpeg, ["-y", "-v", "error", "-f", "rawvideo", "-pixel_format", "rgba", "-video_size", `${w}x${h}`, "-i", "pipe:0", "-frames:v", "1", "-pix_fmt", "rgba", file], { input: rgba, maxBuffer: 1 << 20 });
  return filled;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let files = process.argv.slice(2);
  if (!files.length) {
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith("_albedo.png") ? [path.join(d, e.name)] : []);
    files = walk(path.resolve(here, "../models"));
  }
  for (const f of files) {
    const n = dilateFile(f);
    if (n) console.log(`${path.relative(process.cwd(), f)}: ${n} texels dilated`);
  }
}
