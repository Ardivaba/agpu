// Tests of the ambientCG source, offline: node --test tests/     (from libraries/agpu-web-sources; after `npm ci`
// in Editor/node/web-sources). The network is a fake `fetch` below: API pages shaped like the real API v2 answer
// (checked against ambientcg.com on 28 Nov) and zips made here, so no file of the site is in the repository.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { test } from "node:test";
import { Http, USER_AGENT } from "../Editor/node/web-sources/http.ts";
import { AmbientCG, LICENSE } from "../Editor/node/web-sources/ambientcg.ts";
import { SourceError } from "../Editor/node/web-sources/polyhaven.ts";
import { entries } from "../Editor/node/web-sources/zip.ts";

/** A .zip of {name: bytes}, deflated (the reader's other half, for the tests). */
function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const packed = zlib.deflateRawSync(data);
    const crc = zlib.crc32 ? zlib.crc32(data) : 0;
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc >>> 0, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc >>> 0, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a1d1d0b00000000049454e44ae426082", "hex");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const zips = {
  "Bricks076_1K-JPG.zip": makeZip({ "Bricks076_1K-JPG_Color.jpg": JPG, "Bricks076_1K-JPG_NormalGL.jpg": JPG, "Bricks076_1K-JPG_Roughness.jpg": JPG, "Bricks076.usda": Buffer.from("x") }),
  "Bricks076_2K-JPG.zip": makeZip({ "Bricks076_2K-JPG_Color.jpg": JPG }),
  "Sky001_1K.zip": makeZip({ "Sky001_1K.exr": Buffer.from("exr"), "Sky001_1K.hdr": Buffer.from("#?RADIANCE") }),
};
const download = (file) => ({ downloadLink: `https://ambientcg.com/get?file=${file}`, fileName: file, size: zips[file].length, filetype: "zip", attribute: file.replace(/^.*_|\.zip$/g, "") });
const assets = {
  Material: [
    { assetId: "Bricks076", displayName: "Bricks 076", displayCategory: "Bricks", dataType: "Material", tags: ["bricks", "wall", "red"], releaseDate: "2024-01-02 10:00:00",
      maps: ["color", "normal", "roughness"], previewImage: { "256-PNG": "https://acg-media.example/256-PNG/Bricks076.png" },
      downloadFolders: { default: { downloadFiletypeCategories: { zip: { downloads: [download("Bricks076_1K-JPG.zip"), download("Bricks076_2K-JPG.zip")] } } } } },
    { assetId: "Wood051", displayName: "Wood 051", displayCategory: "Wood", dataType: "Material", tags: ["wood", "planks"], releaseDate: "2023-05-06 10:00:00",
      downloadFolders: { default: { downloadFiletypeCategories: { zip: { downloads: [] } } } } },
  ],
  HDRI: [
    { assetId: "Sky001", displayName: "Sky 001", displayCategory: "Sky", dataType: "HDRI", releaseDate: "2022-01-01 00:00:00",
      downloadFolders: { default: { downloadFiletypeCategories: { zip: { downloads: [download("Sky001_1K.zip")] } } } } },
  ],
};

function fakeFetch(seen) {
  return async (url, init = {}) => {
    seen.push({ url, headers: init.headers ?? {} });
    const u = new URL(url);
    if (u.hostname === "ambientcg.com" && u.pathname === "/api/v2/full_json") {
      const list = assets[u.searchParams.get("type")] ?? [];
      const offset = Number(u.searchParams.get("offset") ?? 0);
      return new Response(JSON.stringify({ numberOfResults: list.length, foundAssets: list.slice(offset, offset + Number(u.searchParams.get("limit"))) }), { status: 200 });
    }
    if (u.hostname === "ambientcg.com" && u.pathname === "/get") return new Response(zips[u.searchParams.get("file")], { status: 200 });
    if (u.hostname === "acg-media.example") return new Response(PNG, { status: 200 });
    throw new TypeError(`fetch failed (offline test: ${url})`);
  };
}

function setup(options = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "agpu-acg-test-"));
  const seen = [];
  const source = new AmbientCG((cache) => new Http(cache, fakeFetch(seen)));
  return { work, seen, source, open: (location = "https://ambientcg.com") => source.open({ location, options, cache: path.join(work, "cache") }) };
}
const rejects = (promise, code) => assert.rejects(promise, (error) => error instanceof SourceError && error.code === code);

test("zip reader: names, sizes and contents of deflated entries", () => {
  const found = entries(zips["Bricks076_1K-JPG.zip"]);
  assert.deepEqual(found.map((e) => e.name).sort(), ["Bricks076.usda", "Bricks076_1K-JPG_Color.jpg", "Bricks076_1K-JPG_NormalGL.jpg", "Bricks076_1K-JPG_Roughness.jpg"]);
  assert.deepEqual(found.find((e) => e.name.endsWith("Color.jpg")).read(), JPG);
  assert.throws(() => entries(Buffer.from("not a zip at all, long enough to look for the end record")));
});

test("open: materials and HDRIs, CC0, a revision; one section; other sites refused", async () => {
  const { open } = setup();
  const opened = await open();
  assert.equal(opened.title, "ambientCG");
  assert.deepEqual(opened.counts, { items: 3, byType: { texture: 3 } });
  assert.deepEqual(opened.license, LICENSE);
  assert.match(opened.revision, /^[0-9a-f]{16}$/);
  assert.deepEqual((await open("https://ambientcg.com/hdris")).counts, { items: 1, byType: { texture: 1 } });
  await rejects(open("https://example.com"), "unavailable");
  await rejects(open("https://ambientcg.com/gadgets"), "unavailable");
});

test("list: folders by kind and category, search over tags, stable ids, per-item credit", async () => {
  const { source, open } = setup();
  const { handle } = await open();
  assert.deepEqual(source.list({ handle, path: "" }).folders.map((f) => f.path), ["hdris", "materials"]);
  assert.deepEqual(source.list({ handle, path: "materials" }).folders.map((f) => f.path), ["materials/Bricks", "materials/Wood"]);
  const bricks = source.list({ handle, path: "materials/Bricks" }).items;
  assert.equal(bricks.length, 1);
  assert.equal(bricks[0].id, "materials/Bricks076");
  assert.equal(bricks[0].type, "texture");
  assert.equal(bricks[0].license.attribution, "Bricks 076 (ambientcg.com, CC0)");
  assert.deepEqual(source.list({ handle, path: "", query: "planks" }).items.map((i) => i.id), ["materials/Wood051"]);
  assert.throws(() => source.list({ handle, path: "materials/Nothing" }), (e) => e.code === "not-found");
});

test("describe and thumbnail", async () => {
  const { source, open, work } = setup();
  const { handle } = await open();
  const item = source.describe({ handle, id: "materials/Bricks076" });
  assert.deepEqual(item.dependsOn, []);
  assert.equal(item.files[0].name, "Bricks076_1K-JPG.zip");
  assert.equal(item.metadata.maps, "color, normal, roughness");
  const thumb = await source.thumbnail({ handle, id: "materials/Bricks076", size: 200, into: work });
  assert.ok(fs.readFileSync(thumb.path).subarray(0, 4).equals(PNG.subarray(0, 4)));
  assert.equal((await source.thumbnail({ handle, id: "hdris/Sky001", size: 200, into: work })).path, null);
  assert.throws(() => source.describe({ handle, id: "materials/Nope" }), (e) => e.code === "not-found");
  assert.throws(() => source.describe({ handle, id: "materials/Wood051" }), (e) => e.code === "unavailable");    // no download
});

test("fetch: the Color map (main), the asked maps (sidecars), the .hdr of an HDRI; a zip is downloaded once", async () => {
  const { source, open, work, seen } = setup({ maps: "normal, roughness, ao" });
  const { handle } = await open();
  const into = path.join(work, "into");
  const { files } = await source.fetch({ handle, ids: ["materials/Bricks076", "hdris/Sky001"], into });
  assert.deepEqual(files.map((f) => [f.path, f.role, f.format]), [
    ["Bricks076/Bricks076_1K-JPG_Color.jpg", "main", "jpg"], ["Bricks076/Bricks076_1K-JPG_NormalGL.jpg", "sidecar", "jpg"],
    ["Bricks076/Bricks076_1K-JPG_Roughness.jpg", "sidecar", "jpg"], ["Sky001/Sky001_1K.hdr", "main", "hdr"]]);
  for (const f of files) assert.ok(fs.existsSync(path.join(into, f.path)));
  const downloads = seen.filter((r) => r.url.includes("/get?")).length;
  await source.fetch({ handle, ids: ["materials/Bricks076"], into: path.join(work, "again") });
  assert.equal(seen.filter((r) => r.url.includes("/get?")).length, downloads, "the second fetch is served from the cache");
});

test("fetch: the mount's resolution, the nearest one the asset has", async () => {
  const { source, open, work } = setup({ resolution: "2k" });
  const { handle } = await open();
  const { files } = await source.fetch({ handle, ids: ["materials/Bricks076", "hdris/Sky001"], into: path.join(work, "into") });
  assert.deepEqual(files.map((f) => f.path), ["Bricks076/Bricks076_2K-JPG_Color.jpg", "Sky001/Sky001_1K.hdr"]);
});

test("every request carries the generic User-Agent and nothing about the user or the machine", async () => {
  const { source, open, work, seen } = setup();
  const { handle } = await open();
  await source.fetch({ handle, ids: ["materials/Bricks076"], into: path.join(work, "into") });
  const private_ = [os.userInfo().username, os.hostname(), os.homedir(), process.cwd()].filter((s) => s && s.length > 2);
  for (const request of seen) {
    assert.equal(request.headers["User-Agent"], USER_AGENT);
    for (const text of private_) assert.ok(!request.url.includes(text) && !JSON.stringify(request.headers).includes(text), `${request.url} names ${text}`);
  }
});
