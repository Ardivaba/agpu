#!/usr/bin/env node
// Big [State] / [Local] arrays (zero-initialised, no default): up to 16384 scalars per field.
//
//   node tests/bigarrays/run.mjs
//
//   gpu       a GPU# component with a [Local] float[4096] and a [State] uint[2048] (plus a [State] float[100] and a
//             vec4 [Local] array of 300) starts zeroed, writes a pattern every tick and checks the previous tick's
//             pattern on the GPU: no errors over 60 ticks, validation clean; the dump (big values read back) matches
//   limits    a [Property] array over 64 scalars, a field with a default over 64 and a field over 16384 are errors
//             with clear messages; a [State] array over 1024 scalars warns about snapshot size
// Uses SGPU_TEST_PLAYER (default build/sgpu-player.exe) and the GPU# compiler from SGPU_GSC / build/gsharp.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", "sgpu-player.exe");
const GSC = process.env.SGPU_GSC || path.join(NATIVE, "..", "build", "gsharp", "gsc.exe");
const TOOLCHAIN = path.join(NATIVE, ".toolchain");
const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(TOOLCHAIN, "vvl"), SGPU_TOOL_DIR: TOOLCHAIN, SGPU_GSC: GSC };
fs.mkdirSync(OUT, { recursive: true });

let failed = 0;
function check(name, cond, detail) {
  if (!cond) failed++;
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`);
}

const SCENE = JSON.stringify({
  schema: 1,
  camera: { position: [0, 2, 6], target: [0, 0.5, 0], fov: 55 },
  materials: [{ name: "white", color: [0.8, 0.8, 0.8, 1] }],
  meshes: [{ name: "box", primitive: "box", size: [1, 1, 1] }],
  entities: [{ id: 1, name: "Big", mesh: "box", material: "white", components: [{ type: "Big" }] }],
}, null, 2);

const BIG = `public sealed class Big : GpuComponent
{
	[Local, Size( 4096 )] public float[] L;
	[State, Size( 2048 )] public uint[] S;
	[State, Size( 100 )] public float[] Small;
	[Local, Size( 300 )] public Vector4[] V;
	[State] public int Ticks;
	[State] public int Errors;
	[State] public float Checked;

	protected override void OnFixedUpdate()
	{
		int t = Ticks;
		for ( int i = 0; i < 4096; i++ )
		{
			float want = t == 0 ? 0 : (t - 1) * 0.5f + i;
			if ( L[i] != want ) Errors++;
			L[i] = t * 0.5f + i;
		}
		for ( int i = 0; i < 2048; i++ )
		{
			uint want = t == 0 ? 0u : (uint)(i * 7 + t - 1);
			if ( S[i] != want ) Errors++;
			S[i] = (uint)(i * 7 + t);
		}
		for ( int i = 0; i < 100; i++ ) { if ( t > 0 && Small[i] != t - 1 + i ) Errors++; Small[i] = t + i; }
		for ( int i = 0; i < 300; i++ )
		{
			if ( t > 0 && V[i].w != t - 1 + i ) Errors++;
			V[i] = new Vector4( i, -i, 0.5f, t + i );
		}
		Checked += 1;
		Ticks = t + 1;
	}
}
`;

function project(name, code) {
  const dir = path.join(OUT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "Code"), { recursive: true });
  fs.writeFileSync(path.join(dir, "scene.json"), SCENE);
  fs.writeFileSync(path.join(dir, "Code", "Big.gs"), code);
  return dir;
}
function play(dir, frames) {
  const dump = path.join(dir, "dump.json");
  const r = spawnSync(PLAYER, [dir, "--headless", "--validation", "--frames", String(frames), "--width", "320", "--height", "180",
    "--tools", TOOLCHAIN, "--dump-components", dump], { env, encoding: "utf8", timeout: 600000, windowsHide: true });
  const output = (r.stdout || "") + (r.stderr || "");
  fs.writeFileSync(path.join(dir, "run.log"), output);
  const m = /SGPU_RESULT (\{.*\})/.exec(output);
  return { status: r.status, output, result: m ? JSON.parse(m[1]) : null, dump: fs.existsSync(dump) ? JSON.parse(fs.readFileSync(dump, "utf8")) : [] };
}

console.log("bigarrays: [State] / [Local] arrays without defaults");
{
  const r = play(project("gpu", BIG), 60);
  check("gpu: player exits 0", r.status === 0, `exit ${r.status}`);
  check("gpu: validation clean", r.result && r.result.validation_errors === 0, r.result ? r.result.validation_errors : "no result");
  const errors = r.output.split(/\r?\n/).filter(l => /\berror\b/i.test(l) && !/validation_errors/.test(l));
  check("gpu: no errors logged", errors.length === 0, errors[0]);
  const b = r.dump.find(c => c.type === "Big") || {};
  check("gpu: ticks ran", b.Ticks >= 50, b.Ticks);
  check("gpu: zero-initialised, written and read back on the GPU with no mismatch", b.Errors === 0 && b.Checked >= 50, `errors ${b.Errors}`);
  const t = b.Ticks - 1;
  check("gpu: [Local] float[4096] read back (dump)", Array.isArray(b.L) && b.L.length === 4096 && b.L[4095] === t * 0.5 + 4095, b.L && b.L[4095]);
  check("gpu: [State] uint[2048] read back (dump)", Array.isArray(b.S) && b.S.length === 2048 && b.S[2047] === 2047 * 7 + t, b.S && b.S[2047]);
  check("gpu: [Local] Vector4[300] read back (dump)", Array.isArray(b.V) && b.V.length === 300 && b.V[299][3] === t + 299, b.V && JSON.stringify(b.V[299]));
  check("gpu: the 2048-uint [State] array warns about snapshot size", /replicates 8192 bytes per instance in every snapshot/.test(r.output));
}
{
  const cases = [
    ["property", "[Property, Size( 100 )] public float[] P { get; set; }", /has 100 scalars: a \[Property\] or a field with a default holds up to 64/],
    ["default", "[State] public float[] D = new float[100] { " + Array.from({ length: 100 }, (_, i) => `${i}`).join(", ") + " };", /has 100 scalars: a \[Property\] or a field with a default holds up to 64/],
    ["huge", "[Local, Size( 20000 )] public float[] H;", /is too large \(20000 scalars, max 16384\)/],
  ];
  for (const [name, field, re] of cases) {
    const r = play(project(`limit-${name}`, `public sealed class Big : GpuComponent\n{\n\t${field}\n\t[State] public int X;\n\tprotected override void OnFixedUpdate() { X++; }\n}\n`), 3);
    check(`limits: ${name}`, re.test(r.output), (r.output.split(/\r?\n/).find(l => /error:/.test(l)) || "").slice(0, 160));
  }
}

console.log(failed ? `bigarrays: ${failed} FAILED` : "bigarrays: all passed");
process.exit(failed ? 1 : 0);
