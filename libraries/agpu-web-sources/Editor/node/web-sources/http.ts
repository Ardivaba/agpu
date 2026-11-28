// Everything this plugin says to the network goes through here, so that it is polite and so that it works again
// without the network:
//
// - one User-Agent, generic: the plugin's name and version, nothing about the user, the project or the machine
//   (Poly Haven's API asks every client for a User-Agent that names the application);
// - a queue: at most 2 requests at a time and 4 per second (p-queue);
// - a cache in the mount's cache folder: API answers for a day (and for as long as it takes when the network is
//   down: a stale answer beats none), downloaded files for good, named by their checksum, checked against it.
//
// `fetchImpl` is injected: the tests pass one that serves recorded answers and fails on any other address.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import PQueue from "p-queue";

export const USER_AGENT = "agpu-web-sources/0.1.0 (A&GPU editor asset source plugin)";
const DAY = 24 * 3600 * 1000;

export class NetworkError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

export type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

export class Http {
  cache: string;
  fetchImpl: Fetch;
  queue: PQueue;
  requests = 0;                 // how many really went out (the tests count them)

  constructor(cache: string, fetchImpl: Fetch = fetch as Fetch) {
    this.cache = cache;
    this.fetchImpl = fetchImpl;
    this.queue = new PQueue({ concurrency: 2, intervalCap: 4, interval: 1000 });
    fs.mkdirSync(path.join(cache, "api"), { recursive: true });
    fs.mkdirSync(path.join(cache, "files"), { recursive: true });
  }

  private async get(url: string, signal?: AbortSignal): Promise<Response> {
    return (await this.queue.add(async () => {
      this.requests += 1;
      let response: Response;
      try {
        response = await this.fetchImpl(url, { headers: { "User-Agent": USER_AGENT, Accept: "*/*" }, signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new NetworkError(`cannot reach ${new URL(url).host}: ${(error as Error).message}`);
      }
      if (!response.ok) throw new NetworkError(`${new URL(url).host} answered ${response.status} for ${new URL(url).pathname}`, response.status);
      return response;
    })) as Response;
  }

  /** A JSON answer of the API, from the cache while it is younger than `maxAge` (or when the network is down). */
  async json<T>(url: string, maxAge = DAY, signal?: AbortSignal): Promise<T> {
    const file = path.join(this.cache, "api", createHash("sha1").update(url).digest("hex") + ".json");
    let cached: { time: number; body: T } | undefined;
    try {
      cached = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch { /* not cached yet */ }
    if (cached && Date.now() - cached.time < maxAge) return cached.body;
    try {
      const body = (await (await this.get(url, signal)).json()) as T;
      fs.writeFileSync(file + ".tmp", JSON.stringify({ time: Date.now(), url, body }));
      fs.renameSync(file + ".tmp", file);
      return body;
    } catch (error) {
      if (cached && error instanceof NetworkError) return cached.body;         // stale, but the site is not reachable
      throw error;
    }
  }

  /** A file of the site at `target`. With `md5` (the site's own checksum) the cache is keyed and checked by it. */
  async download(url: string, target: string, md5?: string, signal?: AbortSignal): Promise<void> {
    const key = md5 ?? createHash("sha1").update(url).digest("hex");
    const kept = path.join(this.cache, "files", key);
    if (!fs.existsSync(kept)) {
      const bytes = Buffer.from(await (await this.get(url, signal)).arrayBuffer());
      if (md5 && createHash("md5").update(bytes).digest("hex") !== md5)
        throw new NetworkError(`${path.basename(new URL(url).pathname)} arrived damaged (its checksum does not match the site's)`);
      fs.writeFileSync(kept + ".tmp", bytes);
      fs.renameSync(kept + ".tmp", kept);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(kept, target);
  }
}
