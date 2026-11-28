/// <reference types="node" />
// Asset sources and importers (CONTRACT.md, "Asset sources and importers (v0.1)"): write only your logic.
//
//   plugin.source({
//     kind: "notes",
//     items: (session) => readdirSync(session.location).map((name) => assets.item(name, { type: "text" })),
//     fetchItem: (session, item, into) => { copyFileSync(join(session.location, item.id), join(into, item.id)); return item.id; },
//   });
//
// The SDK does the rest of the contract: handles (`not-found` for one it does not know), `list` with folders derived
// from the items' paths, the query, the `types` filter and paging, `describe`, the shape of `fetch`'s answer, the
// licence object, params checks (`bad-params`), a missing location (`unavailable`), and long work: every call runs
// as a job that answers in place when it is quick and `{pending, job}` when it is not, with `poll` and `cancel`.
import { existsSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import * as path from "node:path";
import { BusError, ERROR_CODES } from "./errors.ts";
import type { Manifest, Plugin } from "./plugin.ts";

type Awaitable<T> = T | Promise<T>;

export const TYPES = ["model", "texture", "material", "sound", "scene", "shader", "component", "font", "text", "other"] as const;
export type ItemType = (typeof TYPES)[number] | (string & {});
export const SOURCE_METHODS = ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"];
export const IMPORTER_METHODS = ["probe", "import", "poll", "cancel"];
/** Items per `list` answer when the caller gives no limit. */
export const PAGE = 200;
/** A call that takes longer (milliseconds) answers `{pending, job}`; well under the bus timeout (10 s). */
export const QUICK_MS = 1500;

// The same table in every A&GPU SDK (sdk/python/agpu/assets.py, `_BY_TYPE`).
const BY_TYPE: Record<string, string> = {
  model: "glb gltf fbx obj dae blend ply stl 3ds usd usda usdc usdz abc",
  texture: "png jpg jpeg tga bmp gif psd hdr exr tif tiff webp dds ktx ktx2 svg",
  sound: "wav mp3 ogg flac aiff aif m4a opus",
  material: "mtl mat",
  scene: "prefab unity scene",
  shader: "glsl vert frag comp hlsl wgsl shader",
  component: "gs",
  font: "ttf otf woff woff2",
  text: "txt md json yaml yml xml csv",
};
const TYPE_OF = new Map<string, string>();
for (const [type, formats] of Object.entries(BY_TYPE)) for (const format of formats.split(" ")) TYPE_OF.set(format, type);

const slashes = (text: string) => text.replaceAll("\\", "/");
const lastPart = (text: string) => slashes(text).split("/").pop() ?? "";
const hasExtension = (base: string) => base.replace(/^\.+|\.+$/g, "").includes(".");

/** The format token of a file name: its extension in lower case without the dot (`bin` when it has none). */
export function formatOf(name: string): string {
  const base = lastPart(name);
  return hasExtension(base) ? base.slice(base.lastIndexOf(".") + 1).toLowerCase() : "bin";
}

/** The asset type usual for a format or a file name (`png` -> `texture`), `other` when unknown. */
export function typeOf(format: string): string {
  const lower = format.toLowerCase();
  return TYPE_OF.get(lower) ?? TYPE_OF.get(lower.slice(lower.lastIndexOf(".") + 1)) ?? "other";
}

export interface License { id: string; name?: string; url?: string; text?: string; redistributable: boolean; attribution?: string }
/** A licence object. `id`: an SPDX id where one exists (`CC0-1.0`, `CC-BY-4.0`), else a name of your own.
 * `redistributable: false`: the files may ship inside a built game but must not be passed on as assets.
 * `attribution`: the line a credits list must show. */
export function license(id: string, more: { redistributable?: boolean; name?: string | null; url?: string | null; text?: string | null; attribution?: string | null } = {}): License {
  const made: License = { id, redistributable: more.redistributable ?? true };
  for (const key of ["name", "url", "text", "attribution"] as const) if (more[key] !== undefined && more[key] !== null) made[key] = more[key]!;
  return made;
}

export const CC0: License = license("CC0-1.0", { name: "Creative Commons Zero 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" });

/** One item of a source, as the contract's `list` gives it. */
export interface Item {
  id: string; name: string; path: string; type: ItemType; format: string;
  size?: number; dependsOn?: string[]; revision?: string; license?: License; thumbnail?: boolean;
  metadata?: Record<string, unknown>; files?: { name: string; format: string; size?: number }[];
  [more: string]: unknown;
}
export interface ItemOptions {
  name?: string | null; type?: ItemType | null; format?: string | null; path?: string | null; size?: number | null;
  dependsOn?: Iterable<string> | null; revision?: string | number | null; license?: License | null; thumbnail?: boolean | null;
  [more: string]: unknown;
}

/** One item of a source. Only `id` is required (stable: a path inside the pack, a GUID; never a counter). Left out:
 * `format` = the id's extension, `type` = the usual one for that format, `name` = the id's last part without its
 * extension, `path` (the folder it is listed in) = the id's folder. `thumbnail: false`: do not ask for one. */
export function item(id: string, options: ItemOptions = {}): Item {
  const { name, type, format, path: folderPath, size, dependsOn, revision, license: itemLicense, thumbnail, ...more } = options;
  id = String(id);
  const whole = slashes(id);
  const last = lastPart(id);
  const itemFormat = format || formatOf(last);
  const made: Item = {
    id,
    name: name ?? (hasExtension(last) ? last.slice(0, last.lastIndexOf(".")) : last),
    path: folderPath ?? (whole.includes("/") ? whole.slice(0, whole.lastIndexOf("/")) : ""),
    type: type || typeOf(itemFormat),
    format: itemFormat,
  };
  if (size !== undefined && size !== null) made.size = Math.trunc(size);
  if (dependsOn !== undefined && dependsOn !== null) made.dependsOn = [...dependsOn];
  if (revision !== undefined && revision !== null) made.revision = String(revision);
  if (itemLicense !== undefined && itemLicense !== null) made.license = itemLicense;
  if (thumbnail !== undefined && thumbnail !== null) made.thumbnail = !!thumbnail;
  return Object.assign(made, more);
}

export interface Folder { path: string; name: string; count?: number }
export function folder(folderPath: string, name?: string | null, count?: number | null): Folder {
  const made: Folder = { path: folderPath, name: name ?? folderPath.slice(folderPath.lastIndexOf("/") + 1) };
  if (count !== undefined && count !== null) made.count = count;
  return made;
}

// ---- long work: {pending, job}, poll, cancel ----

/** Thrown inside a job by `job.check()` / `job.progress()` once the job was cancelled. */
export class Cancelled extends Error {
  constructor() {
    super("the job was cancelled");
    this.name = "Cancelled";
  }
}

export interface Progress { done: number; total: number; message?: string }
export interface Pending { pending: true; job: string }

/** What long work is given: report with `progress`, look at `cancelled()` (or let `check()` / `progress()` throw)
 * between steps, pass `signal` to anything that takes an AbortSignal (`fetch`, streams, timers), and name the
 * files it writes with `wrote(path)` so that a cancel removes them. */
export class Job {
  readonly id: string = randomBytes(6).toString("hex");
  #abort = new AbortController();
  /** @internal */ _done = false;
  /** @internal */ _result: unknown = null;
  /** @internal */ _error: { code: string; message: string } | null = null;
  /** @internal */ _progress: Progress | null = null;
  /** @internal */ _files: string[] = [];

  /** Aborted (with a `Cancelled` as its reason) when the job is cancelled. */
  get signal(): AbortSignal { return this.#abort.signal; }

  progress(done: number, total: number, message?: string | null): void {
    this._progress = message ? { done, total, message: String(message) } : { done, total };
    this.check();
  }

  cancelled(): boolean { return this.#abort.signal.aborted; }

  /** Throws `Cancelled` once the job was cancelled. */
  check(): void {
    if (this.#abort.signal.aborted) throw new Cancelled();
  }

  /** Let the event loop run (a cancel can only arrive between two awaits), then `check()`. Call it inside long
   * loops that do not otherwise await. */
  async pause(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
    this.check();
  }

  /** Name a file this job wrote: it is removed if the job is cancelled. Returns the path. */
  wrote(file: string): string {
    this._files.push(file);
    return file;
  }

  /** What `cancel` does: the work sees it at its next `check()`, `progress()` or `pause()`, or through `signal`. */
  cancel(): void {
    if (!this.#abort.signal.aborted) this.#abort.abort(new Cancelled());
  }
}

function failure(error: unknown, missing = "not-found"): { code: string; message: string } {
  if (error instanceof BusError) return { code: error.code, message: error.message === error.code ? "" : error.message };
  const named = error as { name?: string; code?: unknown; message?: string } | null;
  if (error instanceof Cancelled || named?.name === "AbortError") return { code: "cancelled", message: "the job was cancelled" };
  const text = String(named?.message ?? error ?? "");
  const code = named?.code;
  if (typeof code === "string" && (ERROR_CODES as readonly string[]).includes(code)) return { code, message: text };     // an author's own error class
  if (code === "ENOENT" || code === "ENOTDIR") return { code: missing, message: text };
  const name = named?.name && named.name !== "Error" ? named.name : "";
  return { code: "plugin-error", message: name && text ? `${name}: ${text}` : text || name || "the plugin failed" };
}

/** Runs work as a promise. `run(work)` resolves to the work's result when it finishes within `quick` milliseconds,
 * else to `{pending: true, job}`; `poll` and `cancel` are the contract's two methods. */
export class Jobs {
  quick: number;
  #jobs = new Map<string, Job>();

  constructor(quick: number = QUICK_MS) { this.quick = quick; }

  async run<T>(work: (job: Job) => Awaitable<T>, options: { job?: Job; missing?: string; quick?: number } = {}): Promise<T | Pending> {
    const job = options.job ?? new Job();
    const running = (async () => {
      try {
        const result = await work(job);
        job.check();
        job._result = result;
      } catch (error) {                             // the caller gets the message as it is
        job._error = failure(error, options.missing);
        if (job._error.code === "cancelled") {
          for (const file of job._files) try { rmSync(file, { force: true }); } catch { /* removed already, or a folder */ }
        } else if (job._error.code === "plugin-error") {
          console.error((error as Error)?.stack ?? error);
        }
      }
      job._done = true;
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([running, new Promise<void>((resolve) => { timer = setTimeout(resolve, options.quick ?? this.quick); })]);
    clearTimeout(timer);
    if (job._done) return Jobs.#finish(job) as T;
    this.#jobs.set(job.id, job);
    return { pending: true, job: job.id };
  }

  static #finish(job: Job): unknown {
    if (job._error) throw new BusError(job._error.code, job._error.message);
    return job._result;
  }

  #find(params: unknown): Job {
    const id = params && typeof params === "object" ? (params as { job?: unknown }).job : params;
    const job = typeof id === "string" ? this.#jobs.get(id) : undefined;
    if (!job) throw new BusError("not-found", `unknown job ${JSON.stringify(id ?? null)}`);
    return job;
  }

  poll(params: unknown): { done: false; progress?: Progress } | { done: true; result: unknown } {
    const job = this.#find(params);
    if (!job._done) return job._progress ? { done: false, progress: job._progress } : { done: false };
    this.#jobs.delete(job.id);
    return { done: true, result: Jobs.#finish(job) };
  }

  cancel(params: unknown): Record<string, never> {
    this.#find(params).cancel();
    return {};
  }
}

type Kind = "string" | "array";
function need(params: Record<string, any>, name: string, kind: Kind = "string", empty = false): any {
  const value = params[name];
  const right = kind === "array" ? Array.isArray(value) : typeof value === "string";
  if (value === undefined || value === null || !right || (!empty && value === "")) {
    throw new BusError("bad-params", `${name}: ${value === undefined || value === null ? "is missing" : "has the wrong type"}`);
  }
  return value;
}

/** realpath of a path whose last parts may not exist yet. */
function real(target: string): string {
  let existing = path.resolve(target);
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    rest.unshift(path.basename(existing));
    existing = parent;
  }
  try { existing = realpathSync(existing); } catch { /* as written */ }
  return path.join(existing, ...rest);
}

/** `target` (absolute, or relative to `base`) as a `/` path relative to `base`; refuses one outside it. */
function inside(base: string, target: string, what: string): string {
  const relative = path.relative(real(base), real(path.resolve(base, target)));
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new BusError("plugin-error", `${what} wrote outside its folder: ${target}`);
  }
  return relative.split(path.sep).join("/");
}

const isFile = (file: string) => { try { return statSync(file).isFile(); } catch { return false; } };
const isFolder = (file: string) => { try { return statSync(file).isDirectory(); } catch { return false; } };
const plain = (value: unknown): value is Record<string, any> => typeof value === "object" && value !== null && !Array.isArray(value);

// ---- sources ----

export interface Counts { items: number; byType?: Record<string, number> }

/** One opened location: what `open` was given, what it answers, and anything your source keeps for it (set your
 * own members: an index, an archive, a client). */
export class Session {
  readonly handle: string;
  readonly kind: string;
  readonly location: string;
  readonly options: Record<string, any>;
  /** A folder of this mount on this machine that survives sessions. */
  readonly cache: string;
  /** Default: the location's last part. */
  title: string | null = null;
  /** Changes when the source's content may have changed. */
  revision: string | number | null = null;
  license: License | null = null;
  counts: Counts | null = null;
  /** Set while `open` runs: progress for a long open. */
  job: Job | null = null;
  /** @internal */ _items: Item[] | null = null;
  /** @internal */ _index = new Map<string, Item>();
  /** @internal */ _loading: Promise<Item[]> | null = null;
  [kept: string]: any;

  constructor(handle: string, kind: string, location: string, options: Record<string, any>, cache: string) {
    this.handle = handle;
    this.kind = kind;
    this.location = location;
    this.options = options;
    this.cache = cache;
  }

  option<T = any>(name: string, fallback?: T): T {
    const value = this.options[name];
    return value === undefined || value === null ? (fallback as T) : value;
  }

  /** A path inside this mount's cache folder (it survives sessions); its folders are made. */
  cacheFile(...parts: string[]): string {
    const file = path.join(this.cache, ...parts);
    mkdirSync(path.dirname(file), { recursive: true });
    return file;
  }
}

export interface Listing { items: Item[]; folders: Folder[] }
export interface FetchedFile { id?: string; path: string; format?: string; role?: "main" | "sidecar" | (string & {}) }
/** What `fetchItem` returns: a path, or several paths / `{path, format?, role?}` (the first is the main file, the
 * others sidecars). */
export type Fetched = string | FetchedFile | (string | FetchedFile)[] | null | undefined;
export interface SourceOption { name: string; type: string; default?: unknown; title?: string; [more: string]: unknown }
export interface OpenAnswer { title?: string | null; revision?: string | number | null; license?: License | null; counts?: Counts | null }
export interface SourceDeclaration { kind: string; title: string; service: string; locations: string[]; options?: SourceOption[]; conformance?: { location: string } }

/** The members of a source: `kind` and the hooks you write. See `Source` for what each hook does. */
export interface SourceDefinition {
  kind: string;
  title?: string;
  locations?: string[];
  options?: SourceOption[];
  service?: string;
  conformance?: { location: string };
  open?(session: Session): Awaitable<void | OpenAnswer>;
  items?(session: Session): Awaitable<Iterable<Item> | AsyncIterable<Item>>;
  list?(session: Session, folderPath: string, query: string | null, types: string[] | null): Awaitable<Listing | [Item[], Folder[]]>;
  item?(session: Session, id: string): Awaitable<Item>;
  describe?(session: Session, item: Item): Awaitable<Item>;
  thumbnail?(session: Session, item: Item, size: number, into: string): Awaitable<string | null | undefined | void>;
  fetch?(session: Session, items: Item[], into: string, job: Job): Awaitable<FetchedFile[]>;
  fetchItem?(session: Session, item: Item, into: string, job: Job): Awaitable<Fetched>;
  close?(session: Session): Awaitable<void>;
  [more: string]: unknown;
}

/** An asset source kind. Extend it (or pass a plain object with the same members to `plugin.source`), set `kind`,
 * and override what your source needs. Every hook may be async.
 *
 * - `open(session)`: check the location, set `session.title / revision / license / counts`, keep what you need on
 *   the session. Throw `new BusError("unavailable", ...)` when the location cannot be reached (an `ENOENT` from
 *   `node:fs` becomes that by itself) and `new BusError("denied", ...)` when credentials are missing.
 * - `items(session)`: every item (`assets.item(...)`), for sources small enough to list whole; the SDK keeps the
 *   list for the session and answers `list` and `describe` from it. A source with an index of its own overrides
 *   `list(session, path, query, types)` (and `item(session, id)`) instead and still gets the SDK's paging.
 * - `describe(session, item)`: the item in full (`dependsOn` complete, `metadata`, `files`); default: as listed.
 * - `thumbnail(session, item, size, into)`: write a PNG or JPEG under `into`, return its path; default: none.
 * - `fetchItem(session, item, into, job)`: write the item's raw files under `into`; return a path, or several.
 *   A source that must see the whole batch at once (one pass over an archive, one download queue) overrides
 *   `fetch(session, items, into, job)` and returns `[{id, path, format?, role?}]`.
 * - `close(session)`.
 */
export class Source {
  kind = "";
  title = "";
  /** What a location is: `"folder"`, `"file:.<ext>"`, `"url"`. */
  locations: string[] = ["folder"];
  /** The mount's options: `[{name, type, default, title}]`. */
  options: SourceOption[] = [];
  /** Default: `source-<kind>`. */
  service?: string;
  /** `{location: "<relative to the plugin folder>"}` for `agpu-assets conformance`. */
  conformance?: { location: string };

  // ---- what an author overrides ----

  open(session: Session): Awaitable<void | OpenAnswer> {
    if (!this.locations.includes("url") && !existsSync(session.location)) throw new BusError("unavailable", `${session.location} does not exist`);
  }

  items(_session: Session): Awaitable<Iterable<Item> | AsyncIterable<Item>> {
    throw new Error(`${this._name()}: write items(session), or list(session, path, query, types) and item(session, id)`);
  }

  /** `{items, folders}` for one folder of the source, unpaged, in a stable order. Without `query`: the items
   * directly in `path` and its sub-folders; with it: every match at any depth under `path`, no folders. */
  async list(session: Session, folderPath: string, query: string | null, types: string[] | null): Promise<Listing | [Item[], Folder[]]> {
    return browse(await this._all(session), folderPath, query, types);
  }

  /** The item with this id as `list` gives it; `not-found` otherwise. */
  async item(session: Session, id: string): Promise<Item> {
    await this._all(session);
    const found = session._index.get(id);
    if (!found) throw new BusError("not-found", `no item ${JSON.stringify(id)} in this source`);
    return found;
  }

  describe(_session: Session, described: Item): Awaitable<Item> { return described; }

  thumbnail(_session: Session, _item: Item, _size: number, _into: string): Awaitable<string | null | undefined | void> { return null; }

  async fetch(session: Session, items: Item[], into: string, job: Job): Promise<FetchedFile[]> {
    const files: FetchedFile[] = [];
    for (const [done, one] of items.entries()) {
      job.progress(done, items.length, one.name);
      const produced = await this.fetchItem(session, one, into, job);
      const entries = produced === null || produced === undefined ? [] : Array.isArray(produced) ? produced : [produced];
      for (const [position, entry] of entries.entries()) {
        const file: FetchedFile = typeof entry === "string" ? { path: entry } : { ...entry };
        file.id ??= one.id;
        file.role ??= position === 0 ? "main" : "sidecar";
        files.push(file);
      }
    }
    return files;
  }

  fetchItem(_session: Session, _item: Item, _into: string, _job: Job): Awaitable<Fetched> {
    throw new Error(`${this._name()}: write fetchItem(session, item, into, job)`);
  }

  close(_session: Session): Awaitable<void> {}

  // ---- what the SDK does with it ----

  /** @internal Every item, listed once per session, in the stable order. */
  _all(session: Session): Promise<Item[]> {
    if (session._items) return Promise.resolve(session._items);
    session._loading ??= (async () => {
      try {
        const listed = await this.items(session);
        const found: Item[] = [];
        if (listed && typeof (listed as AsyncIterable<Item>)[Symbol.asyncIterator] === "function") {
          for await (const one of listed as AsyncIterable<Item>) found.push({ ...one });
        } else {
          for (const one of listed as Iterable<Item>) found.push({ ...one });
        }
        const key = (one: Item) => [one.path ?? "", String(one.name ?? "").toLowerCase(), one.id];
        found.sort((a, b) => {
          const [x, y] = [key(a), key(b)];
          for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
          return 0;
        });
        session._index = new Map(found.map((one) => [one.id, one]));
        session._items = found;
        return found;
      } finally {
        session._loading = null;
      }
    })();
    return session._loading;
  }

  /** This kind's entry of `assetSources` in plugin.json. */
  declaration(): SourceDeclaration {
    const made: SourceDeclaration = { kind: this.kind, title: this.title || this.kind, service: this._service(), locations: [...this.locations] };
    if (this.options.length) made.options = [...this.options];
    if (this.conformance) made.conformance = this.conformance;
    return made;
  }

  /** @internal */ _service(): string { return this.service || "source-" + this.kind; }
  /** @internal */ _name(): string { return this.constructor === Source ? `source ${this.kind}` : this.constructor.name; }
}

/** The contract's `list` over a whole list of items: `{items, folders}` for the folder `path`. Folders come from
 * the items' `path`s, each with the number of items below it; a query matches every word in the name, at any depth. */
export function browse(items: readonly Item[], folderPath: string | null | undefined, query?: string | null, types?: Iterable<string> | null): Listing {
  const here = (folderPath ?? "").replace(/^\/+|\/+$/g, "");
  const prefix = here ? here + "/" : "";
  const wanted = types ? new Set(types) : null;
  const typed = (one: Item) => !wanted || wanted.size === 0 || wanted.has(one.type);
  const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const below = items.filter((one) => (one.path ?? "") === here || (one.path ?? "").startsWith(prefix));
  if (words.length) {
    return { items: below.filter((one) => typed(one) && words.every((word) => String(one.name ?? "").toLowerCase().includes(word))), folders: [] };
  }
  const counts = new Map<string, number>();
  const direct: Item[] = [];
  for (const one of below) {
    const own = one.path ?? "";
    if (own === here) {
      if (typed(one)) direct.push(one);
    } else {
      const first = own.slice(prefix.length).split("/")[0];
      counts.set(first, (counts.get(first) ?? 0) + 1);
    }
  }
  const names = [...counts.keys()].sort();
  return { items: direct, folders: names.map((name) => folder(prefix + name, name, counts.get(name))) };
}

/** One page of a stable list: the cursor is the number of items already given. */
export function page<T>(items: readonly T[], cursor?: unknown, limit?: unknown): { items: T[]; next?: string } {
  const start = Number(cursor || 0);
  const size = Number(limit || PAGE);
  if (!Number.isFinite(start) || !Number.isFinite(size)) throw new BusError("bad-params", "cursor / limit: not a number");
  if (start < 0 || size < 1) throw new BusError("bad-params", "cursor / limit: out of range");
  const from = Math.trunc(start);
  const to = from + Math.trunc(size);
  return to < items.length ? { items: items.slice(from, to), next: String(to) } : { items: items.slice(from, to) };
}

type Params = Record<string, any>;

/** The bus service of one or more source kinds (every call carries `kind`). */
class SourceService {
  readonly name: string;
  readonly jobs: Jobs;
  readonly kinds = new Map<string, Source>();
  readonly sessions = new Map<string, { source: Source; session: Session }>();

  constructor(name: string, jobs: Jobs) {
    this.name = name;
    this.jobs = jobs;
  }

  methods(): Record<string, (params: any) => unknown> {
    const bound = (method: (params: Params, job: Job) => Awaitable<unknown>, missing = "not-found") =>
      (params: unknown) => this.jobs.run((job) => method.call(this, plain(params) ? params : {}, job), { missing });
    return {
      open: bound(this.open, "unavailable"), list: bound(this.list), describe: bound(this.describe),
      thumbnail: bound(this.thumbnail), fetch: bound(this.fetch), close: bound(this.close),
      poll: (params: unknown) => this.jobs.poll(params), cancel: (params: unknown) => this.jobs.cancel(params),
    };
  }

  session(params: Params): { source: Source; session: Session } {
    const handle = need(params, "handle");
    const found = this.sessions.get(handle);
    if (!found) throw new BusError("not-found", `unknown handle ${JSON.stringify(handle)}`);
    return found;
  }

  async open(params: Params, job: Job): Promise<unknown> {
    const kind = params.kind;
    const source = kind !== undefined && kind !== null ? this.kinds.get(kind) : this.kinds.size === 1 ? [...this.kinds.values()][0] : undefined;
    if (!source) throw new BusError("bad-params", `kind: ${this.name} offers ${[...this.kinds.keys()].sort().join(", ")}, not ${JSON.stringify(kind ?? null)}`);
    const location = need(params, "location");
    const options = params.options ?? {};
    if (!plain(options)) throw new BusError("bad-params", "options: an object is needed");
    const cache = need(params, "cache");
    if (!isFolder(cache)) throw new BusError("bad-params", "cache: must be an existing folder");
    const session = new Session(`${source.kind}-${randomBytes(8).toString("hex")}`, source.kind, location, options, cache);
    session.job = job;                              // for progress while a long open runs
    const answered = await source.open(session);
    session.job = null;
    if (plain(answered)) {                          // open may also answer the members as an object
      for (const key of ["title", "revision", "license", "counts"] as const) if (answered[key] !== undefined && answered[key] !== null) (session as Record<string, unknown>)[key] = answered[key];
    }
    job.check();
    this.sessions.set(session.handle, { source, session });
    const result: Params = { handle: session.handle, title: session.title || path.basename(location.replace(/\/+$/, "")) || location };
    if (session.revision !== null && session.revision !== undefined) result.revision = String(session.revision);
    if (session.license) result.license = session.license;
    if (session.counts) result.counts = session.counts;
    else if (session._items) {
      const byType: Record<string, number> = {};
      for (const one of session._items) byType[one.type] = (byType[one.type] ?? 0) + 1;
      result.counts = { items: session._items.length, byType };
    }
    return result;
  }

  async list(params: Params): Promise<unknown> {
    const { source, session } = this.session(params);
    const folderPath = params.path ?? "";
    const types = params.types?.length ? params.types : null;
    if (typeof folderPath !== "string" || (types !== null && !Array.isArray(types))) throw new BusError("bad-params", "path: a string, types: an array");
    const listed = await source.list(session, folderPath.replace(/^\/+|\/+$/g, ""), params.query || null, types);
    const [items, folders] = Array.isArray(listed) ? listed : [listed.items, listed.folders];
    const paged = page([...items], params.cursor, params.limit);
    return paged.next === undefined ? { items: paged.items, folders: [...(folders ?? [])] } : { items: paged.items, folders: [...(folders ?? [])], next: paged.next };
  }

  async describe(params: Params): Promise<unknown> {
    const { source, session } = this.session(params);
    const described = { ...(await source.describe(session, await source.item(session, need(params, "id")))) };
    described.dependsOn ??= [];
    return described;
  }

  async thumbnail(params: Params): Promise<unknown> {
    const { source, session } = this.session(params);
    const found = await source.item(session, need(params, "id"));
    const into = need(params, "into");
    if (found.thumbnail === false) return { path: null };
    const made = await source.thumbnail(session, found, typeof params.size === "number" ? Math.trunc(params.size) : 256, into);
    if (!made) return { path: null };
    const full = path.resolve(into, made);
    inside(into, full, "thumbnail");
    return { path: full };
  }

  async fetch(params: Params, job: Job): Promise<unknown> {
    const { source, session } = this.session(params);
    const ids: unknown[] = need(params, "ids", "array", true);
    const into = need(params, "into");
    const items: Item[] = [];
    for (const id of ids) items.push(await source.item(session, String(id)));       // an unknown id fails before anything is written
    mkdirSync(into, { recursive: true });
    const files = [];
    for (const entry of (await source.fetch(session, items, into, job)) ?? []) {
      const relative = inside(into, String(entry.path), "fetch");
      job.wrote(path.join(into, relative));
      files.push({ id: entry.id, path: relative, format: entry.format || formatOf(relative), role: entry.role || "main" });
    }
    return { files };
  }

  async close(params: Params): Promise<unknown> {
    const found = this.sessions.get(params.handle);
    if (found) {
      this.sessions.delete(params.handle);
      await found.source.close(found.session);
    }
    return {};
  }
}

// ---- importers ----

/** What one dependency of the imported item became: `dep.asset("texture")` is the project-relative path of its
 * imported file, `dep.raw()` its fetched raw file (absolute, in the cache). */
export class Dep {
  readonly data: Params;
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly assets: { path: string; type: string }[];
  readonly raws: { path: string; format: string; role?: string }[];

  constructor(data: Params) {
    this.data = data;
    this.id = data.id;
    this.name = data.name;
    this.type = data.type;
    this.assets = data.assets ?? [];
    this.raws = data.raw ?? [];
  }

  asset(type?: string | null): string | null {
    return this.assets.find((one) => !type || one.type === type)?.path ?? null;
  }

  raw(role = "main", format?: string | null): string | null {
    return this.raws.find((one) => (one.role || "main") === role && (!format || one.format === format))?.path ?? null;
  }
}

export interface ProducedAsset { path: string; type: string; main?: boolean }

/** What `import(job)` is given: the contract's params as members, and helpers that build the answer. */
export class ImportJob extends Job {
  readonly params: Params;
  readonly importer: string;
  /** The raw file (read-only: it lives in the cache). */
  readonly file: string;
  readonly format: string;
  /** Write the engine files here. */
  readonly into: string;
  /** The project folder `into` stands for. */
  readonly target: string;
  readonly options: Record<string, any>;
  readonly item: { id?: string; name?: string; path?: string; type?: string; [more: string]: unknown };
  readonly source: { id?: string; kind?: string };
  /** The item's other raw files (sidecars). */
  readonly siblings: { path: string; format: string; role?: string }[];
  readonly deps: Dep[];
  /** The item's name: every produced file is named after it. */
  readonly name: string;
  assets: ProducedAsset[] = [];
  warnings: string[] = [];

  constructor(params: Params) {
    super();
    this.params = params;
    this.importer = params.importer ?? "";
    this.file = params.file;
    this.format = String(params.format || formatOf(this.file)).toLowerCase();
    this.into = params.into;
    this.target = String(params.target ?? "").replace(/^\/+|\/+$/g, "");
    this.options = params.options ?? {};
    this.item = params.item ?? {};
    this.source = params.source ?? {};
    this.siblings = params.siblings ?? [];
    this.deps = (params.deps ?? []).map((one: Params) => new Dep(one));
    this.name = this.item.name || path.basename(this.file, path.extname(this.file));
  }

  option<T = any>(name: string, fallback?: T): T {
    const value = this.options[name];
    return value === undefined || value === null ? (fallback as T) : value;
  }

  /** The absolute path of a file to write: `path(".png")` is `<into>/<item name>.png` (every produced file is named
   * after the item), `path("textures/a.png")` a name of your own. It is removed if the job is cancelled; with
   * `type` it is also named in the answer (`main: true`: the asset that stands for the item). */
  path(name: string, more: { type?: string | null; main?: boolean } = {}): string {
    const relative = name.startsWith(".") ? this.name + name : name;
    const full = path.join(this.into, relative);
    inside(this.into, full, "import");
    mkdirSync(path.dirname(full), { recursive: true });
    this.wrote(full);
    if (more.type) this.asset(relative, more.type, more.main);
    return full;
  }

  /** Write bytes or text as `path(name)`; `type` defaults to the usual one for the extension. */
  write(name: string, data: string | Uint8Array, more: { type?: string | null; main?: boolean } = {}): string {
    const full = this.path(name, { type: more.type || typeOf(formatOf("x" + name)), main: more.main });
    writeFileSync(full, data);
    return full;
  }

  /** Name a produced file (absolute, or relative to `into`) in the answer. */
  asset(file: string, type: string, main = false): void {
    const entry: ProducedAsset = { path: inside(this.into, file, "import"), type };
    if (main) entry.main = true;
    this.assets = [...this.assets.filter((one) => one.path !== entry.path), entry];
  }

  warn(text: unknown): void { this.warnings.push(String(text)); }

  /** How a produced file names another one: project-relative (`<target>/wood.png`). */
  targetPath(relative: string): string {
    const rest = relative.replace(/^\/+/, "");
    return this.target ? `${this.target}/${rest}` : rest;
  }

  /** The path of a sibling raw file (a sidecar) by format and / or role, or null. */
  sibling(want: { format?: string; role?: string } = {}): string | null {
    return this.siblings.find((one) => (!want.format || one.format === want.format) && (!want.role || one.role === want.role))?.path ?? null;
  }

  /** The dependency with this item id (or name, or type), or null. */
  dep(want: { id?: string; name?: string; type?: string } = {}): Dep | null {
    return this.deps.find((one) => (!want.id || one.id === want.id) && (!want.type || one.type === want.type)
      && (!want.name || String(one.name).toLowerCase() === want.name.toLowerCase())) ?? null;
  }
}

/** What `probe` may return: yes / no, `[false, "reason"]`, `[true, {details}]`, or the contract's object. */
export type ProbeAnswer = boolean | [boolean, unknown] | { ok: boolean; type?: string; details?: Record<string, unknown>; reason?: string } | void;
export interface ImporterDeclaration {
  id: string; title: string; service: string; version: string; formats: string[]; produces: string; priority: number;
  conformance?: { files: Record<string, string> };
}

/** The members of an importer: `id`, `formats`, and `import(job)` (`importFile(job)` is accepted too). */
export interface ImporterDefinition {
  id: string;
  title?: string;
  formats: string[];
  produces?: string;
  version?: string;
  priority?: number;
  service?: string;
  conformance?: { files: Record<string, string> };
  probe?(file: string, format: string): Awaitable<ProbeAnswer>;
  import?(job: ImportJob): Awaitable<unknown>;
  importFile?(job: ImportJob): Awaitable<unknown>;
  [more: string]: unknown;
}

/** An importer: one foreign format into engine files. Extend it (or pass a plain object to `plugin.importer`), set
 * `id`, `formats` and `produces`, write `import(job)` (see `ImportJob`) and, where the extension does not say
 * enough, `probe(file, format)`. */
export class Importer {
  id = "";
  title = "";
  formats: string[] = [];
  produces = "other";
  /** Change it and assets imported with the old one are offered again. */
  version = "1";
  priority = 0;
  /** Default: `import-<id>`; several importers may share one service. */
  service?: string;
  /** `{files: {"<format>": "<relative to the plugin folder>"}}` for `agpu-assets conformance`. */
  conformance?: { files: Record<string, string> };

  /** Cheap: look at the header, do not convert. */
  probe(_file: string, _format: string): Awaitable<ProbeAnswer> { return true; }

  import(job: ImportJob): Awaitable<unknown> {
    const other = (this as unknown as ImporterDefinition).importFile;
    if (typeof other === "function") return other.call(this, job);
    throw new Error(`${this.constructor === Importer ? `importer ${this.id}` : this.constructor.name}: write import(job)`);
  }

  /** This importer's entry of `importers` in plugin.json. */
  declaration(): ImporterDeclaration {
    const made: ImporterDeclaration = {
      id: this.id, title: this.title || this.id, service: this._service(), version: String(this.version),
      formats: [...this.formats], produces: this.produces, priority: this.priority,
    };
    if (this.conformance) made.conformance = this.conformance;
    return made;
  }

  /** @internal */ _service(): string { return this.service || "import-" + this.id; }
}

class ImporterService {
  readonly name: string;
  readonly jobs: Jobs;
  readonly importers = new Map<string, Importer>();

  constructor(name: string, jobs: Jobs) {
    this.name = name;
    this.jobs = jobs;
  }

  methods(): Record<string, (params: any) => unknown> {
    return {
      probe: (params: unknown) => this.probe(plain(params) ? params : {}),
      import: (params: unknown) => this.run(plain(params) ? params : {}),
      poll: (params: unknown) => this.jobs.poll(params), cancel: (params: unknown) => this.jobs.cancel(params),
    };
  }

  pick(params: Params): Importer {
    const id = params.importer;
    const found = id !== undefined && id !== null ? this.importers.get(id) : this.importers.size === 1 ? [...this.importers.values()][0] : undefined;
    if (!found) throw new BusError("bad-params", `importer: ${this.name} offers ${[...this.importers.keys()].sort().join(", ")}, not ${JSON.stringify(id ?? null)}`);
    return found;
  }

  async probe(params: Params): Promise<unknown> {
    const importer = this.pick(params);
    const file = need(params, "file");
    if (!isFile(file)) return { ok: false, reason: `no such file: ${file}` };
    let answer: ProbeAnswer;
    try {
      answer = await importer.probe(file, String(params.format || formatOf(file)).toLowerCase());
    } catch (error) {
      if (error instanceof BusError) throw error;
      return { ok: false, reason: String((error as Error)?.message || (error as Error)?.name || error) };   // a file it cannot read is a "no"
    }
    if (plain(answer)) return answer;
    if (Array.isArray(answer)) return answer[0] ? { ok: true, type: importer.produces, details: answer[1] } : { ok: false, reason: String(answer[1]) };
    return answer ? { ok: true, type: importer.produces } : { ok: false, reason: "not a file this importer reads" };
  }

  async run(params: Params): Promise<unknown> {
    const importer = this.pick(params);
    const file = need(params, "file");
    const into = need(params, "into");
    if (!isFile(file)) throw new BusError("not-found", `no such file: ${file}`);
    mkdirSync(into, { recursive: true });
    const job = new ImportJob(params);
    return this.jobs.run(async () => {
      const answered = await importer.import(job);
      if (plain(answered) && Array.isArray(answered.assets)) {
        for (const one of answered.assets) job.asset(one.path, one.type, !!one.main);
        for (const warning of answered.warnings ?? []) job.warn(warning);
      }
      if (!job.assets.length) throw new BusError("plugin-error", `importer ${importer.id} produced no asset`);
      if (!job.assets.some((one) => one.main)) job.assets[0].main = true;
      return { assets: job.assets, warnings: job.warnings };
    }, { job });
  }
}

// ---- registering on a plugin, and plugin.json ----

/** @internal What `plugin._assets` holds. */
export interface AssetsState { jobs: Jobs; sources: Map<string, SourceService>; importers: Map<string, ImporterService> }

function shared(plugin: Plugin): AssetsState {
  return (plugin._assets ??= { jobs: new Jobs(), sources: new Map(), importers: new Map() });
}

/** The `Jobs` that run this plugin's source and importer calls (its `quick` can be set). */
export function jobsOf(plugin: Plugin): Jobs { return shared(plugin).jobs; }

function instance<T extends object>(target: unknown, base: new () => T, what: string): T {
  if (typeof target === "function") target = new (target as new () => T)();
  if (target instanceof base) return target;
  if (!plain(target)) throw new TypeError(`expected ${what} (an instance, a subclass or a plain object), got ${String(target)}`);
  return Object.assign(new base(), target);         // a plain object: its members over the defaults
}

/** @internal `plugin.source(x)` */
export function registerSource(plugin: Plugin, target: unknown): Source {
  const source = instance(target, Source, "a Source");
  if (!source.kind) throw new Error(`${source._name()}: set \`kind\``);
  const state = shared(plugin);
  let service = state.sources.get(source._service());
  if (!service) {
    service = new SourceService(source._service(), state.jobs);
    state.sources.set(service.name, service);
    plugin.service(service.name, service.methods());
  }
  service.kinds.set(source.kind, source);
  return source;
}

/** @internal `plugin.importer(x)` */
export function registerImporter(plugin: Plugin, target: unknown): Importer {
  const importer = instance(target, Importer, "an Importer");
  if (!importer.id || !importer.formats.length) throw new Error(`${importer.constructor.name}: set \`id\` and \`formats\``);
  const state = shared(plugin);
  let service = state.importers.get(importer._service());
  if (!service) {
    service = new ImporterService(importer._service(), state.jobs);
    state.importers.set(service.name, service);
    plugin.service(service.name, service.methods());
  }
  service.importers.set(importer.id, importer);
  return importer;
}

export interface Declarations {
  provides: { service: string; methods: string[] }[];
  assetSources: SourceDeclaration[];
  importers: ImporterDeclaration[];
}

/** What plugin.json must hold for the sources and importers registered on this plugin: its `provides` entries
 * (services with their methods), `assetSources` and `importers`. */
export function declarations(plugin: Plugin): Declarations {
  const state = shared(plugin);
  const made: Declarations = { provides: [], assetSources: [], importers: [] };
  for (const [name, service] of state.sources) {
    made.provides.push({ service: name, methods: [...SOURCE_METHODS] });
    for (const source of service.kinds.values()) made.assetSources.push(source.declaration());
  }
  for (const [name, service] of state.importers) {
    made.provides.push({ service: name, methods: [...IMPORTER_METHODS] });
    for (const importer of service.importers.values()) made.importers.push(importer.declaration());
  }
  return made;
}

const entries = (value: unknown): Params[] => (Array.isArray(value) ? value.filter(plain) : []);

/** What plugin.json lacks or says differently from the code, one line each (empty = it matches). The missing
 * entries are given as JSON, ready to paste. */
export function missing(plugin: Plugin, manifest: Manifest | Record<string, unknown> = plugin.manifest): string[] {
  const wanted = declarations(plugin);
  const problems: string[] = [];
  const provided = new Map(entries(manifest.provides).map((one) => [one.service, new Set<string>(one.methods ?? [])]));
  for (const entry of wanted.provides) {
    const have = provided.get(entry.service);
    const lacking = entry.methods.filter((method) => !have?.has(method));
    if (!have) problems.push(`"provides" needs ${JSON.stringify(entry)}`);
    else if (lacking.length) problems.push(`"provides": service ${entry.service} needs the methods ${lacking.join(", ")}`);
  }
  const kinds = new Map(entries(manifest.assetSources).map((one) => [one.kind, one]));
  for (const entry of wanted.assetSources) {
    const have = kinds.get(entry.kind);
    if (!have) problems.push(`"assetSources" needs ${JSON.stringify(entry)}`);
    else if (have.service !== entry.service) problems.push(`"assetSources": kind ${entry.kind} must name the service ${entry.service}`);
  }
  const ids = new Map(entries(manifest.importers).map((one) => [one.id, one]));
  for (const entry of wanted.importers) {
    const have = ids.get(entry.id);
    if (!have) {
      problems.push(`"importers" needs ${JSON.stringify(entry)}`);
      continue;
    }
    for (const key of ["service", "version", "formats", "produces"] as const) {
      const same = key === "formats"
        ? JSON.stringify([...(have.formats ?? [])].sort()) === JSON.stringify([...entry.formats].sort())
        : (have[key] ?? (key === "version" ? entry.version : undefined)) === entry[key];
      if (!same) problems.push(`"importers": ${entry.id} must say "${key}": ${JSON.stringify(entry[key])}`);
    }
  }
  return problems;
}

/** Print what plugin.json lacks for the registered sources and importers to the host log (stderr). The host calls
 * this once the plugin has loaded. */
export function report(plugin: Plugin): void {
  if (!plugin._assets) return;
  for (const line of missing(plugin)) console.error(`[agpu] plugin ${plugin.id}: plugin.json ${line}`);
}

/** plugin.json with the declarations put in: entries of the same service / kind / id are replaced (their
 * `conformance`, `options` and `title` are kept where the code says nothing), others stay. */
export function merge(manifest: Record<string, unknown>, wanted: Declarations): Record<string, unknown> {
  const out: Record<string, unknown> = { ...manifest };
  for (const [key, name] of [["provides", "service"], ["assetSources", "kind"], ["importers", "id"]] as const) {
    const existing = entries(out[key]);
    for (const entry of wanted[key] as Params[]) {
      const at = existing.findIndex((one) => one[name] === entry[name]);
      if (at < 0) {
        existing.push(entry);
        continue;
      }
      const old = existing[at];
      const fresh = { ...old, ...entry };
      if (key === "provides") fresh.methods = [...(old.methods ?? []), ...entry.methods.filter((method: string) => !(old.methods ?? []).includes(method))];
      existing[at] = fresh;
    }
    if (existing.length) out[key] = existing;
  }
  return out;
}
