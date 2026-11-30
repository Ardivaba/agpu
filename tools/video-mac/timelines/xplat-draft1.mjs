// Draft 1 of the cross-platform video: the hosting and joining beats only, from live take t5 (editor host + Mac).
// The match itself is not in it yet (the rollback session stalled after the join in every take so far).
import base from "./xplat.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const work = path.join(os.homedir(), "Desktop/vidwork/xplat");
const take = path.join(work, "takes/t5");
const pick = (dir, re) => path.join(take, dir, fs.readdirSync(path.join(take, dir)).find(f => re.test(f)));
// session time 0 = the editor's net.start (27 s after launch; its recorder started at 24 s)
const sources = { editor: { file: pick("editor", /\.mp4$/), start: 3.0 }, mac: { file: pick("mac", /\.mp4$/), start: -11.5 } };
const ANTON = "font-family:Anton;letter-spacing:.04em";
const chapter = text => `<div style="${ANTON};font-size:96px;color:#ffd34d;text-shadow:0 6px 40px rgba(0,0,0,.9)">${text}</div>`;
const label = text => `<div style="${ANTON};font-size:44px;color:#fff;text-shadow:0 3px 18px rgba(0,0,0,.8)">${text}</div>`;
const card = (big, small) => `<div style="width:2560px;height:1440px;display:flex;flex-direction:column;align-items:center;justify-content:center;background:radial-gradient(ellipse at 50% 45%,#262c3a,#08090d 70%)">
  <div style="${ANTON};font-size:260px;color:#fff;line-height:1">A&amp;GPU</div>
  <div style="font:600 64px Helvetica Neue,Arial;color:#ffd34d;margin-top:36px">${small}</div></div>`;
// the editor's window (2880x1800): the Game view + the Network panel
const EDITOR = [554, 140, 2326, 1308];
const lines = Object.fromEntries(base.lines.map(l => [l.id, l.text]));

export default {
	...base,
	work: path.join(work, "draft1"),
	sources,
	match: false,   // lobby only
	audioSource: "mac",
	shots: [
		{ id: "title", dur: 6, t: 0, audio: false, layout: () => [], bg: card("A&GPU", "everyone plays with everyone"), fadeIn: 0.3 },
		{ id: "host", chapter: "ONE CLICK", dur: 11, t: -2.5, audio: false, layout: () => [{ src: "editor", x: 0, y: 0, w: 2560, h: 1440, crop: EDITOR }],
			overlays: [{ html: chapter("ONE CLICK"), x: 100, y: 1220, w: 1400, h: 140, from: 0, to: 2 }] },
		{ id: "code", dur: 6.6, t: 8.5, audio: false, layout: () => [{ src: "editor", x: 0, y: 0, w: 2560, h: 1440, crop: EDITOR, zoom: { from: [0.3, 0.3, 1], to: [0.25, 0.25, 1.8] } }] },
		{ id: "join", chapter: "JOIN", dur: 9, t: 12, layout: () => [
			{ src: "editor", x: 80, y: 260, w: 1500, h: Math.round(1500 * 1308 / 2326), crop: EDITOR, frame: "mac", title: "A&GPU editor: hosting" },
			{ src: "mac", x: 1660, y: 420, w: 820, h: 461, frame: "mac", title: "Office Blast" } ],
			overlays: [{ html: chapter("JOIN"), x: 100, y: 60, w: 900, h: 140, from: 0, to: 2 }, { html: label("EDITOR · HOST"), x: 80, y: 190, w: 900, h: 60 }, { html: label("MAC"), x: 1660, y: 350, w: 600, h: 60 }] },
		{ id: "end", dur: 4.5, t: 0, audio: false, layout: () => [], bg: card("A&GPU", "match footage: next draft"), fadeOut: 0.8 },
	],
	lines: [
		{ id: "thesis", shot: "title", at: 0.5, text: lines.thesis },
		{ id: "host", shot: "host", at: 0.4, text: lines.host },
		{ id: "loop", shot: "code", at: 0.2, text: lines.loop },
		{ id: "mac", shot: "join", at: 2.2, text: lines.mac },
		{ id: "end", shot: "end", at: 0.6, text: lines.end },
	],
	sfx: [
		{ name: "whoosh", prompt: "short soft cinematic whoosh transition, airy, clean, no music", duration: 1, at: ["host", 0], gain: 0.35 },
		{ name: "whoosh2", prompt: "short soft cinematic whoosh transition, airy, clean, no music", duration: 1, at: ["join", 0], gain: 0.35 },
		{ name: "hit", prompt: "deep soft cinematic boom impact, short, clean", duration: 1.5, at: ["title", 0.05], gain: 0.4 },
	],
};
