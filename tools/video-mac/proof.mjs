// The proof of a take: every peer's per-tick state hash (rollback's SGPU_ROLLBACK_LOG) against the host's, for the live
// session and for each platform's replay. Writes <take>/proof.txt and proof.json.
//
//   node tools/video-mac/proof.mjs <take dir> --need "live mac,live web"      exit 0 only when proven
//   node tools/video-mac/proof.mjs --selftest                                 made-up logs, no game
//
// Log lines: "tick hash flags:w0,w1 ..." (flags and words are HEX), "R ..." roster, "N ..." room (skipped as ticks).
// proven          a match ran (the host's Begin), the build is recorded, every needed peer has >= 95 % of the match's
//                 ticks, all hashes non-zero and equal, and the host's seat and each needed live peer's seat changed its
//                 MOVES (low 5 bits of word 0) at least 20 times in the match. Autopilot is one constant bit: not a test.
// rollbackProven  also: every needed live peer reports resim_ticks > 0 (SGPU_ROLLBACK_REPORT). Only then may the film
//                 say anything about prediction or rollback. A replay never proves that.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ZERO = /^0+$/, MIN_CHANGES = 20;
const PEERS = {
	"live mac": ["mac/rollback.log", "MAC", "mac/player.log"], "live web": ["web/rollback.log", "WEB", "web/console.txt"],
	"live android": ["android/rollback.log", "ANDROID", "android/logcat.txt"], "live ios": ["ios/rollback.log", "IPHONE", "ios/app.out"],
	"replay mac": ["replay-mac/rollback.log"], "replay web": ["replay-web/rollback.log"], "replay android": ["replay-android/android/rollback.log"], "replay ios": ["replay-ios/ios/rollback.log"],
};
const text = f => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };
function read(file) {
	const t = text(file); if (t == null || !/^SGRB-LOG /m.test(t)) return null;   // an error message saved as a file is not a log
	const ticks = new Map(), seats = {}; let predicted = 0;
	for (const line of t.split("\n")) {
		const r = /^R \d+ (\d+) 1 \d+ \d+ \d+ (.+)$/.exec(line); if (r) seats[r[2].trim()] = +r[1];
		const m = /^(\d+) ([0-9a-f]{16})((?: [0-9a-f]+:[0-9a-f,]+)*)\s*$/.exec(line);
		if (m && m[3].trim().split(" ").some(s => parseInt(s, 16) & 2)) { predicted++; ticks.delete(+m[1]); continue; }   // a predicted line is not a confirmed tick
		if (m) ticks.set(+m[1], { hash: m[2], words: m[3].trim().split(" ").filter(Boolean).map(s => s.split(":")[1].split(",").map(w => parseInt(w, 16) >>> 0)) });
	}
	return { ticks, seats, predicted };
}
const report = f => { const all = [...(text(f) || "").matchAll(/SGPU_ROLLBACK (\{.*\})/g)]; if (!all.length) return null; try { const j = JSON.parse(all.at(-1)[1]); return { rollbacks: j.rollbacks ?? j.rollback?.rollbacks, resim: j.resim_ticks ?? j.rollback?.resim_ticks }; } catch { return null; } };

export function prove(TAKE, need) {
	const out = [], H = read(path.join(TAKE, "host-rollback.log"));
	if (!H || !H.ticks.size) return { proven: false, rollbackProven: false, why: "no host log", out: ["no host-rollback.log"], peers: {} };
	const host = H.ticks, order = [...host.keys()].sort((a, b) => a - b);
	const clock = JSON.parse(text(path.join(TAKE, "clock.json")) || "{}"), build = JSON.parse(text(path.join(TAKE, "build.json")) || "null");
	const hostIs = clock["host-launch"] ? "headless macOS player" : clock["editor-launch"] ? "editor" : "unknown";
	const begin = order.find(t => { const c = host.get(t).words[0]?.[1] ?? 0; return (c & 63) && ((c >>> 6) & 3) === 0; }) ?? null;
	const match = begin == null ? [] : order.filter(t => t >= begin);
	const changes = (host.get(order[0]).words || []).map((_, k) => match.reduce((n, t, i) => n + (i && (host.get(t).words[k]?.[0] & 31) !== (host.get(match[i - 1]).words[k]?.[0] & 31) ? 1 : 0), 0));
	const zeros = m => [...m.values()].filter(v => ZERO.test(v.hash)).length;
	out.push(`host (${hostIs}) ${path.join(TAKE, "host-rollback.log")}: ${host.size} ticks ${order[0]}..${order.at(-1)}, ${host.size - zeros(host)} non-zero hashes, ${zeros(host)} zero`);
	out.push(begin == null ? "NO MATCH: the host's Begin is not in this log" : `match from tick ${begin}: ${match.length} ticks; move changes per seat in it: ${changes.join(" ")}`);
	out.push(build ? `build ${JSON.stringify(build)}` : "BUILD NOT RECORDED");
	const peers = {}, hostReport = report(path.join(TAKE, "host.log")) || report(path.join(TAKE, "editor.log"));
	out.push(`host rollbacks: ${hostReport ? JSON.stringify(hostReport) : "not reported"}`);
	for (const [name, [rel, who, logFile]] of Object.entries(PEERS)) {
		const P = read(path.join(TAKE, rel)); if (!P) continue;
		let common = 0, equal = 0, unhashed = 0, mc = 0, me = 0, first = null, inDiff = [], mIn = 0;
		for (const [t, v] of P.ticks) {
			const h = host.get(t); if (!h) continue;
			if (JSON.stringify(h.words) !== JSON.stringify(v.words)) { inDiff.push(t); if (begin != null && t >= begin) mIn++; }
			if (ZERO.test(h.hash) || ZERO.test(v.hash)) { unhashed++; continue; }
			const same = h.hash === v.hash; common++; if (same) equal++; else first ??= t;
			if (begin != null && t >= begin) { mc++; if (same) me++; }
		}
		const seat = who ? H.seats[who] ?? null : null, rb = logFile ? report(path.join(TAKE, logFile)) : null;
		peers[name] = { inputsDiffer: inDiff.length, matchInputsDiffer: mIn, predictedLines: P.predicted, log: path.join(TAKE, rel), ticks: P.ticks.size, zero: zeros(P.ticks), unhashed, common, equal, firstDiff: first, matchCompared: mc, matchEqual: me, coverage: match.length ? mc / match.length : 0, seat, moveChanges: seat != null ? changes[seat] ?? 0 : null, rollback: rb };
		out.push(`${name}: ${path.join(TAKE, rel)}: ${P.ticks.size} ticks, ${P.ticks.size - zeros(P.ticks)} non-zero, ${P.predicted} predicted lines left out, ${common} compared, ${equal} equal, confirmed inputs differ on ${inDiff.length}${inDiff.length ? ` (first ${inDiff.slice(0, 3).join(" ")})` : ""}${first != null ? `, FIRST DIFFERENCE at ${first}` : ""}; match: ${me} equal of ${mc} compared, ${(100 * peers[name].coverage).toFixed(1)} % of it; seat ${seat ?? "?"}, move changes ${peers[name].moveChanges ?? "?"}; rollbacks ${rb ? JSON.stringify(rb) : "not reported"}`);
	}
	const problem = n => { const r = peers[n]; return !r ? `${n}: no log` : r.matchEqual !== r.matchCompared ? `${n}: hashes differ` : r.matchInputsDiffer ? `${n}: confirmed inputs differ` : r.coverage < 0.95 ? `${n}: coverage` : who(n) && !(r.moveChanges >= MIN_CHANGES) ? `${n}: moves hardly change` : null; };
	const who = n => PEERS[n]?.[1];
	const why = begin == null ? "no match" : !need.length ? "no peers named with --need" : !build ? "build not recorded" : !(changes[0] >= MIN_CHANGES) ? "host: moves hardly change" : need.map(problem).find(Boolean) || null;
	const live = need.filter(who), rollbackProven = !why && live.length > 0 && live.every(n => peers[n].rollback?.resim > 0);
	out.push(why ? `NOT PROVEN: ${why}` : `PROVEN for ${need.join(", ")}`, `rollback / prediction: ${rollbackProven ? "PROVEN" : "NOT PROVEN"}`);
	return { proven: !why, rollbackProven, why, need, hostIs, begin, matchTicks: match.length, moveChanges: changes, hostZero: zeros(host), hostReport, build, peers, out };
}

function selftest() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "proof-"));
	let bad = 0;
	const make = (name, o, reason, wantRb = false) => {   // reason: null = proven, else the exact refusal
		const d = path.join(root, name.replace(/\W+/g, "-")); fs.mkdirSync(path.join(d, "mac"), { recursive: true });
		const line = (t, h, mv, ctl, fl) => `${t} ${h} ${fl}:${(mv(t, 0) | 32).toString(16)},${ctl.toString(16)} ${fl}:${(mv(t, 1) | 32).toString(16)},0`;
		const L = [], C = ["SGRB-LOG 1 words=2 seats=2"], mv = o.moves || ((t, k) => (Math.floor(t / 3) + k) % 5), n = 400;
		L.push("SGRB-LOG 1 words=2 seats=2", "R 0 1 1 0 1 10 MAC");
		for (let t = 0; t < n; t++) { const h = o.zero ? "0".repeat(16) : (t + 1).toString(16).padStart(16, "0"), ctl = o.noMatch || t < 50 ? 0 : 0xabc10a0f; L.push(line(t, h, mv, ctl, t % 2 ? "1" : "5")); if (t % (o.skip || 1) === 0) C.push(line(t, o.diff === t ? "f".repeat(16) : h, o.inDiff === t ? (a, k) => mv(a, k) ^ 16 : mv, ctl, o.predicted ? "3" : "1")); }
		fs.writeFileSync(path.join(d, "host-rollback.log"), L.join("\n")); fs.writeFileSync(path.join(d, "mac/rollback.log"), C.join("\n"));
		if (!o.noBuild) fs.writeFileSync(path.join(d, "build.json"), "{}");
		if (o.rb != null) fs.writeFileSync(path.join(d, "mac/player.log"), `12:00:00.000 SGPU_ROLLBACK {"rollbacks":${o.rb},"resim_ticks":${o.rb * 3}}\n`);
		const r = prove(d, o.need || ["live mac"]), ok = r.why === reason && r.proven === (reason === null) && r.rollbackProven === wantRb; if (!ok) bad++;
		console.log(`${ok ? "ok  " : "FAIL"} ${name}: proven ${r.proven}, rollback ${r.rollbackProven} (${r.why || "-"})`);
	};
	make("good (hex Begin word abc10a0f)", {}, null);
	make("good with rollbacks", { rb: 7 }, null, true);
	make("report says no rollbacks", { rb: 0 }, null);
	make("no match", { noMatch: true }, "no match");
	make("autopilot: constant input, flags flip", { moves: () => 0 }, "host: moves hardly change");
	make("only the host moves", { moves: (t, k) => k ? 0 : Math.floor(t / 3) % 5 }, "live mac: moves hardly change");
	make("one hash differs", { diff: 300 }, "live mac: hashes differ");
	make("one confirmed input differs", { inDiff: 300 }, "live mac: confirmed inputs differ");
	make("zero hashes", { zero: true }, "live mac: coverage");
	make("half coverage", { skip: 2 }, "live mac: coverage");
	make("no build", { noBuild: true }, "build not recorded");
	make("client lines all predicted", { predicted: true }, "live mac: coverage");
	make("peer without a log", { need: ["live web"] }, "live web: no log");
	make("nothing named", { need: [] }, "no peers named with --need");
	fs.rmSync(root, { recursive: true, force: true });
	process.exit(bad ? 1 : 0);
}
if (process.argv.includes("--selftest")) selftest();
const TAKE = path.resolve(process.argv[2]), ni = process.argv.indexOf("--need");
const r = prove(TAKE, ni > 0 ? process.argv[ni + 1].split(",").map(s => s.trim()).filter(Boolean) : []);
const { out, ...json } = r;
fs.writeFileSync(path.join(TAKE, "proof.txt"), out.join("\n") + "\n");
fs.writeFileSync(path.join(TAKE, "proof.json"), JSON.stringify(json, null, 1));
console.log(out.join("\n"));
process.exit(r.proven ? 0 : 1);
