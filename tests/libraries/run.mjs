#!/usr/bin/env node
// Libraries (docs/libraries-and-asset-sources.md, section 1): game code from a library, end to end. Works on copies of
// examples/library-demo and libraries/hello-library in tests/libraries/out/; nothing else is touched, no network.
//
//   node tests/libraries/run.mjs           all tests
//   node tests/libraries/run.mjs reload    only the named tests
//
// Needs build/sgpu-player, build/gsharp/gsc and editor-rs/target/debug/agpu (cargo build -p agpu-project).
//
// run      the project runs headless: Pulse (the library's component) and Echo (the project's, reading it) both tick
// errors   an error in a library file is reported at the library's file; a type declared in the project and in a
//          library is an error that names both files
// reload   `agpu resolve --watch` + an edit of the library's Pulse.gs while the game runs: the component is swapped in
// git      the same library as a git: dependency from a local bare repository: fetched into a cache folder of the
//          test's own, pinned in agpu.lock, and the game runs from the cache
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(ROOT, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const AGPU = process.env.AGPU_CLI || path.join(ROOT, "editor-rs", "target", "debug", process.platform === "win32" ? "agpu.exe" : "agpu");
const TOOLCHAIN = path.join(ROOT, ".toolchain");
const CACHE = path.join(OUT, "cache");
const env = { ...process.env, SGPU_TOOL_DIR: TOOLCHAIN, AGPU_LIBRARIES_DIR: CACHE };
const only = process.argv.slice(2).filter(a => !a.startsWith("--"));

const results = [];
function check(test, name, cond, detail) {
  results.push({ test, name, ok: !!cond, detail });
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`);
}
const dump = file => JSON.parse(fs.readFileSync(file, "utf8"));
const instances = (d, type) => d.filter(x => x.type === type);

/** A fresh copy of the demo project and the library, at the same relative places: out/<name>/examples/library-demo. */
function fresh(name) {
  const root = path.join(OUT, name);
  fs.rmSync(root, { recursive: true, force: true });
  const skip = s => !/[\\/](\.sgpu|\.bin|\.venv|__pycache__)([\\/]|$)/.test(s) && !s.endsWith("_libraries.gs") && !s.endsWith("agpu.lock");
  fs.cpSync(path.join(ROOT, "examples", "library-demo"), path.join(root, "examples", "library-demo"), { recursive: true, filter: skip });
  fs.cpSync(path.join(ROOT, "libraries", "hello-library"), path.join(root, "libraries", "hello-library"), { recursive: true, filter: skip });
  return { root, project: path.join(root, "examples", "library-demo"), library: path.join(root, "libraries", "hello-library") };
}

function agpu(project, ...args) {
  const r = spawnSync(AGPU, [...args, "--project", project], { env, encoding: "utf8" });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}

function player(dir, args) {
  const r = spawnSync(PLAYER, [dir, "--headless", "--width", "160", "--height", "90", "--tools", TOOLCHAIN, ...args], { env, encoding: "utf8", timeout: 600000 });
  const output = (r.stdout || "") + (r.stderr || "");
  const m = /SGPU_RESULT (\{.*\})/.exec(output);
  return { code: r.status, output, result: m ? JSON.parse(m[1]) : null };
}

function git(dir, ...args) {
  const r = spawnSync("git", ["-C", dir, "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const tests = {
  run() {
    const f = fresh("run");
    const resolved = agpu(f.project, "resolve");
    check("run", "agpu resolve", resolved.code === 0 && /1 libraries resolved: hello-library/.test(resolved.out), resolved.out.trim());
    check("run", "agpu.lock, .sgpu/libraries.json and the code stamp are written",
      ["agpu.lock", ".sgpu/libraries.json", "Code/_libraries.gs"].every(p => fs.existsSync(path.join(f.project, p))));
    const out = path.join(OUT, "run.json");
    const r = player(f.project, ["--frames", "120", "--dump-components", out]);
    check("run", "player exits 0, two component types", r.code === 0 && /components: 2 type/.test(r.output), `exit ${r.code}`);
    const d = fs.existsSync(out) ? dump(out) : [];
    const pulse = instances(d, "Pulse")[0], echo = instances(d, "Echo")[0];
    // 120 ticks of 1/60 s with Period 1.5: one pulse finished, a third into the next
    check("run", "the library's Pulse ticks (Beats 1, Phase 1/3)", pulse && pulse.Beats === 1 && Math.abs(pulse.Phase - 1 / 3) < 0.01, pulse && `${pulse.Beats}, ${pulse.Phase}`);
    check("run", "the library's shared code runs (Level = Arc(Phase))", pulse && Math.abs(pulse.Level - 4 * pulse.Phase * (1 - pulse.Phase)) < 1e-4, pulse && pulse.Level);
    check("run", "the project's Echo reads the library's Pulse", echo && echo.Beats === 1 && echo.Heard > 0.8, echo && `${echo.Beats}, ${echo.Heard}`);
    const errors = r.output.split(/\r?\n/).filter(l => /\berror\b/i.test(l) && !/validation_errors/.test(l));
    check("run", "no errors logged", errors.length === 0, errors[0]);
  },

  errors() {
    const f = fresh("errors");
    agpu(f.project, "resolve");
    const pulse = path.join(f.library, "Code", "Pulse.gs");
    const good = fs.readFileSync(pulse, "utf8");
    fs.writeFileSync(pulse, good.replace("Phase += Time.Delta / Period;", "Phase += notDeclared;"));
    agpu(f.project, "resolve");
    let r = player(f.project, ["--frames", "2"]);
    const at = pulse.replace(/\\/g, "/");
    check("errors", "an error in a library file names the library's file and line", r.output.includes(`${at}:19:12: error: The name 'notDeclared' does not exist`), r.output.split(/\r?\n/).filter(l => /error/.test(l)).slice(0, 2).join(" | "));
    fs.writeFileSync(pulse, good);
    fs.writeFileSync(path.join(f.project, "Code", "Mine.gs"), "public sealed class Pulse : GpuComponent { }\n");
    agpu(f.project, "resolve");
    r = player(f.project, ["--frames", "2"]);
    const line = r.output.split(/\r?\n/).find(l => /declared in two code roots/.test(l)) || "";
    check("errors", "a type of the project and of a library: one error naming both files", line.includes(`${at}:6:21: error: 'Pulse' is declared in two code roots`) && line.includes("Code/Mine.gs:1") && line.includes("library 'hello-library'"), line || r.output.slice(-400));
  },

  async reload() {
    const f = fresh("reload");
    agpu(f.project, "resolve");
    const out = path.join(OUT, "reload.json");
    fs.rmSync(out, { force: true });
    const watcher = spawn(AGPU, ["resolve", "--watch", "--project", f.project], { env });
    let watched = "";
    watcher.stdout.on("data", d => watched += d);
    const child = spawn(PLAYER, [f.project, "--headless", "--frames", "5000", "--width", "160", "--height", "90", "--tools", TOOLCHAIN, "--dump-components", out], { env });
    let output = "";
    child.stdout.on("data", d => output += d);
    child.stderr.on("data", d => output += d);
    // the exit is awaited from the start (a player that ends early must not hang the test), with a limit
    const exited = Promise.race([new Promise(r => child.on("exit", r)), new Promise(r => setTimeout(() => r("timeout"), 90000))]);
    try {
      await new Promise(r => setTimeout(r, 4000));
      // a new [State] field in the LIBRARY's component, set every tick
      const pulse = path.join(f.library, "Code", "Pulse.gs");
      fs.writeFileSync(pulse, fs.readFileSync(pulse, "utf8").replace("[State] public int Beats;", "[State] public int Beats;\n\t[State] public float Reloaded;").replace("Phase += Time.Delta / Period;", "Phase += Time.Delta / Period;\n\t\tReloaded = 42;"));
      const code = await exited;
      check("reload", "player exits 0", code === 0, `exit ${code}`);
      if (code !== 0) console.log(output.slice(-2000));
    } finally {
      watcher.kill();
      child.kill();
    }
    check("reload", "the watcher saw the library edit", /library code changed/.test(watched), watched.trim().split("\n").pop());
    check("reload", "components reloaded", /components: reloaded/.test(output), output.split(/\r?\n/).filter(l => /reload|error/.test(l)).slice(0, 3).join(" | "));
    const pulses = fs.existsSync(out) ? instances(dump(out), "Pulse") : [];
    check("reload", "the library's new field runs (Reloaded = 42)", pulses.length === 1 && pulses[0].Reloaded === 42, pulses.map(p => p.Reloaded).join(","));
  },

  git() {
    const f = fresh("git");
    fs.rmSync(CACHE, { recursive: true, force: true });
    // the library as a repository: a work tree, then a bare clone that stands for the remote
    git(f.library, "init", "--quiet", "-b", "main");
    git(f.library, "add", "-A");
    git(f.library, "commit", "--quiet", "-m", "hello-library 0.1.0");
    git(f.library, "tag", "v0.1.0");
    const commit = git(f.library, "rev-parse", "HEAD");
    const bare = path.join(f.root, "hello-library.git");
    git(f.root, "clone", "--quiet", "--bare", f.library, bare);
    fs.rmSync(f.library, { recursive: true, force: true });       // only the "remote" is left
    let r = agpu(f.project, "library", "remove", "hello-library");
    check("git", "library remove", r.code === 0 && !fs.existsSync(path.join(f.project, "agpu.lock")), r.out.trim());
    r = agpu(f.project, "library", "add", `git:${bare}#v0.1.0`);
    check("git", "library add git:<bare repo>#v0.1.0", r.code === 0 && r.out.includes(commit.slice(0, 10)), r.out.trim());
    const lock = JSON.parse(fs.readFileSync(path.join(f.project, "agpu.lock"), "utf8")).libraries[0];
    check("git", "agpu.lock pins the commit and a content hash", lock.rev === commit && /^sha256:[0-9a-f]{64}$/.test(lock.hash) && lock.source === `git:${bare}#v0.1.0`, JSON.stringify(lock));
    const cached = path.join(CACHE, "hello-library", commit);
    check("git", "the library is in the cache folder, without .git", fs.existsSync(path.join(cached, "Code", "Pulse.gs")) && !fs.existsSync(path.join(cached, ".git")), cached);
    r = agpu(f.project, "resolve", "--offline");
    check("git", "a second resolve needs no git (--offline)", r.code === 0, r.out.trim());
    const out = path.join(OUT, "git.json");
    const run = player(f.project, ["--frames", "60", "--dump-components", out]);
    const pulse = fs.existsSync(out) ? instances(dump(out), "Pulse")[0] : null;
    check("git", "the game runs with the component from the cache", run.code === 0 && pulse && pulse.Phase > 0.6, pulse ? pulse.Phase : run.output.slice(-300));
  },
};

for (const name of Object.keys(tests)) {
  if (only.length && !only.includes(name)) continue;
  console.log(`${name}:`);
  try { await tests[name](); } catch (e) { check(name, "ran", false, e.stack || String(e)); }
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
