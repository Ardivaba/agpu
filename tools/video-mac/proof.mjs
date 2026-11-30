// The unison proof of a take: every peer's per-tick state hash (rollback's SGPU_ROLLBACK_LOG) against the host's,
// for the live session and for each platform's replay. Writes <take>/proof.txt and proof.json.
//
//   node tools/video-mac/proof.mjs <take dir>
import fs from "node:fs";
import path from "node:path";

const TAKE = path.resolve(process.argv[2]);
function read(file) {
	const m = new Map();
	if (!fs.existsSync(file)) return null;
	for (const line of fs.readFileSync(file, "utf8").split("\n")) {
		const f = line.trim().split(/\s+/);
		if (f.length < 2 || !/^\d+$/.test(f[0])) continue;
		m.set(+f[0], { hash: f[1], inputs: f.slice(2).join(" ") });
	}
	return m;
}
const host = read(path.join(TAKE, "host-rollback.log"));
if (!host) { console.error("no host-rollback.log in " + TAKE); process.exit(1); }
const peers = {
	"live mac": "mac/rollback.log", "live web": "web/rollback.log", "live android": "android/rollback.log", "live ios": "ios/rollback.log",
	"replay mac": "replay-mac/rollback.log", "replay web": "replay-web/rollback.log", "replay android": "replay-android/android/rollback.log", "replay ios": "replay-ios/ios/rollback.log",
};
const out = [`host (editor): ${host.size} ticks ${Math.min(...host.keys())}..${Math.max(...host.keys())}`], json = { host: host.size, peers: {} };
for (const [name, rel] of Object.entries(peers)) {
	const p = read(path.join(TAKE, rel));
	if (!p) continue;
	let both = 0, same = 0, sameIn = 0, first = null, unhashed = 0;
	const ZERO = /^0+$/;
	for (const [t, v] of p) { const h = host.get(t); if (!h) continue; if (ZERO.test(h.hash) || ZERO.test(v.hash)) { unhashed++; continue; } both++; if (h.hash === v.hash) same++; else if (first == null) first = t; if (h.inputs === v.inputs) sameIn++; }
	const span = p.size ? `${Math.min(...p.keys())}..${Math.max(...p.keys())}` : "-";
	out.push(`${name.padEnd(15)} ticks ${span.padEnd(12)} common ${String(both).padStart(6)}  equal hashes ${String(same).padStart(6)} (${both ? (100 * same / both).toFixed(2) : 0} %)  equal inputs ${sameIn}${unhashed ? `  (${unhashed} ticks not hashed on one side, left out)` : ""}${first != null ? `  first difference at tick ${first}` : ""}`);
	json.peers[name] = { unhashed, ticks: p.size, common: both, equal: same, equalInputs: sameIn, firstDiff: first };
}
fs.writeFileSync(path.join(TAKE, "proof.txt"), out.join("\n") + "\n");
fs.writeFileSync(path.join(TAKE, "proof.json"), JSON.stringify(json, null, 1));
console.log(out.join("\n"));
