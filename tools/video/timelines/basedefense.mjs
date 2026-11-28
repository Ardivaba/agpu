// Base Defense trailer: six takes of the real game, each played with human-shaped input (human.mjs), cut into one
// night-by-night story.
//
//   ELEVEN_KEY_FILE=... SGPU_GSC=C:/w/gsc-gsx/gsc.exe SGPU_COMPILE_O_BUDGET_MS=0 \
//     node tools/video/render.mjs tools/video/timelines/basedefense.mjs --out C:/Users/<you>/Desktop/BaseDefense_Draft1.mp4
//
// Where things are on a 1920x1080 screen: tabs Build 147,1011  Research 351,1011  Prestige 555,1011; Start Wave
// 1680,998; cell tiles from 135,880 every 142; squad tiles Pistol 1541,575 Rifle 1669,575; tree lanes 240,221 + 78 a
// lane, root node 790,318; three cards 626/960/1294,640, five cards 292/626/960/1294/1628,640.
import { human } from "./human.mjs";

const FPS = 30;
const PROJECT = "examples/basedefense";
const CACHE = ["--cache", "examples/basedefense/.sgpu/spirv"];
const base = { "Pointer.Show": true, "Menu.SkipTitle": true };

// the horde comes up from the lower right and piles onto the fence: where the gun is laid, second by second
const LANE = [[0, 1700, 820], [7.4, 1660, 810], [8.4, 1620, 795], [9.4, 1580, 780], [10.4, 1540, 770], [11.4, 1500, 755], [12.4, 1460, 740], [13.4, 1500, 745],
  [14.7, 1440, 725], [16, 1540, 770], [17.4, 1400, 735], [18.7, 1500, 745], [20, 1440, 725], [21.4, 1540, 770], [22.7, 1400, 735], [24, 1500, 745], [25.4, 1440, 725],
  [26.7, 1540, 770], [28, 1400, 735], [29.4, 1500, 745], [30.7, 1440, 725], [32, 1540, 770], [33.4, 1400, 735], [34.7, 1500, 745], [36, 1440, 725]];
const lane = (from, to) => LANE.filter(p => p[0] >= from && p[0] <= to).map(p => [p[0] - from, p[1], p[2]]);

// night one: two survivors, a storey, a lab, then the bell
const night = human(FPS, 11).start(1010, 610).wait(1.1)
  .move(1541, 575).click().wait(0.5).click().wait(0.7)
  .move(135, 880).click().wait(0.9)
  .move(277, 880).click().wait(1.0)
  .move(1680, 998, { slow: 1.15 }).wait(0.35).click();
const nightStart = night.frame;
night.wait(1.9).move(147, 1011).click().move(1560, 800, { slow: 1.3 }).wait(2.4);

// the first wave, from the bell to the card
const wave = human(FPS, 23).start(1380, 640).wait(0.7).move(1680, 998).wait(0.3).click();
const waveStart = wave.frame;
wave.move(1700, 820, { slow: 1.4 }).wait(3.5).fight(lane(5.5, 36));
const waveFought = wave.frame;
wave.until(waveStart + Math.round(37.2 * FPS)).move(640, 700, { slow: 1.2 }).wait(0.5).move(960, 660).wait(0.6).move(1294, 640).wait(0.9).click();

// research: open the tree, buy down the gun's lane, look at the walls
const lab = human(FPS, 37).start(1120, 560).wait(0.8).move(351, 1011).click().wait(0.7)
  .move(790, 318).click().wait(0.45).click().wait(0.5).click().wait(0.8)
  .move(240, 611).click().wait(0.7)
  .move(594, 458).click().wait(0.4).click().wait(0.9)
  .move(986, 458).click().wait(0.4).click().wait(1.0)
  .move(1700, 97).wait(0.3).click();

// night five: the boss wave
const boss = human(FPS, 53).start(1300, 600).wait(0.7).move(1680, 998).wait(0.3).click();
const bossStart = boss.frame;
boss.move(1700, 820, { slow: 1.4 }).wait(3.0).fight(lane(5, 24), { burst: [1.0, 1.8] });

// the end of a night, and what comes after it
const fallen = human(FPS, 71).start(700, 420).wait(2.6).move(960, 716, { slow: 1.3 });
const again = human(FPS, 83).start(1150, 600).wait(0.8).move(555, 1011).click().wait(0.8)
  .move(790, 318).click().wait(0.45).click().wait(0.5).click().wait(0.9)
  .move(250, 880, { slow: 1.2 }).wait(0.5).click().wait(1.6);

export const marks = { nightStart, waveStart, waveFought, bossStart };

export default {
  projectName: "Base Defense",
  fps: FPS,
  live: false,
  work: "C:/w/vid-basedefense",
  layout: { game: { x: 0, y: 0, w: 1920, h: 1080 } },
  before: 0,
  voice: { provider: "eleven", voice: "iP95p4xoKVk53GoZ742B", model: "eleven_v4", stability: 0.4, similarity: 0.75, takes: 3 },
  music: { prompt: "Dark tense minimal score for a night siege survival game trailer: low pulsing bass, distant slow war drum, sparse cold strings, building dread, no vocals, no melody on top, steady volume", seconds: 100, gain: 0.2 },
  sfx: {
    whoosh: { prompt: "short cinematic whoosh transition, deep and airy, clean, no music", seconds: 1.2 },
    hit: { prompt: "deep cinematic sub boom impact, short, clean", seconds: 1.5 },
  },
  sfxGain: 0.5,

  runs: {
    night: { project: PROJECT, frames: night.frame + 20, input: night.text(), args: CACHE, set: { ...base, "Stronghold.Preset": 2, "Game.StartScrap": 260 } },
    wave: { project: PROJECT, frames: wave.frame + 45, input: wave.text(), args: CACHE, set: { ...base, "Stronghold.Preset": 3, "Game.StartScrap": 600, "Game.TestTech": 2 } },
    lab: { project: PROJECT, frames: lab.frame + 25, input: lab.text(), args: CACHE, set: { ...base, "Stronghold.Preset": 1, "Game.StartScrap": 3000, "Game.TestTech": 1 } },
    boss: { project: PROJECT, frames: boss.frame + 20, input: boss.text(), args: CACHE, set: { ...base, "Stronghold.Preset": 3, "Game.StartScrap": 900, "Game.TestTech": 2, "Game.TestWave": 4 } },
    fallen: { project: PROJECT, frames: fallen.frame + 40, input: fallen.text(), args: CACHE, set: { ...base, "Stronghold.Preset": 3, "Game.TestPhase": 2, "Game.TestWave": 7 } },
    again: { project: PROJECT, frames: again.frame + 30, input: again.text(), args: CACHE, set: { ...base, "Stronghold.Preset": 1, "Game.StartScrap": 600, "Game.TestPoints": 12, "Game.TestWave": 31 } },
  },

  shots: [
    // cold open: the fence at night, the gun already talking
    { run: "boss", from: 385, to: 475, layout: "full", zoom: { x: 0.78, y: 0.68, scale: 1.7 },
      say: [{ at: 392, text: "[quietly] They come at night." }] },
    { run: "boss", from: 475, dur: 3.4, layout: "title", card: { title: "BASE DEFENSE", sub: "Hold the clearing until morning." },
      sfx: [{ t: 0, name: "hit", gain: 0.8 }], say: [{ t: 0.5, text: "[warm] This is Base Defense." }] },

    { run: "night", from: 14, to: 128, hold: 1.6, layout: "full", chapter: "Night one", chapterN: "01",
      say: [{ at: 40, text: "You start small. One tower. One machine gun." }] },
    { run: "night", from: 158, to: 262, layout: "full",
      say: [{ at: 202, text: "Hire some help. Add a storey." }] },
    { run: "night", from: 296, to: 400, layout: "full",
      say: [{ at: 324, text: "Then you ring the bell." }] },

    { run: "wave", from: 340, to: 470, hold: 1.6, layout: "full", chapter: "First wave", chapterN: "02",
      say: [{ at: 372, text: "Ten of them. [dry] Easy." }] },
    { run: "wave", from: 540, to: 705, layout: "full",
      say: [{ at: 548, text: "Every one you drop pays. Scrap goes straight back into the walls." }] },
    { run: "wave", from: 1112, to: 1335, layout: "full",
      say: [{ at: 1134, text: "Clear the night, and you get a choice." }, { at: 1214, text: "One card. [dry] Choose well." }] },

    { run: "lab", from: 62, to: 232, hold: 1.6, layout: "full", chapter: "Research", chapterN: "03",
      say: [{ at: 104, text: "Between nights, scrap buys research. Hotter rounds." }] },
    { run: "lab", from: 258, to: 452, layout: "full",
      say: [{ at: 300, text: "Thicker walls. Brighter lights. Whatever keeps them out." }] },

    { run: "boss", from: 60, to: 168, hold: 1.4, layout: "full", chapter: "Night five", chapterN: "04", dipIn: 14,
      say: [{ at: 96, text: "[quietly] And every fifth night... something bigger walks out of the trees." }] },
    { run: "boss", from: 205, to: 330, layout: "full" },
    { run: "boss", from: 560, to: 700, layout: "full", zoom: { x: 0.8, y: 0.66, scale: 1.6 },
      say: [{ at: 572, text: "[dry] Hold the fence." }] },

    { run: "fallen", from: 4, to: 142, layout: "full",
      say: [{ at: 30, text: "Some nights... the core falls." }] },

    { run: "again", from: 64, to: 206, hold: 1.4, layout: "full", chapter: "Again", chapterN: "05",
      say: [{ at: 112, text: "So you spend what the night taught you..." }] },
    { run: "again", from: 256, to: 350, layout: "full",
      say: [{ at: 268, text: "...and start again. Stronger." }] },

    { run: "again", from: 350, dur: 6.4, layout: "end",
      card: { title: "BASE DEFENSE", sub: "Hold the line.", sub2: "A night wave-defence game, built on A&GPU", foot: "examples/basedefense" },
      say: [{ t: 0.4, text: "Base Defense. The whole fight runs on the graphics card." }, { t: 4.8, text: "[dry] Good luck." }] },
  ],
};
