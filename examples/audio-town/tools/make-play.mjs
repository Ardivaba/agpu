// The visitor's tables for examples/audio-town: reads tools/places.json (written by tools/make-scene.mjs) and
// project.json's acoustic materials, and writes Code/Places.gs (the places, their boxes, signs, spots, what to listen
// for, door and switch labels, the step kind of every acoustic material) and Code/Route.gs (the guided tour: camera
// keys and what happens when, from the STOPS table below).
//
//   node examples/audio-town/tools/make-play.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const IN = 1 / 0.0254;
const sb = ([x, y, z]) => [-z * IN, -x * IN, y * IN];                   // scene metres -> s&box inches
const yawOf = (dx, dz) => Math.atan2(-dx, -dz) * 180 / Math.PI;         // s&box yaw of a scene-space direction
const P = JSON.parse(fs.readFileSync(path.join(HERE, "places.json"), "utf8"));
const project = JSON.parse(fs.readFileSync(path.join(ROOT, "project.json"), "utf8"));

// ------------------------------------------------------------------ acoustic materials: built-ins, then the project's
const BUILTIN = ["generic", "concrete", "brick", "stone", "plaster", "wood", "glass", "metal", "carpet", "curtain", "tile",
	"grass", "dirt", "water", "foliage", "asphalt", "fabric", "foam", "gravel", "snow", "sand", "open"];
const MATS = [...BUILTIN, ...Object.keys(project.sgpu?.audio?.materials || {}).filter(n => !BUILTIN.includes(n))];
const mat = n => { if (typeof n === "number") return n; const i = MATS.indexOf(n); if (i < 0) throw new Error(`unknown acoustic material ${n}`); return i; };
// step / bounce kinds (Town.Kind): 0 hard, 1 wood, 2 soft, 3 tile, 4 metal, 5 grass, 6 gravel, 7 dirt; by name
const KINDS = [[/wood|plank|timber|board|door|pallet|log/, 1], [/carpet|curtain|fabric|foam|snow|rug|cloth|bed/, 2], [/tile|glass|pane|ceramic/, 3],
	[/metal|steel|iron|tin|container|grate|roof|corrugat/, 4], [/grass|foliage|meadow/, 5], [/gravel|pebble/, 6], [/dirt|sand|water|mud|earth|soil/, 7]];
const kindOf = n => { for (const [re, k] of KINDS) if (re.test(n)) return k; return 0; };

// ------------------------------------------------------------------ places
const places = P.places;
const R = Object.fromEntries(places.map((p, i) => [p.key, { ...p, index: i }]));
const outdoors = places.length - 1;
const boxes = [];
places.forEach((p, i) => { for (const b of p.boxes || []) boxes.push({ room: i, b }); });
const bmin = [], bmax = [];
for (const { b } of boxes) {
	const a = sb([b[0], b[1], b[2]]), c = sb([b[3], b[4], b[5]]);
	bmin.push(...a.map((v, i) => Math.min(v, c[i]))); bmax.push(...a.map((v, i) => Math.max(v, c[i])));
}
const lookYaw = l => l ? yawOf(l[0], l[1]) : 0;
const doorLabels = [], switchLabels = [];
for (const d of P.doors || []) doorLabels[d.index] = d.label || `the ${d.name.toLowerCase()}`;
for (const s of P.switches || []) switchLabels[s.index] = s.label || `the ${s.name.toLowerCase()}`;
const fill = a => { for (let i = 0; i < a.length; i++) if (a[i] === undefined) a[i] = "the door"; return a.length ? a : ["nothing"]; };
const finishLooks = P.finishLooks || [0, 0, 0, 0, 0];
const D = name => { const d = (P.doors || []).find(d => d.name === name); if (!d) throw new Error(`no door ${name}`); return d.index; };
const S = name => { const s = (P.switches || []).find(s => s.name === name); if (!s) throw new Error(`no switch ${name}`); return s.index; };

// ------------------------------------------------------------------ the guided tour
// Stops in order: where to stand (feet, scene metres), where to look ([dx, dy, dz]), how fast to walk there (m/s),
// how long to stay, and what happens there (seconds after arriving; negative: while walking up). Captions tell the
// story of what is heard: [t, "say", "Title", "what you are hearing", seconds].
const EYE = 1.63;
const EV = { clap: 1, shout: 2, whistle: 3, door: 4, switch: 5, cycle: 6, off: 7, on: 8, ball: 9, quality: 11, say: 12, open: 13, close: 14 };
const STOPS = (await import(path.join(HERE, "tour.mjs"))).default({ R, D, S, P });
const tourKeys = [], tourEvents = [], captions = [];
{
	let t = 0, prev = null;
	for (const s of STOPS) {
		const feet = s.at, eye = [feet[0], feet[1] + EYE, feet[2]];
		const l = s.look, yaw = yawOf(l[0], l[2]), pitch = -Math.atan2(l[1], Math.hypot(l[0], l[2])) * 180 / Math.PI;
		if (prev) t += Math.hypot(eye[0] - prev[0], eye[1] - prev[1], eye[2] - prev[2]) / (s.speed || 1.4);
		const arrive = t;
		tourKeys.push({ t, eye, yaw, pitch });
		if (s.stay > 0) { t += s.stay; tourKeys.push({ t, eye, yaw, pitch }); }
		for (const [dt, kind, a, b, c] of s.events || []) {
			let arg = a ?? 0;
			if (kind === "say") { captions.push({ title: a, line: b || "", seconds: c || 6 }); arg = captions.length - 1; }
			if (EV[kind] === undefined) throw new Error(`unknown tour event ${kind}`);
			tourEvents.push({ t: Math.max(0, arrive + dt), kind: EV[kind], arg });
		}
		prev = eye;
	}
	tourEvents.push({ t: t + 0.5, kind: 0, arg: 0 });   // the end
	tourEvents.sort((a, b) => a.t - b.t);
	// door commands share one slot a tick: keep them two ticks apart
	for (let i = 1; i < tourEvents.length; i++) {
		const e = tourEvents[i], d = [4, 13, 14];
		if (!d.includes(e.kind)) continue;
		for (let j = i - 1; j >= 0; j--) if (d.includes(tourEvents[j].kind)) { if (e.t - tourEvents[j].t < 0.034) e.t = tourEvents[j].t + 0.034; break; }
	}
	if (!tourKeys.length) tourKeys.push({ t: 0, eye: [0, EYE, 0], yaw: 0, pitch: 0 });
	if (!captions.length) captions.push({ title: "", line: "", seconds: 0.01 });
}
const TOUR_SECONDS = tourKeys[tourKeys.length - 1].t + 0.5;
const WALK_FAST = 2.5;
let played = 0.5;
for (let i = 1; i < tourKeys.length; i++) { const a = tourKeys[i - 1], b = tourKeys[i], moving = Math.hypot(b.eye[0] - a.eye[0], b.eye[1] - a.eye[1], b.eye[2] - a.eye[2]) * 39.37 > 40; played += (b.t - a.t) / (moving ? WALK_FAST : 1); }

// ------------------------------------------------------------------ write
const f = v => { const s = (Math.round(v * 100) / 100).toString(); return (s.includes(".") || s.includes("e") ? s : s + ".0") + "f"; };
const fl = a => a.length ? a.map(f).join(", ") : "0.0f";
const il = a => a.length ? a.join(", ") : "0";
const str = s => JSON.stringify(s);
const sl = a => a.map(str).join(", ");
const v3 = p => sb(p);

const placesGs = `// Generated by tools/make-play.mjs from tools/places.json. Do not edit: change the places there (tools/make-scene.mjs) and run it again.

/// <summary>The places of the town (innermost first; the last is the open country round everything), their boxes for
/// finding which one a point is in, what to listen for, the signs, the spots [ and ] jump to, the labels of the doors
/// and switches, and the step kind of every acoustic material.</summary>
public static class Places
{
	public const int Rooms = ${places.length};
	public const int Outdoors = ${outdoors};
	public static readonly string[] Name = { ${sl(places.map(p => p.name))} };
	public static readonly string[] Listen = { ${places.map(p => str(p.listen || "")).join(",\n\t\t")} };
	public static readonly string[] Size = { ${sl(places.map(p => p.size || ""))} };
	public static readonly string[] Made = { ${sl(places.map(p => p.made || p.main || ""))} };
	/// <summary>Acoustic material indices: the main surfaces and the floor.</summary>
	public static readonly int[] Main = { ${il(places.map(p => mat(p.main || "generic")))} };
	public static readonly int[] Floor = { ${il(places.map(p => mat(p.floor || p.main || "generic")))} };
	public static readonly int[] Cyclable = { ${il(places.map(p => p.cyclable ? 1 : 0))} };
	public static readonly int[] Outdoor = { ${il(places.map(p => p.outdoor ? 1 : 0))} };
	public static readonly int[] HasSign = { ${il(places.map(p => p.sign && p.hasSign !== 0 ? 1 : 0))} };

	public const int Boxes = ${boxes.length};
	public static readonly int[] BoxRoom = { ${il(boxes.map(b => b.room))} };
	public static readonly float[] BoxMin = { ${fl(bmin)} };
	public static readonly float[] BoxMax = { ${fl(bmax)} };

	/// <summary>Where [ and ] put you (feet, inches) and which way you face; the signs.</summary>
	public static readonly float[] Spot = { ${fl(places.flatMap(p => v3(p.spot || [0, 0, 0])))} };
	public static readonly float[] SpotYaw = { ${fl(places.map(p => lookYaw(p.look)))} };
	public static readonly float[] Sign = { ${fl(places.flatMap(p => v3(p.sign || [0, -100, 0])))} };
	public static readonly float[] SignYaw = { ${fl(places.map(p => lookYaw(p.signLook)))} };

	/// <summary>M: what a re-finishable place becomes (0 = as built), as acoustic and scene render material indices.</summary>
	public const int Cycles = 6;
	public static readonly string[] CycleName = { "as built", "concrete", "wood", "carpet", "glass", "metal" };
	public static readonly int[] CycleAcoustic = { -1, ${["concrete", "wood", "carpet", "glass", "metal"].map(mat).join(", ")} };
	public static readonly int[] CycleLook = { -1, ${finishLooks.join(", ")} };

	public const int Materials = ${MATS.length};
	public static readonly string[] MaterialName = { ${sl(MATS)} };
	public static readonly int[] MaterialKind = { ${il(MATS.map(kindOf))} };

	public static readonly string[] DoorLabel = { ${sl(fill(doorLabels))} };
	public static readonly string[] SwitchLabel = { ${sl(fill(switchLabels))} };

	/// <summary>The place a point (inches) is in: the first box that holds it, else the open country.</summary>
	public static int RoomAt( Vector3 p )
	{
		for ( int i = 0; i < Boxes; i++ )
		{
			if ( p.x >= BoxMin[i * 3] && p.x <= BoxMax[i * 3] && p.y >= BoxMin[i * 3 + 1] && p.y <= BoxMax[i * 3 + 1]
				&& p.z >= BoxMin[i * 3 + 2] && p.z <= BoxMax[i * 3 + 2] ) return BoxRoom[i];
		}
		return Outdoors;
	}
}
`;
const routeGs = `// Generated by tools/make-play.mjs from tools/tour.mjs. Do not edit: change the stops there and run it again.

/// <summary>The guided tour: camera keys (eye, inches; yaw, pitch) at times, what happens when, and the captions.</summary>
public static class Route
{
	public const float TourSeconds = ${f(TOUR_SECONDS)};
	public const int Keys = ${tourKeys.length};
	public static readonly float[] KeyTime = { ${fl(tourKeys.map(k => k.t))} };
	public static readonly float[] KeyEye = { ${fl(tourKeys.flatMap(k => sb(k.eye)))} };
	public static readonly float[] KeyYaw = { ${fl(tourKeys.map(k => k.yaw))} };
	public static readonly float[] KeyPitch = { ${fl(tourKeys.map(k => k.pitch))} };
	public const int Events = ${tourEvents.length};
	public static readonly float[] EventTime = { ${fl(tourEvents.map(e => e.t))} };
	public static readonly int[] EventKind = { ${il(tourEvents.map(e => e.kind))} };
	public static readonly int[] EventArg = { ${il(tourEvents.map(e => e.arg))} };
	public const int Clap = 1, Shout = 2, Whistle = 3, Door = 4, Switch = 5, Cycle = 6, Off = 7, On = 8, Throw = 9, Quality = 11, Caption = 12, Open = 13, Close = 14;
	public static readonly string[] CaptionTitle = { ${sl(captions.map(c => c.title))} };
	public static readonly string[] CaptionLine = { ${captions.map(c => str(c.line)).join(",\n\t\t")} };
	public static readonly float[] CaptionSeconds = { ${fl(captions.map(c => c.seconds))} };
}
`;
fs.writeFileSync(path.join(ROOT, "Code", "Places.gs"), placesGs);
fs.writeFileSync(path.join(ROOT, "Code", "Route.gs"), routeGs);
// the tour's frame count at 60 fps, for recordings
console.log(`places: ${places.length} (${boxes.length} boxes), ${MATS.length} materials, ${doorLabels.length} doors, ${switchLabels.length} switches; tour ${TOUR_SECONDS.toFixed(1)} s laid out, ~${played.toFixed(0)} s played (${Math.ceil(played * 60)} frames), ${tourKeys.length} keys, ${tourEvents.length} events, ${captions.length} captions`);
