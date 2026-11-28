// rebuild-people.mjs — everything that follows from the people's sources, in order, in one go:
//   node examples/synty/tools/rebuild-people.mjs
//
//   1. synty-character.mjs --pack sidekick   the bodies, the rig, every clip (the citizen's, Synty's packs', Mixamo's:
//                                            tools/sidekick-clips.mjs lists them), Code/SyntyActs.gs, the faces
//   2. make-sounds.mjs                       footsteps, a thing picked up and put down, knocks (Code/SyntySounds.gs)
//      make-voices.mjs                       the lines (tools/voice-story.mjs), their mouths, Code/SyntyLines.gs
//   3. palm-city.mjs --scene-only            Palm City's scenes
//   4. palm-island: the shared code copied over, walker-kit.mjs, populate.mjs
// So a new animation is a line in sidekick-clips.mjs's ACTS and this; a new spoken line is a line in voice-story.mjs
// and this (with ELEVEN_KEY_FILE set, for the recording). What the game then does with either is Code's.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)), city = path.resolve(here, ".."), island = path.resolve(city, "..", "palm-island");
const run = (label, script, ...args) => { console.log(`\n== ${label}`); execFileSync(process.execPath, [script, ...args], { stdio: "inherit" }); };

run("the interface's sprites", path.join(here, "ui-kit.mjs"));
run("the people made of others", path.join(here, "sidekick-source.mjs"), "--derived");
run("the people", path.join(here, "synty-character.mjs"), "--pack", "sidekick");
run("the jukebox's records", path.join(here, "make-music.mjs"));
run("the small sounds", path.join(here, "make-sounds.mjs"));
run("the lines", path.join(here, "make-voices.mjs"));
// Palm City's scenes have no baked ground yet (Code/SyntyGround.gs reads the file all the same)
{ const { emptyNav } = await import("./bake-nav.mjs"); if (!fs.existsSync(path.join(city, "nav", "ground.bin"))) emptyNav(path.join(city, "nav", "ground.bin"), 160, 120); }
// (and no kitchen: SyntyKitchen reads its stations' file all the same)
if (!fs.existsSync(path.join(city, "nav", "kitchen-places.bin"))) { const head = Buffer.alloc(8); head.writeInt32LE(32, 0); head.writeInt32LE(1, 4); fs.writeFileSync(path.join(city, "nav", "kitchen-places.bin"), Buffer.concat([head, Buffer.alloc(32 * 16)])); }
run("Palm City's scenes", path.join(here, "palm-city.mjs"), "--scene-only");
// the code Palm Island shares with Palm City
const SHARED = ["RagdollSkin.gs", "ragdoll_skin.glsl", "RagdollPlay.gs", "Ragdoll.gs", "SyntyVoices.gs", "SyntyLines.gs", "SyntyActs.gs", "SyntyNav.gs", "SyntyHost.gs", "SyntyStroll.gs", "SyntyChat.gs", "SyntyGambler.gs", "SyntyGuard.gs", "SyntyRoamer.gs", "SyntyRoamCup.gs", "SyntyGround.gs", "SyntyVisit.gs", "SyntyCouple.gs", "SyntyHum.gs", "SyntyBlackjack.gs", "SyntyCard.gs", "SyntyPoker.gs", "SyntyPokerNight.gs", "SyntyPokerChips.gs", "SyntyStake.gs", "SyntyKit.gs", "SyntyEar.gs", "SyntyJukebox.gs", "SyntyMusic.gs", "SyntyCounter.gs", "SyntyWad.gs", "SyntyKitchen.gs", "SyntyProp.gs", "synty_prop.glsl", "SyntyShift.gs", "SyntySubtitles.gsx", "synty_text.glsl", "SyntyVoices.gs", "SyntySteps.gs", "SyntySounds.gs", "SyntyHud.gsx", "hud.css", "SyntyGun.gs", "SyntyGunModel.gs", "synty_muzzle.glsl", "SyntyShells.gs", "SyntyViewModel.gs", "SyntyInventory.gsx", "inventory.css"];
for (const file of SHARED) fs.copyFileSync(path.join(city, "Code", file), path.join(island, "Code", file));
console.log(`\n== Palm Island: ${SHARED.length} shared files copied`);
run("Palm Island's kit", path.join(island, "tools", "walker-kit.mjs"));
run("Palm Island's people", path.join(island, "tools", "populate.mjs"));
