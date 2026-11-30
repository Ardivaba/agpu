// "A&GPU cross-platform multiplayer" (DRAFT script). HONESTY: every device here runs on ONE Mac (Android = emulator,
// iPhone = simulator): never say "different machines". Match views are replays of a real networked match filmed one
// platform at a time: never caption or narrate them as recorded live together. As of 30 Nov no session had played a
// match. Lines not yet earned by a checked session: cold, phones, unison, proof, mean, rollback, leave, winner. Footage: <work>/takes/<take> (tools/video-mac/session.mjs), lined up by
// tools/video-mac/sync.mjs (<take>/sync.json). Render: node tools/video-mac/compose.mjs <this file> [--draft].
//
// Times: `t` of a shot is SESSION time (seconds after the editor's net.start); the shot shows every view at that same
// moment of the match. Beats (the `at` of each shot) come from <take>/beats.json, written after looking at the take.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const work = path.join(os.homedir(), "Desktop/vidwork/xplat");
const take = path.join(work, "takes", process.env.XPLAT_TAKE || "take1");
const sync = fs.existsSync(path.join(take, "sync.json")) ? JSON.parse(fs.readFileSync(path.join(take, "sync.json"), "utf8")) : {};
const beats = fs.existsSync(path.join(take, "beats.json")) ? JSON.parse(fs.readFileSync(path.join(take, "beats.json"), "utf8")) : {};
const room = fs.existsSync(path.join(take, "room.json")) ? JSON.parse(fs.readFileSync(path.join(take, "room.json"), "utf8")) : { code: "AAPD" };
const sources = Object.fromEntries(Object.entries(sync).map(([k, v]) => [k, { file: v.file, start: v.start, size: k === "editor" ? undefined : undefined }]));
const B = k => beats[k] ?? 0;

// ---- looks
const ANTON = "font-family:Anton;letter-spacing:.04em";
const label = (text, sub = "") => `<div style="${ANTON};font-size:44px;color:#fff;text-shadow:0 3px 18px rgba(0,0,0,.8)">${text}${sub ? `<span style="font:600 26px Helvetica Neue,Arial;color:#ffd34d;margin-left:16px;letter-spacing:.02em">${sub}</span>` : ""}</div>`;
const chapter = text => `<div style="${ANTON};font-size:96px;color:#ffd34d;text-shadow:0 6px 40px rgba(0,0,0,.9)">${text}</div>`;
const pill = (text, color = "#ffd34d") => `<div style="display:inline-block;padding:10px 26px;border-radius:40px;background:rgba(10,12,18,.82);border:3px solid ${color};font:700 34px Helvetica Neue,Arial;color:#fff;letter-spacing:.02em">${text}</div>`;
const card = (big, small) => `<div style="width:2560px;height:1440px;display:flex;flex-direction:column;align-items:center;justify-content:center;background:radial-gradient(ellipse at 50% 45%,#262c3a,#08090d 70%)">
  <div style="${ANTON};font-size:260px;color:#fff;line-height:1">${big}</div>
  <div style="font:600 64px Helvetica Neue,Arial;color:#ffd34d;margin-top:36px;letter-spacing:.02em">${small}</div></div>`;

// ---- layouts (timeline pixels, 2560x1440). The editor's recording is cropped to its Game view (+ panel) by EDITOR_CROP.
const EDITOR_CROP = beats.editorCrop || null;    // [x, y, w, h] in the editor recording's pixels
const GAME_CROP = beats.gameCrop || null;        // just the Game view's picture
const url = `${beats.lanIp || "192.168.1.163"}:${beats.webPort || 8090}/index.html?join=${room.code}`;
const phoneH = 1240, aW = Math.round(phoneH * 1080 / 2400), iW = Math.round(phoneH * 1206 / 2622);

// all five at once: phones on the flanks, the editor on top in the middle, Mac and Chrome under it
function five({ editorLabel = true } = {}) {
	return [
		{ src: "android", x: 110, y: 120, w: aW, h: phoneH, frame: "android-portrait" },
		{ src: "ios", x: 2560 - 110 - iW, y: 120, w: iW, h: phoneH, frame: "iphone-portrait" },
		{ src: "editor", x: 780, y: 100, w: 1000, h: Math.round(1000 * 9 / 16), crop: GAME_CROP, frame: "mac", title: "A&GPU editor: Office Blast (hosting)" },
		{ src: "mac", x: 780, y: 830, w: 480, h: 270, frame: "mac", title: "Office Blast" },
		{ src: "web", x: 1300, y: 830, w: 480, h: 270, frame: "browser", url },
	];
}
const fiveLabels = [
	{ html: label("ANDROID"), x: 110, y: 1380, w: 600, h: 60 },
	{ html: label("IPHONE"), x: 2560 - 110 - iW, y: 1380, w: 600, h: 60 },
	{ html: label("EDITOR", "host"), x: 780, y: 30, w: 1000, h: 60 },
	{ html: label("MAC"), x: 780, y: 1150, w: 480, h: 60 },
	{ html: label("CHROME"), x: 1300, y: 1150, w: 480, h: 60 },
];
const full = (src, extra = {}) => [{ src, x: 0, y: 0, w: 2560, h: 1440, ...extra }];

const T = {
	work,
	take,
	size: [2560, 1440],
	fps: 60,
	sources,
	audioSource: "mac",
	gameGain: 0.45,
	voice: { voice: "iP95p4xoKVk53GoZ742B", model: "eleven_v4", stability: 0.45, similarity: 0.75, takes: 3, gain: 1 },
	music: { prompt: "light playful modern electronic music bed for a party video game trailer, soft plucky synths, warm bass, gentle groove, no vocals, steady volume", gain: 0.16 },
	shots: [],
	lines: [
		{ id: "cold", text: "Five screens... and ONE match." },
		{ id: "thesis", text: "This is A and G P U. One game, played together from a Mac, a browser, and a phone." },
		{ id: "host", text: "I'm in the editor, building the game. One click on Multiplayer... and it's hosting." },
		{ id: "loop", text: "No server. No accounts. So how does a phone even find it? Hold that thought." },
		{ id: "mac", text: "The Mac joins with the room code." },
		{ id: "web", text: "Chrome just opens the link." },
		{ id: "phones", text: "Android... and the iPhone. That's everyone." },
		{ id: "unison", text: "Every screen runs the whole game by itself... and they land on the same result." },
		{ id: "proof", text: "Same moves in, same match out." },
		{ id: "mean", text: "Now let's be mean. I give the Android phone a terrible connection." },
		{ id: "rollback", text: "Its moves arrive late, so the game quietly rewinds a few frames and replays them. You never see it." },
		{ id: "leave", text: "And if someone has to go? [chuckles] A bot takes their seat. Nobody waits." },
		{ id: "peak", text: "Last two standing..." },
		{ id: "winner", text: "Five screens. One winner." },
		{ id: "answer", text: "Oh, and those four letters? They're the editor's address on your Wi-Fi. That's the whole trick." },
		{ id: "end", text: "A and G P U. Come play." },
	],
	sfx: [],
};

// the cut, once the take's beats are known
if (beats.ready) {
	T.shots = [
		{ id: "cold", dur: 6, t: B("coldBlast") - 2.5, layout: () => five(), overlays: [] },
		{ id: "title", dur: 3.4, t: 0, audio: false, layout: () => [], bg: card("A&GPU", "one game, played together"), fadeIn: 0.2 },
		{ id: "host", chapter: "ONE CLICK", dur: 9, t: B("hostClick") - 3, layout: () => full("editor", { crop: EDITOR_CROP }), overlays: [{ html: chapter("ONE CLICK"), x: 120, y: 80, w: 1400, h: 140, from: 0, to: 1.8 }] },
		{ id: "code", dur: 6, t: B("hostClick") + 6, layout: () => full("editor", { crop: EDITOR_CROP, zoom: { from: [0.75, 0.4, 1], to: [0.82, 0.38, 1.7] } }), overlays: [{ html: pill(`ROOM ${room.code}`), x: 1700, y: 1240, w: 700, h: 100, from: 1.2 }] },
		{ id: "joins", chapter: "JOIN", dur: 16, t: B("macJoin") - 1.5, layout: () => five(), overlays: [{ html: chapter("JOIN"), x: 120, y: 80, w: 800, h: 140, from: 0, to: 1.8 }, ...fiveLabels] },
		{ id: "unison", chapter: "IN SYNC", dur: 14, t: B("go") - 1, layout: () => five(), overlays: [{ html: chapter("IN SYNC"), x: 120, y: 80, w: 1000, h: 140, from: 0, to: 1.8 }, ...fiveLabels] },
		{ id: "lag", chapter: "BAD SIGNAL", dur: 13, t: B("lag") - 2, layout: () => [...five()], overlays: [{ html: chapter("BAD SIGNAL"), x: 120, y: 80, w: 1200, h: 140, from: 0, to: 1.8 }] },
		{ id: "leave", chapter: "LEFT", dur: 9, t: B("leave") - 2, layout: () => five(), overlays: [] },
		{ id: "peak", dur: 9, t: B("final") - 6, layout: () => five(), overlays: [] },
		{ id: "answer", dur: 7, t: B("final") + 3, layout: () => full("editor", { crop: EDITOR_CROP, zoom: { from: [0.8, 0.38, 1.6], to: [0.8, 0.38, 1.9] } }), overlays: [] },
		{ id: "end", dur: 4.5, t: 0, audio: false, layout: () => [], bg: card("A&GPU", "come play."), fadeOut: 0.8 },
	];
	T.lines = T.lines.map(l => ({ ...l, ...(beats.lines?.[l.id] || {}) }));
}
// before the cut exists: every line on a stub shot, 9 s apart (voice auditions, durations)
if (!T.shots.length) { T.shots = [{ id: "stub", dur: 9 * T.lines.length, t: 0, layout: () => [] }]; T.lines.forEach((l, i) => Object.assign(l, { shot: "stub", at: i * 9 })); }
export default T;
