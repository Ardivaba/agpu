// The network of the tests: a `fetch` that serves the answers recorded in tests/fixtures (tests/record.mjs made
// them from the real site) and fails, like a machine without a network, for every other address.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const key = (url) => createHash("sha1").update(url).digest("hex").slice(0, 16);

export function fixtureFetch(seen = []) {
  const index = JSON.parse(fs.readFileSync(path.join(FIXTURES, "index.json"), "utf8"));
  return async (url, init = {}) => {
    seen.push({ url, headers: init.headers ?? {} });
    const entry = index[url];
    if (!entry) throw new TypeError(`fetch failed (the tests are offline, and ${url} was not recorded)`);
    return new Response(fs.readFileSync(path.join(FIXTURES, entry.file)), { status: entry.status, headers: { "content-type": entry.type } });
  };
}

/** A `fetch` that goes to the real network and keeps what comes back (for tests/record.mjs). */
export function recordingFetch(trim) {
  fs.mkdirSync(FIXTURES, { recursive: true });
  const file = path.join(FIXTURES, "index.json");
  const index = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  return async (url, init = {}) => {
    const response = await fetch(url, init);
    let bytes = Buffer.from(await response.arrayBuffer());
    const type = response.headers.get("content-type") ?? "application/octet-stream";
    if (response.ok) {
      bytes = trim(url, bytes);
      const extension = type.includes("json") ? ".json" : path.extname(new URL(url).pathname) || ".bin";
      const name = `${key(url)}-${path.basename(new URL(url).pathname).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 60)}${extension === path.extname(new URL(url).pathname) ? "" : extension}`;
      fs.writeFileSync(path.join(FIXTURES, name), bytes);
      index[url] = { file: name, status: response.status, type };
      fs.writeFileSync(file, JSON.stringify(index, null, 1) + "\n");
    }
    return new Response(bytes, { status: response.status, headers: { "content-type": type } });
  };
}
