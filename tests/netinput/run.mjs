#!/usr/bin/env node
// [NetInput] between two sgpu-players over loopback (docs/multiplayer.md): the struct's Capture() is a CPU component, so
// this needs both the platform's CPU component back end (src/components/comp_cpu.c) and the net modules. Runs on copies of
// examples/net-pong and examples/net-arena in tests/netinput/out/, headless, with a simulated 30 ms + 2% loss link.
//
//   node tests/netinput/run.mjs
//
// cold      two players of a project that was never compiled start at once: both build or load one CPU library
// error     a mistake in Capture() is reported at its .gs line
// rollback  Net Pong: host holds S, client holds W; both paddles go to their ends on the client, and its state hashes agree
//           with the host's every tick (so the host simulated the client's input too)
// sync      Net Arena: client holds W and space; on the host the client's pawn went to the far wall and dashed
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const WIN = process.platform === "win32";
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(ROOT, "build", WIN ? "sgpu-player.exe" : "sgpu-player");
const TOOLS = path.join(ROOT, ".toolchain");
const KEY = { W: 87, S: 83, SPACE: 32 };

const failures = [];
const check = (name, ok, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + detail}`); if (!ok) failures.push(name); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function play(project, name, args, env = {}) {
  return new Promise(resolve => {
    const p = spawn(PLAYER, [path.join(OUT, project), "--tools", TOOLS, "--headless", "--width", "64", "--height", "64", "--validation", ...args],
      { windowsHide: true, env: { ...process.env, SGPU_AUDIO_BACKEND: "null", SGPU_AUDIO_SILENT: "1", ...env } });
    let out = "";
    p.stdout.on("data", d => out += d);
    p.stderr.on("data", d => out += d);
    p.on("error", e => out += String(e));
    const timer = setTimeout(() => { out += "\n(timed out)"; p.kill(); }, 120000);
    p.on("close", code => {
      clearTimeout(timer);
      fs.writeFileSync(path.join(OUT, name + ".log"), out);
      const m = /SGPU_RESULT (\{.*\})/.exec(out);
      resolve({ code, out, result: m ? JSON.parse(m[1]) : null });
    });
  });
}
const clean = r => r.code === 0 && r.result && !r.result.validation_errors && !/didn't build|error:/.test(r.out);
const tail = r => `exit ${r.code}\n${r.out.slice(-2500)}`;
const dump = (name, type) => {
  const f = path.join(OUT, name + ".json");
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")).filter(c => c.type === type) : [];
};
const freePort = () => new Promise(resolve => { const s = dgram.createSocket("udp4"); s.bind(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

// a host and a client; each runs its frames in real time on a warm cache
async function pair(project, host, client) {
  const port = String(await freePort());
  const link = { SGPU_NET_SIM_LATENCY_MS: "15", SGPU_NET_SIM_JITTER_MS: "5", SGPU_NET_SIM_LOSS: "0.02", SGPU_ROLLBACK_REPORT: "1" };
  const args = (side, o) => ["--realtime", "--frames", String(o.frames), "--input", o.input, "--dump-components", path.join(OUT, `${project}-${side}.json`)];
  const h = play(project, `${project}-host`, [...args("host", host), "--host", port], link);
  await sleep(1000);
  const c = play(project, `${project}-client`, [...args("client", client), "--join", `127.0.0.1:${port}`], link);
  return Promise.all([h, c]);
}

fs.rmSync(OUT, { recursive: true, force: true });
for (const [from, to] of [["net-pong", "pong"], ["net-arena", "arena"], ["net-pong", "broken"]])
  fs.cpSync(path.join(ROOT, "examples", from), path.join(OUT, to), { recursive: true, filter: f => path.basename(f) !== ".sgpu" });

// a mistake GPU# and GLSL accept nowhere else: a helper of the CPU side only, called with a name C++ doesn't know
const pong = path.join(OUT, "broken", "Code", "Pong.gs");
const text = fs.readFileSync(pong, "utf8").replace(/\r\n/g, "\n")
  .replace("[NetInput]\npublic struct", "public static class Wrong { [Glsl( \"sgNoSuchFunction()\" )] public static int Call() => 0; }\n[NetInput]\npublic struct")
  .replace("int up = Input.Down( \"W\" )", "int up = Wrong.Call() > 0 || Input.Down( \"W\" )");
fs.writeFileSync(pong, text);
const wrongLine = text.split("\n").findIndex(l => l.includes("Wrong.Call()")) + 1;

const [a, b, arena, broken] = await Promise.all([
  play("pong", "cold-1", ["--frames", "3"]), play("pong", "cold-2", ["--frames", "3"]),
  play("arena", "cold-arena", ["--frames", "3"]), play("broken", "broken", ["--frames", "3"]),
]);
check("cold", clean(a) && clean(b) && clean(arena), [a, b, arena].filter(r => !clean(r)).map(tail).join("\n---\n"));
check("error", new RegExp(`Pong\\.gs:${wrongLine}:\\d+: error: .*sgNoSuchFunction`).test(broken.out), `no error at Pong.gs:${wrongLine}\n${tail(broken)}`);

if (!failures.includes("cold")) {
  const [[ph, pc], [ah, ac]] = await Promise.all([
    pair("pong", { frames: 600, input: `5:${KEY.S}:1` }, { frames: 360, input: `5:${KEY.W}:1` }),
    pair("arena", { frames: 480, input: `5:${KEY.S}:1` }, { frames: 600, input: `5:${KEY.W}:1;5:${KEY.SPACE}:1` }),
  ]);

  const p = dump("pong-client", "Pong")[0] || {}, m = /SGPU_ROLLBACK (\{.*\})/.exec(pc.out);
  const r = m ? JSON.parse(m[1]).rollback : {};
  const end = 13600 - 2400;   // Pong.gs HalfH - PaddleHalf
  check("rollback", clean(ph) && clean(pc) && p.LeftY === -end && p.RightY === end && r.synchronized && r.hash_checks > 100 && r.hash_mismatches === 0,
    `LeftY ${p.LeftY}, RightY ${p.RightY} (expected -${end}, ${end}), report ${JSON.stringify(r)}\nhost ${tail(ph)}\nclient ${tail(pc)}`);

  const pawn = dump("arena-host", "Pawn").find(x => x.Slot === 1) || {};   // the host ends first: the client is still in its seat
  check("sync", clean(ah) && clean(ac) && pawn.Pos && Math.abs(pawn.Pos[0] - 290) < 0.01 && pawn.Dashes > 2,
    `the client's pawn on the host: ${JSON.stringify(pawn)}\nhost ${tail(ah)}\nclient ${tail(ac)}`);
}
console.log(failures.length ? `\n${failures.length} failed: ${failures.join(", ")} (logs in tests/netinput/out/)` : "\nall passed");
process.exit(failures.length ? 1 : 0);
