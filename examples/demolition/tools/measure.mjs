// Measures a detonation natively with the blast logic on the GPU, on the CPU and as the Mixed build: the same keys,
// headless, as fast as the machine goes (headless frames are not paced).
//   node examples/demolition/tools/measure.mjs [chimney chimney-big ...] [--details 2,4,8]
// Per level, side and blast detail, three runs that differ only in where they stop: at the detonation (frame 120),
// 60 frames later (the armed charges have sounded: the blast window), and 360 frames after that (the collapse).
// The differences of their wall clocks give ms per frame of the blast window and of the collapse, start-up left out.
// A frame is one tick here: the blast logic of every piece, the physics step, and a 1280x720 render.
// (The native player has no separate timer for CPU components: their cost is in these wall clocks.)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { variants } from "./make-variants.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const native = path.join(root, "..", "..");
const player = process.env.SGPU_TEST_PLAYER || path.join(native, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const argv = process.argv.slice(2);
const details = (argv.includes("--details") ? argv[argv.indexOf("--details") + 1] : "2,4,8").split(",").map(Number);
const levels = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--details");
const sources = variants(fs.readFileSync(path.join(root, "Code", "BlastSensor.gs"), "utf8").replace(/: (Cpu|Gpu)Component/, ": GpuComponent"));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-demolition-measure-"));
const KEY = { 2: 74, 4: 75, 8: 76 };
const FIRE = 120, BLAST = 60, COLLAPSE = 360;
console.log("level          side   detail  pieces  pulses a tick   blast: ms a frame (fps)   collapse: ms a frame (fps)   down");
for (const level of levels.length ? levels : ["chimney", "chimney-big"]) for (const mode of ["gpu", "cpu", "mixed"]) {
  const dir = path.join(scratch, mode);
  if (!fs.existsSync(dir)) {
    fs.cpSync(root, dir, { recursive: true, filter: (p) => !/[\\/](out|\.sgpu|tools|variants)$/.test(p) });
    fs.writeFileSync(path.join(dir, "Code", "BlastSensor.gs"), sources[mode]);
    spawnSync(player, [dir, "--tools", path.join(native, ".toolchain"), "--headless", "--frames", "3"], { encoding: "utf8" });   // compile once, outside the timing
  }
  for (const detail of details) {
    const dump = path.join(scratch, "dump.json");
    const run = (frames) => {
      const t0 = process.hrtime.bigint();
      spawnSync(player, [dir, "--tools", path.join(native, ".toolchain"), "--scene", level, "--headless", "--frames", String(frames), "--dt", "0.0166667", "--width", "1280", "--height", "720",
        "--input", `60:${KEY[detail]}:1;64:${KEY[detail]}:0;${FIRE}:32:1;${FIRE + 4}:32:0`, "--dump-components", dump], { encoding: "utf8" });
      return { ms: Number(process.hrtime.bigint() - t0) / 1e6, game: JSON.parse(fs.readFileSync(dump, "utf8")).find((c) => c.type === "Demolition") };
    };
    run(FIRE);                                                            // warm the caches
    const a = run(FIRE), mid = run(FIRE + 6), b = run(FIRE + BLAST), c = run(FIRE + BLAST + COLLAPSE);
    const blast = (b.ms - a.ms) / BLAST, collapse = (c.ms - b.ms) / COLLAPSE;
    console.log(`${level.padEnd(14)} ${mode.padEnd(6)} ${String(detail).padStart(6)}  ${String(c.game.Pieces).padStart(6)}  ${String(mid.game.Work).padStart(13)}   ${blast.toFixed(1).padStart(8)} (${(1000 / blast).toFixed(0).padStart(3)})          ${collapse.toFixed(1).padStart(8)} (${(1000 / collapse).toFixed(0).padStart(3)})           ${c.game.Down}`);
  }
}
fs.rmSync(scratch, { recursive: true, force: true });
