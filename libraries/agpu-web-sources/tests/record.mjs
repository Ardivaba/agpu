// Records the fixtures of the tests from the real site: node tests/record.mjs   (needs the network; a few seconds)
//
// It runs the same calls the tests make, through the plugin's own polite Http, and keeps every answer in
// tests/fixtures. The three asset lists are cut down to a handful of assets each (the full lists are megabytes);
// everything else is kept as it came. All of it is Poly Haven's CC0 content and API output: see fixtures/LICENSE.md.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Http } from "../Editor/node/web-sources/http.ts";
import { PolyHaven } from "../Editor/node/web-sources/polyhaven.ts";
import { FIXTURES, recordingFetch } from "./fixture-fetch.mjs";

const KEEP = { models: ["CheeseBox_01"], textures: [], hdris: [] };
const COUNT = { models: 8, textures: 6, hdris: 4 };

function trim(url, bytes) {
  const kind = /assets\?t=(\w+)$/.exec(url)?.[1];
  if (!kind) return bytes;
  const all = JSON.parse(bytes.toString("utf8"));
  const ids = [...KEEP[kind], ...Object.keys(all).filter((id) => !KEEP[kind].includes(id))].slice(0, COUNT[kind]);
  return Buffer.from(JSON.stringify(Object.fromEntries(ids.map((id) => [id, all[id]]))));
}

fs.rmSync(FIXTURES, { recursive: true, force: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), "agpu-web-record-"));
const source = new PolyHaven((cache) => new Http(cache, recordingFetch(trim)));
const { handle } = await source.open({ location: "https://polyhaven.com", options: {}, cache: path.join(work, "cache") });
const textures = source.list({ handle, path: "", query: "", types: ["texture"] });
await source.describe({ handle, id: "models/CheeseBox_01" });
await source.thumbnail({ handle, id: "models/CheeseBox_01", size: 256, into: path.join(work, "thumbs") });
await source.fetch({ handle, ids: ["models/CheeseBox_01"], into: path.join(work, "raw") });
// one texture and one HDRI: their file tables (describe), not their megabytes
const everything = source.list({ handle, path: "", query: "a" }).items;
const texture = everything.find((i) => i.id.startsWith("textures/"));
const hdri = everything.find((i) => i.id.startsWith("hdris/"));
console.log(await source.describe({ handle, id: texture.id }), await source.describe({ handle, id: hdri.id }));
fs.writeFileSync(path.join(FIXTURES, "LICENSE.md"),
  "# Fixtures\n\nRecorded from https://api.polyhaven.com, https://cdn.polyhaven.com and https://dl.polyhaven.org by `tests/record.mjs`.\n" +
  "Poly Haven's assets (here: the model CheeseBox_01 at 1k with its textures, and thumbnails) are CC0 1.0\n" +
  "(https://polyhaven.com/license). The asset lists are cut down to a few assets each; nothing else is changed.\n");
fs.rmSync(work, { recursive: true, force: true });
console.log("recorded", fs.readdirSync(FIXTURES).length, "files into", FIXTURES);
