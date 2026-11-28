// Tests of the Poly Haven source, offline: node --test tests/     (from libraries/agpu-web-sources; after `npm ci`
// in Editor/node/web-sources). The network is tests/fixture-fetch.mjs: recorded answers, an error for anything else.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Http, USER_AGENT } from "../Editor/node/web-sources/http.ts";
import { LICENSE, PolyHaven, SourceError } from "../Editor/node/web-sources/polyhaven.ts";
import { fixtureFetch } from "./fixture-fetch.mjs";

function setup(options = {}, fetchImpl) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "agpu-web-test-"));
  const seen = [];
  const https = [];
  const source = new PolyHaven((cache) => { const http = new Http(cache, fetchImpl ?? fixtureFetch(seen)); https.push(http); return http; });
  return { work, seen, https, source, cache: path.join(work, "cache"),
           open: (location = "https://polyhaven.com") => source.open({ location, options, cache: path.join(work, "cache") }) };
}
const rejects = (promise, code) => assert.rejects(promise, (error) => error instanceof SourceError && error.code === code);

test("open: counts, the CC0 licence, a revision", async () => {
  const { open } = setup();
  const opened = await open();
  assert.equal(opened.title, "Poly Haven");
  assert.deepEqual(opened.counts, { items: 18, byType: { model: 8, texture: 10 } });       // the fixture's cut-down lists
  assert.deepEqual(opened.license, LICENSE);
  assert.equal(opened.license.id, "CC0-1.0");
  assert.equal(opened.license.redistributable, true);
  assert.match(opened.revision, /^[0-9a-f]{16}$/);
  assert.equal((await open()).revision, opened.revision);
});

test("open: one section of the site; other sites and sections are refused", async () => {
  const { open } = setup();
  const models = await open("https://polyhaven.com/models");
  assert.deepEqual(models.counts, { items: 8, byType: { model: 8 } });
  await rejects(open("https://example.com"), "unavailable");
  await rejects(open("https://polyhaven.com/gadgets"), "unavailable");
  await rejects(open("not a url"), "bad-params");
});

test("list: kinds, then the site's categories; items carry the credit line", async () => {
  const { open, source } = setup();
  const { handle } = await open();
  const root = source.list({ handle, path: "" });
  assert.deepEqual(root.folders.map((f) => f.path), ["hdris", "models", "textures"]);
  assert.deepEqual(root.items, []);
  const models = source.list({ handle, path: "models" });
  assert.ok(models.folders.length >= 2);
  assert.equal(models.folders.reduce((sum, f) => sum + f.count, 0), 8);
  const cheese = source.list({ handle, path: "", query: "cheese" }).items;
  assert.equal(cheese.length, 1);
  const item = cheese[0];
  assert.equal(item.id, "models/CheeseBox_01");
  assert.equal(item.type, "model");
  assert.equal(item.format, "gltf");
  assert.match(item.license.attribution, /^CheeseBox_01 by .+ \(polyhaven\.com, CC0\)$/);
  assert.equal(item.license.id, "CC0-1.0");
  const inFolder = source.list({ handle, path: item.path }).items.map((i) => i.id);
  assert.ok(inFolder.includes("models/CheeseBox_01"));
  await rejects((async () => source.list({ handle, path: "models/no-such-category" }))(), "not-found");
});

test("list: search over names and tags, types, paging in a stable order", async () => {
  const { open, source } = setup();
  const { handle } = await open();
  assert.ok(source.list({ handle, path: "", query: "CHEESE box" }).items.length === 1);
  const textures = source.list({ handle, path: "", query: "a", types: ["texture"] }).items;
  assert.ok(textures.length > 0 && textures.every((i) => i.type === "texture"));
  const everything = [];
  let cursor;
  do {
    const page = source.list({ handle, path: "", query: "a", limit: 3, cursor });
    everything.push(...page.items.map((i) => i.id));
    cursor = page.next;
  } while (cursor);
  assert.equal(new Set(everything).size, everything.length);
  assert.deepEqual(everything, source.list({ handle, path: "", query: "a" }).items.map((i) => i.id));
});

test("describe: files of the chosen resolution, metadata, no dependencies", async () => {
  const { open, source } = setup();
  const { handle } = await open();
  const item = await source.describe({ handle, id: "models/CheeseBox_01" });
  assert.deepEqual(item.dependsOn, []);
  assert.deepEqual(item.files.map((f) => f.name).sort(),
    ["CheeseBox_01.bin", "CheeseBox_01_1k.gltf", "CheeseBox_01_arm_1k.jpg", "CheeseBox_01_diff_1k.jpg", "CheeseBox_01_nor_gl_1k.jpg"]);
  assert.equal(item.size, 493852);
  assert.equal(item.metadata.page, "https://polyhaven.com/a/CheeseBox_01");
  assert.equal(item.metadata.resolution, "1k");
  assert.ok(item.metadata.authors.length > 0);
  await rejects(source.describe({ handle, id: "models/NoSuchThing" }), "not-found");
  await rejects(source.describe({ handle, id: "../../etc/passwd" }), "not-found");
});

test("describe: a texture gives its diffuse map (and extra maps by option), an HDRI its .hdr", async () => {
  const plain = setup();
  const first = await plain.open();
  const texture = await plain.source.describe({ handle: first.handle, id: "textures/aerial_asphalt_01" });
  assert.deepEqual(texture.files.map((f) => f.name), ["aerial_asphalt_01_diff_1k.jpg"]);
  const hdri = await plain.source.describe({ handle: first.handle, id: "hdris/aarfontein_dawn_2" });
  assert.equal(hdri.files[0].format, "hdr");
  const more = setup({ maps: "nor_gl, Rough, NoSuchMap", textureFormat: "png", resolution: "2k" });
  const second = await more.open();
  const withMaps = await more.source.describe({ handle: second.handle, id: "textures/aerial_asphalt_01" });
  assert.deepEqual(withMaps.files.map((f) => f.name), ["aerial_asphalt_01_diff_2k.png", "aerial_asphalt_01_nor_gl_2k.png", "aerial_asphalt_01_rough_2k.png"]);
});

test("thumbnail: a PNG from the site, kept in the cache", async () => {
  const { open, source, work, https } = setup();
  const { handle } = await open();
  const into = path.join(work, "thumbs");
  const { path: file } = await source.thumbnail({ handle, id: "models/CheeseBox_01", size: 200, into });
  assert.ok(file.startsWith(into));
  assert.deepEqual([...fs.readFileSync(file).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  const before = https[0].requests;
  await source.thumbnail({ handle, id: "models/CheeseBox_01", size: 256, into });
  assert.equal(https[0].requests, before);                                   // the same picture: not asked again
});

test("thumbnail: an answer that is not PNG or JPEG is passed over (the site's image server sometimes sends WebP)", async () => {
  const good = fixtureFetch();
  const webp = Buffer.from("RIFF\x10\x00\x00\x00WEBPVP8 ", "latin1");
  const { open, source, work } = setup({}, (url, init) => (url.includes("width=256") ? Promise.resolve(new Response(webp)) : url.includes("/thumbs/")
    ? good(url.replace(/width=\d+&height=\d+/, "width=256&height=256"), init) : good(url, init)));
  const { handle } = await open();
  const first = await source.thumbnail({ handle, id: "models/CheeseBox_01", size: 256, into: path.join(work, "t") });
  assert.match(first.path, /-512\.png$/);                                    // 256 was WebP: the next size
  assert.deepEqual([...fs.readFileSync(first.path).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  const none = setup({}, (url, init) => (url.includes("/thumbs/") ? Promise.resolve(new Response(webp)) : good(url, init)));
  const opened = await none.open();
  assert.deepEqual(await none.source.thumbnail({ handle: opened.handle, id: "models/CheeseBox_01", size: 256, into: path.join(none.work, "t") }), { path: null });
});

test("fetch: the glTF as main, its buffer and textures as sidecars, checksums checked, then from the cache", async () => {
  const { open, source, work, https } = setup();
  const { handle } = await open();
  const into = path.join(work, "raw");
  const { files } = await source.fetch({ handle, ids: ["models/CheeseBox_01"], into });
  assert.deepEqual(files.map((f) => [f.path, f.format, f.role]), [
    ["CheeseBox_01/CheeseBox_01_1k.gltf", "gltf", "main"],
    ["CheeseBox_01/textures/CheeseBox_01_diff_1k.jpg", "jpg", "sidecar"],
    ["CheeseBox_01/CheeseBox_01.bin", "bin", "sidecar"],
    ["CheeseBox_01/textures/CheeseBox_01_arm_1k.jpg", "jpg", "sidecar"],
    ["CheeseBox_01/textures/CheeseBox_01_nor_gl_1k.jpg", "jpg", "sidecar"]]);
  assert.ok(files.every((f) => f.id === "models/CheeseBox_01"));
  // the glTF finds what it names, where it names it
  const gltf = JSON.parse(fs.readFileSync(path.join(into, files[0].path), "utf8"));
  for (const part of [...gltf.buffers, ...gltf.images]) assert.ok(fs.existsSync(path.join(into, "CheeseBox_01", part.uri)), part.uri);
  assert.equal(createHash("md5").update(fs.readFileSync(path.join(into, "CheeseBox_01/CheeseBox_01.bin"))).digest("hex"), "283aff7d88c087c7c991df9a62f6803f");
  const before = https[0].requests;
  await source.fetch({ handle, ids: ["models/CheeseBox_01"], into: path.join(work, "again") });
  assert.equal(https[0].requests, before);                                   // nothing downloaded twice
  await rejects(source.fetch({ handle, ids: ["models/NoSuchThing"], into }), "not-found");
});

test("a damaged download is refused and not kept", async () => {
  const good = fixtureFetch();
  const { open, source, work, cache } = setup({}, async (url, init) => {
    const response = await good(url, init);
    return url.endsWith(".bin") ? new Response(Buffer.concat([Buffer.from(await response.arrayBuffer()), Buffer.from("x")])) : response;
  });
  const { handle } = await open();
  await assert.rejects(source.fetch({ handle, ids: ["models/CheeseBox_01"], into: path.join(work, "raw") }), /arrived damaged/);
  assert.ok(!fs.readdirSync(path.join(cache, "files")).includes("283aff7d88c087c7c991df9a62f6803f"));
});

test("without the network: what was seen before still works, a first visit says unavailable", async () => {
  const online = setup();
  const first = await online.open();
  await online.source.describe({ handle: first.handle, id: "models/CheeseBox_01" });
  // the same cache folder, a dead network, and the cached lists made older than a day
  const down = async () => { throw new TypeError("fetch failed"); };
  for (const file of fs.readdirSync(path.join(online.cache, "api"))) {
    const full = path.join(online.cache, "api", file);
    const kept = JSON.parse(fs.readFileSync(full, "utf8"));
    fs.writeFileSync(full, JSON.stringify({ ...kept, time: 0 }));
  }
  const offline = new PolyHaven((cache) => new Http(cache, down));
  const again = await offline.open({ location: "https://polyhaven.com", options: {}, cache: online.cache });
  assert.equal(again.revision, first.revision);
  assert.equal(offline.list({ handle: again.handle, path: "", query: "cheese" }).items.length, 1);
  const fresh = new PolyHaven((cache) => new Http(cache, down));
  await rejects(fresh.open({ location: "https://polyhaven.com", options: {}, cache: path.join(online.work, "empty") }), "unavailable");
});

test("every request: the generic User-Agent, nothing personal, only Poly Haven's hosts; at most 2 at a time", async () => {
  const { open, source, work, seen, https } = setup();
  const { handle } = await open();
  await source.describe({ handle, id: "models/CheeseBox_01" });
  await source.thumbnail({ handle, id: "models/CheeseBox_01", size: 256, into: path.join(work, "t") });
  await source.fetch({ handle, ids: ["models/CheeseBox_01"], into: path.join(work, "raw") });
  assert.ok(seen.length >= 10);
  const personal = [os.userInfo().username, os.hostname(), os.homedir(), work].filter((s) => s && s.length > 2);
  for (const request of seen) {
    assert.equal(request.headers["User-Agent"], USER_AGENT);
    assert.match(new URL(request.url).hostname, /^(api\.polyhaven\.com|cdn\.polyhaven\.com|dl\.polyhaven\.org)$/);
    const sent = request.url + JSON.stringify(request.headers);
    for (const word of personal) assert.ok(!sent.includes(word), `a request carries '${word}'`);
  }
  assert.equal(https[0].queue.concurrency, 2);
});

test("handles: closed or unknown is not-found", async () => {
  const { open, source } = setup();
  const { handle } = await open();
  source.close({ handle });
  await rejects((async () => source.list({ handle, path: "" }))(), "not-found");
  await rejects(source.describe({ handle: "nope", id: "models/CheeseBox_01" }), "not-found");
});
