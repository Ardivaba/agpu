// Poly Haven (polyhaven.com) as an asset source: about 500 models, 900 PBR texture sets and 1000 HDRIs, all CC0,
// behind a documented public API (https://api.polyhaven.com, https://github.com/Poly-Haven/Public-API).
//
// This file knows nothing about the bus: `PolyHaven` has the six methods of the asset source contract
// (editor-rs/CONTRACT.md, "Asset sources and importers (v0.1)") and talks to the network only through `Http`.
//
//   location   "https://polyhaven.com" (everything) or ".../models", ".../textures", ".../hdris" (one kind)
//   folders    models | textures | hdris, then the site's categories
//   item id    "<kind>/<the site's asset id>", e.g. "models/CheeseBox_01": the same on every machine, for good
//   licence    CC0 for the whole source; each item adds the credit line with its authors
//   revision   the site's `files_hash` of an asset: it changes when the asset's files do
//   fetch      model: its glTF at the chosen resolution (main) with the .bin and the textures (sidecars)
//              texture: the diffuse map (main), plus the maps named in the option `maps` (sidecars)
//              hdri: the .hdr at the chosen resolution
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Http, NetworkError } from "./http.ts";

const API = "https://api.polyhaven.com";
const KINDS = ["models", "textures", "hdris"] as const;
type Kind = (typeof KINDS)[number];
const TYPE_OF: Record<Kind, string> = { models: "model", textures: "texture", hdris: "texture" };
const FORMAT_OF: Record<Kind, string> = { models: "gltf", textures: "jpg", hdris: "hdr" };
const RESOLUTIONS = ["1k", "2k", "4k", "8k", "16k"];
const PAGE = 200;

export const LICENSE = {
  id: "CC0-1.0",
  name: "CC0 1.0 Universal (public domain dedication)",
  url: "https://polyhaven.com/license",
  redistributable: true,
  attribution: "Poly Haven (polyhaven.com), CC0",
};

export class SourceError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

type Asset = {
  name: string; type: number; categories?: string[]; category?: string; tags?: string[]; authors?: Record<string, string>;
  files_hash?: string; date_published?: number; polycount?: number; dimensions?: number[]; max_resolution?: number[];
  description?: string; thumbnail_url?: string;
};
type FileEntry = { url: string; size: number; md5: string; include?: Record<string, FileEntry> };
type Source = { kinds: Kind[]; assets: Record<Kind, Record<string, Asset>>; options: Record<string, unknown>; revision: string };

function categoriesOf(asset: Asset): string[] {
  if (asset.categories?.length) return asset.categories;
  return asset.category ? [asset.category.split("/")[0].trim()] : ["uncategorised"];
}

/** The folder an item is listed in: its kind and its first category that is not a collection. */
function folderOf(kind: Kind, asset: Asset): string {
  const categories = categoriesOf(asset);
  return `${kind}/${categories.find((c) => !c.startsWith("collection:")) ?? categories[0]}`;
}

function split(id: unknown): [Kind, string] {
  const [kind, name, ...rest] = String(id ?? "").split("/");
  if (!KINDS.includes(kind as Kind) || !name || rest.length) throw new SourceError("not-found", `no item '${id}' on Poly Haven`);
  return [kind as Kind, name];
}

function wrap<T>(work: Promise<T>): Promise<T> {
  return work.catch((error) => {
    if (error instanceof NetworkError) throw new SourceError("unavailable", error.message);
    throw error;
  });
}

export class PolyHaven {
  http: (cache: string) => Http;
  handles = new Map<string, Source & { http: Http }>();

  constructor(http: (cache: string) => Http = (cache) => new Http(cache)) {
    this.http = http;
  }

  // ---- open ---------------------------------------------------------------------------------------------------

  async open(params: { location?: string; options?: Record<string, unknown>; cache?: string }) {
    const { location, options = {}, cache } = params;
    if (!cache) throw new SourceError("bad-params", "cache: a folder to keep the site's answers in is needed");
    let url: URL;
    try {
      url = new URL(location ?? "https://polyhaven.com");
    } catch {
      throw new SourceError("bad-params", `location: '${location}' is not a URL (use https://polyhaven.com)`);
    }
    if (!/(^|\.)polyhaven\.com$/.test(url.hostname)) throw new SourceError("unavailable", `${url.hostname} is not Poly Haven (use https://polyhaven.com)`);
    const section = url.pathname.split("/").filter(Boolean)[0];
    if (section && !KINDS.includes(section as Kind)) throw new SourceError("unavailable", `Poly Haven has no section '${section}' (models, textures, hdris)`);
    const kinds = section ? [section as Kind] : [...KINDS];
    const http = this.http(cache);
    const assets = {} as Record<Kind, Record<string, Asset>>;
    const byType: Record<string, number> = {};
    const hash = createHash("sha1");
    for (const kind of kinds) {
      assets[kind] = await wrap(http.json<Record<string, Asset>>(`${API}/assets?t=${kind}`));
      byType[TYPE_OF[kind]] = (byType[TYPE_OF[kind]] ?? 0) + Object.keys(assets[kind]).length;
      for (const id of Object.keys(assets[kind]).sort()) hash.update(id + (assets[kind][id].files_hash ?? ""));
    }
    const handle = createHash("sha1").update(`${Date.now()}${Math.random()}`).digest("hex").slice(0, 24);
    const revision = hash.digest("hex").slice(0, 16);
    this.handles.set(handle, { kinds, assets, options, revision, http });
    return { handle, title: section ? `Poly Haven ${section}` : "Poly Haven", revision, license: LICENSE,
             counts: { items: Object.values(byType).reduce((a, b) => a + b, 0), byType } };
  }

  // ---- list ---------------------------------------------------------------------------------------------------

  list(params: { handle?: string; path?: string; query?: string; types?: string[]; cursor?: string; limit?: number }) {
    const source = this.source(params.handle);
    const at = (params.path ?? "").replace(/^\/+|\/+$/g, "");
    const [kindPart, ...categoryParts] = at ? at.split("/") : [];
    const category = categoryParts.join("/");
    if (kindPart && !source.kinds.includes(kindPart as Kind)) throw new SourceError("not-found", `no folder '${at}' in this source`);
    const words = (params.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const wanted = params.types?.length ? new Set(params.types) : undefined;
    const start = Number(params.cursor ?? 0) || 0;
    const limit = Math.max(1, Number(params.limit ?? PAGE) || PAGE);
    const found: { key: string; kind: Kind; id: string }[] = [];
    const folders = new Map<string, number>();
    for (const kind of source.kinds) {
      if (kindPart && kind !== kindPart) continue;
      if (wanted && !wanted.has(TYPE_OF[kind])) continue;
      for (const [id, asset] of Object.entries(source.assets[kind])) {
        const folder = folderOf(kind, asset);
        if (words.length) {
          // a search looks at the name, the id, the tags and the categories, at any depth below `path`
          if (category && folder !== `${kind}/${category}`) continue;
          const text = [asset.name, id, ...(asset.tags ?? []), ...categoriesOf(asset)].join(" ").toLowerCase();
          if (words.every((word) => text.includes(word))) found.push({ key: asset.name.toLowerCase() + id, kind, id });
        } else if (!at) {
          folders.set(kind, (folders.get(kind) ?? 0) + 1);
        } else if (!category) {
          folders.set(folder, (folders.get(folder) ?? 0) + 1);
        } else if (folder === at) {
          found.push({ key: asset.name.toLowerCase() + id, kind, id });
        }
      }
    }
    if (category && !words.length && !found.length) throw new SourceError("not-found", `no folder '${at}' in this source`);
    found.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const result: { items: unknown[]; folders: unknown[]; next?: string } = {
      items: found.slice(start, start + limit).map((f) => this.item(source, f.kind, f.id)),
      folders: start === 0 && !words.length
        ? [...folders].sort().map(([folder, count]) => ({ path: folder, name: folder.split("/").pop(), count: at ? count : 0 }))
        : [],
    };
    if (found.length > start + limit) result.next = String(start + limit);
    return result;
  }

  // ---- describe -----------------------------------------------------------------------------------------------

  async describe(params: { handle?: string; id?: string }) {
    const source = this.source(params.handle);
    const [kind, id] = split(params.id);
    const asset = this.asset(source, kind, id);
    const item = this.item(source, kind, id) as Record<string, unknown>;
    const chosen = this.files(source, kind, id, await this.fileTable(source, id, asset));
    item.dependsOn = [];
    item.files = chosen.map((f) => ({ name: path.basename(f.path), format: f.format, size: f.entry.size }));
    item.size = chosen.reduce((sum, f) => sum + f.entry.size, 0);
    const metadata: Record<string, string> = { page: `https://polyhaven.com/a/${id}`, authors: Object.keys(asset.authors ?? {}).join(", ") || "Poly Haven",
                                               categories: categoriesOf(asset).join(", ") };
    if (asset.tags?.length) metadata.tags = asset.tags.slice(0, 12).join(", ");
    if (asset.polycount) metadata.polygons = String(asset.polycount);
    if (asset.dimensions?.length === 3) metadata.size = asset.dimensions.map((mm) => (mm / 1000).toFixed(2)).join(" x ") + " m";
    if (asset.max_resolution) metadata["largest textures"] = asset.max_resolution.join(" x ");
    if (asset.date_published) metadata.published = new Date(asset.date_published * 1000).toISOString().slice(0, 10);
    metadata.resolution = chosen[0]?.resolution ?? "";
    item.metadata = metadata;
    return item;
  }

  // ---- thumbnail ----------------------------------------------------------------------------------------------

  async thumbnail(params: { handle?: string; id?: string; size?: number; into?: string }) {
    const source = this.source(params.handle);
    const [kind, id] = split(params.id);
    this.asset(source, kind, id);
    if (!params.into) return { path: null };
    // The site renders its thumbnails at any size asked: ask for one of a few, so that the cache is of use. Its image
    // server sometimes answers a .png address with a WebP picture (seen for width 128); the editor takes PNG and
    // JPEG, so such an answer is passed over and the next size is tried.
    const asked = Number(params.size ?? 256);
    const sizes = [128, 256, 512].filter((s) => s >= asked).concat([512, 256, 128, 64]).filter((s, i, all) => all.indexOf(s) === i);
    for (const size of sizes) {
      const target = path.join(params.into, `${kind}-${id}-${size}.png`);
      await wrap(source.http.download(`https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=${size}&height=${size}`, target));
      const head = fs.readFileSync(target).subarray(0, 4);
      if (head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) || (head[0] === 0xff && head[1] === 0xd8)) return { path: target };
      fs.rmSync(target, { force: true });
    }
    return { path: null };
  }

  // ---- fetch --------------------------------------------------------------------------------------------------

  async fetch(params: { handle?: string; ids?: string[]; into?: string }, signal?: AbortSignal, progress?: (done: number, total: number, message: string) => void) {
    const source = this.source(params.handle);
    if (!Array.isArray(params.ids) || !params.into) throw new SourceError("bad-params", "fetch needs ids (a list) and into (a folder)");
    const wanted: { item: string; path: string; format: string; role: string; entry: FileEntry }[] = [];
    for (const itemId of params.ids) {
      const [kind, id] = split(itemId);
      const asset = this.asset(source, kind, id);
      for (const file of this.files(source, kind, id, await this.fileTable(source, id, asset))) wanted.push({ item: itemId, ...file });
    }
    const files = [];
    for (const [index, file] of wanted.entries()) {
      signal?.throwIfAborted();
      progress?.(index, wanted.length, path.basename(file.path));
      await wrap(source.http.download(file.entry.url, path.join(params.into, file.path), file.entry.md5, signal));
      files.push({ id: file.item, path: file.path, format: file.format, role: file.role });
    }
    return { files };
  }

  // ---- close --------------------------------------------------------------------------------------------------

  close(params: { handle?: string }) {
    this.handles.delete(params.handle ?? "");
    return {};
  }

  // ---- helpers ------------------------------------------------------------------------------------------------

  private source(handle?: string) {
    const source = handle ? this.handles.get(handle) : undefined;
    if (!source) throw new SourceError("not-found", "unknown handle (the source must be opened again)");
    return source;
  }

  private asset(source: Source, kind: Kind, id: string): Asset {
    const asset = source.kinds.includes(kind) ? source.assets[kind][id] : undefined;
    if (!asset) throw new SourceError("not-found", `no item '${kind}/${id}' on Poly Haven`);
    return asset;
  }

  private item(source: Source, kind: Kind, id: string) {
    const asset = source.assets[kind][id];
    const authors = Object.keys(asset.authors ?? {}).join(", ");
    return { id: `${kind}/${id}`, name: id, title: asset.name, path: folderOf(kind, asset), type: TYPE_OF[kind], format: FORMAT_OF[kind],
             revision: asset.files_hash,
             license: { ...LICENSE, attribution: `${asset.name}${authors ? " by " + authors : ""} (polyhaven.com, CC0)` } };
  }

  /** The site's table of an asset's files; kept in the cache under the asset's files_hash, so asked once per version. */
  private fileTable(source: Source & { http: Http }, id: string, asset: Asset) {
    return wrap(source.http.json<Record<string, any>>(`${API}/files/${id}?h=${asset.files_hash ?? ""}`, 365 * 24 * 3600 * 1000));
  }

  /** Which of an asset's many files a fetch writes, for the mount's options. */
  private files(source: Source, kind: Kind, id: string, table: Record<string, any>) {
    const asked = String(source.options.resolution ?? "1k");
    const pick = (byResolution: Record<string, any> | undefined) => {
      if (!byResolution) return undefined;
      const order = [asked, ...RESOLUTIONS.filter((r) => r !== asked)];
      const resolution = order.find((r) => byResolution[r]);
      return resolution ? { resolution, formats: byResolution[resolution] } : undefined;
    };
    const out: { path: string; format: string; role: string; entry: FileEntry; resolution: string }[] = [];
    if (kind === "models") {
      const found = pick(table.gltf);
      const main: FileEntry | undefined = found?.formats.gltf;
      if (!found || !main) throw new SourceError("unavailable", `${id} has no glTF download on Poly Haven`);
      out.push({ path: `${id}/${path.basename(new URL(main.url).pathname)}`, format: "gltf", role: "main", entry: main, resolution: found.resolution });
      for (const [relative, entry] of Object.entries(main.include ?? {}))
        out.push({ path: `${id}/${relative}`, format: relative.split(".").pop()!.toLowerCase(), role: "sidecar", entry, resolution: found.resolution });
    } else if (kind === "textures") {
      const format = String(source.options.textureFormat ?? "jpg") === "png" ? "png" : "jpg";
      const maps = String(source.options.maps ?? "").split(/[\s,]+/).filter(Boolean);
      const base = ["Diffuse", "diff", "Color", "col_1", "coll1"].find((m) => table[m]) ?? Object.keys(table).find((m) => pick(table[m])?.formats.jpg);
      for (const [index, map] of [base, ...maps.filter((m) => m !== base)].entries()) {
        const found = map ? pick(table[map]) : undefined;
        const entry: FileEntry | undefined = found?.formats[format] ?? found?.formats.jpg ?? found?.formats.png;
        if (!found || !entry) {
          if (index === 0) throw new SourceError("unavailable", `${id} has no ${format} texture on Poly Haven`);
          continue;                                             // an extra map this texture does not have
        }
        const name = path.basename(new URL(entry.url).pathname);
        out.push({ path: `${id}/${name}`, format: name.split(".").pop()!.toLowerCase(), role: index === 0 ? "main" : "sidecar", entry, resolution: found.resolution });
      }
    } else {
      const found = pick(table.hdri);
      const entry: FileEntry | undefined = found?.formats.hdr;
      if (!found || !entry) throw new SourceError("unavailable", `${id} has no .hdr download on Poly Haven`);
      out.push({ path: `${id}/${path.basename(new URL(entry.url).pathname)}`, format: "hdr", role: "main", entry, resolution: found.resolution });
    }
    return out;
  }
}
