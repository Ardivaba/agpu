// sounds/sfx/manifest.json -> Code/Sfx.gs (event constants + the helper) and the project.json sound entries
// (sounds/sfx/project-sounds.txt: the lines to append after the narrator's block).
//   node emit.mjs <project dir>
import fs from "node:fs";
import path from "node:path";
import { SPEC } from "./spec.mjs";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const PROJECT = path.resolve(HERE, "../..");                                  // examples/hypercube
const WORK = process.env.SFX_WORK || "C:/Users/Shadow/sfxdev";                // raw takes and temp files (not committed)
const proj = process.argv[2] || PROJECT;
const man = JSON.parse(fs.readFileSync(path.join(proj, "sounds/sfx/manifest.json"), "utf8"));
const pascal = id => id.split("_").map(w => w[0].toUpperCase() + w.slice(1)).join("");
const ROOMS = { global: "global", cell: "1 The Cell", flood: "2 The Flood", swarm: "3 The Swarm", rewind: "4 The Rewind",
  shatter: "5 The Shatter", infinite: "6 The Infinite", fractal: "7 The Fractal", instrument: "8 The Instrument", singularity: "9 The Singularity" };

// One block of sound files per constant. Every file already listed in project.json keeps its slot (ids never move);
// files not listed yet are appended after the last listed one, in spec order. A block whose files end up in one
// consecutive run is a range constant; any other block (an event that grew after it was listed) is a variant list:
// its slots go into Sfx.Pool and the constant points into the pool.
const blocks = [], hz = [];
const block = (name, files, e, doc, room) => {
  const pj = Math.round(Math.max(Math.abs(1 - e.pitch[0]), Math.abs(e.pitch[1] - 1)) * 100);
  const vj = Math.round((1 - e.volume[0]) * 50);
  blocks.push({ name, files: files.map(f => `sounds/sfx/${f}`), pj, vj, doc, room });
};
for (const s of SPEC) {
  const e = man.events[s.id];
  if (!e || !e.files.length) continue;
  const what = `${e.files.length} variation${e.files.length > 1 ? "s" : ""}`;
  const extra = e.baseHz ? `, tuned to C (play note f at pitch f / ${pascal(s.id)}Hz)` : "";
  block(pascal(s.id), e.files.map(f => f.file), e,
    `${e.loop ? "Loop" : "One-shot"}, ${e.positional ? "positional (mono)" : "2D (stereo)"}, ${e.category}, ${what}${extra}: ${s.prompt.split(",")[0]}.`, e.room);
  if (e.baseHz) hz.push(`	/// <summary>The pitch ${pascal(s.id)} is tuned to.</summary>
	public const float ${pascal(s.id)}Hz = ${e.baseHz}f;`);
  if (e.segments) block(pascal(s.id) + "Seg", e.segments, { pitch: [1, 1], volume: [1, 1] },
    `${pascal(s.id)} as ${e.segments.length} back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.`, e.room);
  if (e.reversedLength) hz.push(`	/// <summary>Every ${pascal(s.id)}Rev variation lasts this long and ends on the hit: start it this long before the impact's time.</summary>
	public const float ${pascal(s.id)}RevLen = ${e.reversedLength}f;`);
  if (e.reversed) block(pascal(s.id) + "Rev", e.reversed, e,
    `${pascal(s.id)} reversed, variation for variation (the Rewind plays it while the tape runs back; it ends on the hit).`, e.room);
}
const listed = (() => {
  const p = path.join(proj, "project.json");
  if (!fs.existsSync(p)) return [];
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  return ((j.sgpu && j.sgpu.events && j.sgpu.events.sounds) || []).filter(x => x.startsWith("sounds/sfx/"));
})();
const all = new Set(blocks.flatMap(b => b.files));
const sounds = [];
for (const f of listed) {
  if (!all.has(f) && !fs.existsSync(path.join(proj, f))) throw new Error(`${f} is listed in project.json but gone: restore it (removing it would move every id after it)`);
  if (!all.has(f)) console.log(`warning: ${f} is listed but no event uses it (kept so later ids stay put)`);
  sounds.push(f);
}
const slot = new Map(sounds.map((f, i) => [f, i]));
for (const b of blocks) for (const f of b.files) if (!slot.has(f)) { slot.set(f, sounds.length); sounds.push(f); }
const pool = [];
let lists = 0;
for (const b of blocks) {
  const at = b.files.map(f => slot.get(f));
  if (at.every((p, k) => p === at[0] + k)) { b.off = at[0]; b.list = false; }
  else { b.off = pool.length; b.list = true; pool.push(...at); lists++; }
}
const consts = [];
let room = "";
for (const b of blocks) {
  if (b.room !== room) { room = b.room; consts.push(`
	// ---- ${ROOMS[room]}`); }
  consts.push(`	/// <summary>${b.doc}</summary>
	public const int ${b.name} = ${b.list ? `${b.off} | (1 << 19)` : `(First + ${b.off})`} | (${b.files.length} << 12) | (${b.pj} << 20) | (${b.vj} << 26);`);
}

const gs = `// Generated from sounds/sfx/manifest.json (the SFX tools, SOUND.md): the constants are rewritten on every build of the
// library; the helper below them is the same every time.
/// <summary>
/// The recorded sound effects (sounds/sfx, SOUND.md). Each event is a pool of variations: consecutive entries of
/// project.json sgpu.events.sounds, after the narrator's block. An event constant packs where its variations are (its
/// first sound id, or for an event that grew after it was listed, an index into Pool with bit 19 set), its variation
/// count and its pitch and volume jitter, so one name is all a caller needs:
/// <c>Sfx.At( Sfx.Footstep, StepCount, Feet, 1 )</c>, <c>Sfx.Play2D( Sfx.Arrival, n, 0.9f )</c>.
/// <list type="bullet">
/// <item>The seed picks the variation (never the same one twice for consecutive seeds) and the jitter. Pass a counter
/// that goes up by one per play (a step count, EventCount[k]), or Sfx.Tick for one-offs.</item>
/// <item>At(): panned and attenuated here on the GPU from the main camera (full volume within Near, then Near / d,
/// gone at range). Quieter than Audible it isn't sent at all: the player has 96 voices.</item>
/// <item>Multiply loud sounds by Sfx.Duck( Duck ) and quiet ones (foley, UI) by Sfx.DuckLight( Duck ): the voice stays on top.</item>
/// <item>Loops: until GPU# can start a looping voice, play an event's Seg pool with Seg2D/SegAt every SegPeriod seconds
/// (a [State] float for the next time, an int for the segment count); volume and pitch follow per segment.</item>
/// </list>
/// </summary>
public static class Sfx
{
	/// <summary>The first sound id after the narrator's chime and lines.</summary>
	public const int First = Voice.First + Voice.Count;
	/// <summary>Seconds from one loop segment to the next (each lasts SegPeriod + SegFade and crossfades into the next).</summary>
	public const float SegPeriod = ${man.events[Object.keys(man.events).find(k => man.events[k].segments)]?.segmentPeriod ?? 2}f, SegFade = 0.25f;
	/// <summary>Full volume within Near inches of the camera; positional sounds fade out by their range (default Range).</summary>
	public const float Near = 80, Range = 1600, Audible = 0.004f;
	/// <summary>Every recorded sound's volume: the one knob between the SFX and the narrator's voice (no mix bus yet).</summary>
	public const float Master = 0.75f;
	/// <summary>The variant lists: sound ids (minus First) of the events whose variations aren't one consecutive run (new
	/// takes are appended at the end of the sound list, so ids already listed never move).</summary>
	static readonly int[] Pool = { ${(pool.length ? pool : [0]).join(", ")} };
${hz.join("\n")}
${consts.join("\n")}

	// ---- the helper

	public static int Count( int e ) => (e >> 12) & 127;
	/// <summary>The sound id of variation i of event e (0 &lt;= i &lt; Count).</summary>
	public static int Variation( int e, int i )
	{
		if ( ((e >> 19) & 1) != 0 ) return First + Pool[(e & 4095) + i];
		return (e & 4095) + i;
	}
	/// <summary>A seed for one-off sounds: the tick number (two plays in one tick get the same variation).</summary>
	public static uint Tick => (uint)(Time.Now * 60 + 0.5f);

	/// <summary>The variation of event e for seed s: a hash, moved on by one if it would repeat seed s - 1's.</summary>
	public static int Pick( int e, uint s )
	{
		int n = Count( e );
		if ( n <= 1 ) return Variation( e, 0 );
		int a = (int)(Random.Hash( s * 2654435761u + 17u ) % (uint)n);
		int b = (int)(Random.Hash( (s - 1u) * 2654435761u + 17u ) % (uint)n);
		return Variation( e, a == b ? (a + 1) % n : a );
	}

	/// <summary>The pitch for seed s within the event's jitter (± percent).</summary>
	public static float Pitch( int e, uint s ) => 1 + ((e >> 20) & 63) * 0.01f * (Random.Float( Random.Hash( s, 0x51u ) ) * 2 - 1);
	/// <summary>The volume factor for seed s within the event's jitter (1 down to 1 - 0.02 * jitter).</summary>
	public static float Gain( int e, uint s ) => 1 - ((e >> 26) & 31) * 0.02f * Random.Float( Random.Hash( s, 0xA7u ) );

	/// <summary>Narrator ducking for loud sounds (impacts, stingers, ambiences): -6 dB while she speaks.</summary>
	public static float Duck( float duck ) => 1 - 0.5f * duck;
	/// <summary>Narrator ducking for quiet sounds (footsteps, UI): -2 dB while she speaks.</summary>
	public static float DuckLight( float duck ) => 1 - 0.2f * duck;

	/// <summary>A 2D sound (UI, stingers, the player's own body, ambiences): a variation of e with its jitter, times volume and pitch.</summary>
	public static void Play2D( int e, uint seed, float volume, float pitch )
	{
		float g = Master * volume * Gain( e, seed );
		if ( g < Audible ) return;   // (the player reads a volume of 0 as full volume)
		Sound.Play2D( Pick( e, seed ), g, pitch * Pitch( e, seed ) );
	}
	public static void Play2D( int e, uint seed, float volume ) => Play2D( e, seed, volume, 1 );

	/// <summary>How loud a sound at world point p is at the main camera (0..1): Near / distance, faded out by range.</summary>
	public static float Falloff( Vector3 p, float range )
	{
		float d = p.Distance( Camera.Main.WorldPosition );
		return MathF.Min( 1, Near / MathF.Max( d, 1 ) ) * (1 - MathX.SmoothStep( range * 0.6f, range, d ));
	}

	/// <summary>A positional sound at world point p: a variation of e, panned and attenuated from the main camera.</summary>
	public static void At( int e, uint seed, Vector3 p, float volume, float pitch, float range )
	{
		float g = Master * volume * Gain( e, seed ) * Falloff( p, range );
		if ( g < Audible ) return;
		var rot = Camera.Main.WorldRotation;
		var d = p - Camera.Main.WorldPosition;
		// listener space for the player's mixer: x right, y up, z ahead (it pans by x / distance)
		Glsl.sgSound( Pick( e, seed ), new Vector3( d.Dot( rot.Right ), d.Dot( rot.Up ), d.Dot( rot.Forward ) ), g, pitch * Pitch( e, seed ) );
	}
	public static void At( int e, uint seed, Vector3 p, float volume ) => At( e, seed, p, volume, 1, Range );
	public static void At( int e, uint seed, Vector3 p, float volume, float pitch ) => At( e, seed, p, volume, pitch, Range );

	/// <summary>Segment k of a loop's Seg pool (2D), in order. Call when Time.Now passes your next time, then add SegPeriod / pitch.</summary>
	public static void Seg2D( int e, int k, float volume, float pitch )
	{
		if ( volume < Audible ) return;
		Sound.Play2D( Variation( e, k % Count( e ) ), Master * volume, pitch );
	}
	/// <summary>Segment k of a positional loop's Seg pool at world point p.</summary>
	public static void SegAt( int e, int k, Vector3 p, float volume, float pitch, float range )
	{
		float g = Master * volume * Falloff( p, range );
		if ( g < Audible ) return;
		var rot = Camera.Main.WorldRotation;
		var d = p - Camera.Main.WorldPosition;
		Glsl.sgSound( Variation( e, k % Count( e ) ), new Vector3( d.Dot( rot.Right ), d.Dot( rot.Up ), d.Dot( rot.Forward ) ), g, pitch );
	}
}
`;
fs.mkdirSync(path.join(proj, "Code"), { recursive: true });
fs.writeFileSync(path.join(proj, "Code/Sfx.gs"), gs);
fs.writeFileSync(path.join(proj, "sounds/sfx/project-sounds.txt"), sounds.map(x => `        "${x}"`).join(",\n") + "\n");
console.log(`${sounds.length} sound entries (${sounds.length - listed.length} new: append them to project.json), ${consts.filter(c => c.includes("const int")).length} constants, ${lists} variant lists -> ${proj}/Code/Sfx.gs`);
