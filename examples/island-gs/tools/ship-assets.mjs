#!/usr/bin/env node
// Keep the owner's existing Ringgate fighter data unchanged; no external download or rebake is needed.
// node examples/island-gs/tools/ship-assets.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const island = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.resolve(island, "../ringgate/Assets/ringdata/ships.bin");
const target = path.join(island, "models/ship/ships.bin");
const data = fs.readFileSync(source);
const width = data.readInt32LE(0);
const height = data.readInt32LE(4);
if (width !== 2048 || data.length !== 8 + width * height * 16)
  throw new Error("Unexpected Ringgate ship data format.");
const texel = (index, channel) => data.readFloatLE(8 + index * 16 + channel * 4);
const count = texel(0, 0);
if (count < 3) throw new Error("Fighter, cockpit and joystick meshes must all be present.");
for (let mesh = 0; mesh < 3; mesh++) {
  const base = Math.round(texel(0, mesh + 1));
  const nodes = texel(base, 0);
  const triangleOffset = texel(base, 1);
  const radius = texel(base, 2);
  if (!(base > 0 && nodes > 0 && triangleOffset > nodes * 2 && radius > 0 && radius < 10))
    throw new Error(`Invalid mesh ${mesh} header.`);
}
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.copyFileSync(source, target);
const sha256 = crypto.createHash("sha256").update(data).digest("hex");
fs.writeFileSync(path.join(path.dirname(target), "provenance.json"), JSON.stringify({
  source: "examples/ringgate/Assets/ringdata/ships.bin",
  originalBake: "../shaders/Showcase/wormhole/ships.json and bakemesh.js",
  models: ["SM_Ship_Fighter_03", "SM_Veh_POV_Cockpit_01", "SM_Veh_POV_Cockpit_Frame_02"],
  license: "Synty POLYGON Sci-Fi Space, existing project owner's licensed asset; not a new redistribution grant.",
  sha256, bytes: data.length, width, height
}, null, 2) + "\n");
console.log(`Prepared original Ringgate ship: ${target} (${data.length} bytes, SHA256 ${sha256}).`);
