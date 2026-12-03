// ambientCG (ambientcg.com) as an asset source: about 2000 PBR materials and 440 HDRIs, all CC0, behind the site's
// documented API v2 (https://docs.ambientcg.com/api/, `/api/v2/full_json`). Same shape as polyhaven.ts: the six
// methods of the asset source contract, the network only through `Http` (one generic User-Agent, rate-limited,
// cached).
//
//   location   "https://ambientcg.com" (materials and HDRIs) or ".../materials", ".../hdris" (one kind)
//   folders    materials | hdris, then the site's display category (Bricks, Wood, Fabric...)
//   item id    "<kind>/<the site's asset id>", e.g. "materials/Bricks076": the same on every machine
//   licence    CC0 for the whole source; each item adds a credit line (not required by CC0, kept for the credits list)
//   revision   the asset's release date and the size of the chosen download: a re-released asset is offered again
//   fetch      the site hands out one .zip per resolution; it is downloaded into the cache once and the files are taken
//              out of it: material: the Color map (main) and the maps named in the option `maps` (sidecars);
//              HDRI: the .hdr (an .exr, which the engine does not read, only when there is no .hdr)
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Http, NetworkError } from "./http.ts";
import { SourceError } from "./polyhaven.ts";
import { entries } from "./zip.ts";

const API = "https://ambientcg.com/api/v2/full_json";
const KINDS = ["materials", "hdris"] as const;
type Kind = (typeof KINDS)[number];
const DATA_TYPE: Record<Kind, string> = { materials: "Material", hdris: "HDRI" };
const FORMAT_OF: Record<Kind, string> = { materials: "jpg", hdris: "hdr" };
const PAGE = 250;
/** Option `maps` words -> the suffix of the file in a material's zip. */
const MAPS: Record<string, string> = { normal: "NormalGL", roughness: "Roughness", ao: "AmbientOcclusion", metalness: "Metalness",
                                       displacement: "Displacement", opacity: "Opacity", normaldx: "NormalDX", emission: "Emission" };

export const LICENSE = {
  id: "CC0-1.0",
  name: "CC0 1.0 Universal (public domain dedication)",
  url: "https://docs.ambientcg.com/license/",
  redistributable: true,
  attribution: "ambientCG (ambientcg.com), CC0",
};

type Download = { downloadLink: string; fileName: string; size: number; filetype: string; attribute: string };
type Asset = {
  assetId: string; displayName?: string; displayCategory?: string | null; dataType: string; tags?: string[]; maps?: string[];
  releaseDate?: string; shortLink?: string; dimensionX?: number; dimensionY?: number; dimensionZ?: number;
  previewImage?: Record<string, string>;
  downloadFolders?: Record<string, { downloadFiletypeCategories?: Record<string, { downloads?: Download[] }> }>;
};
type Source = { kinds: Kind[]; assets: Record<Kind, Record<string, Asset>>; options: Record<string, unknown>; revision: string; http: Http };

function folderOf(kind: Kind, asset: Asset) {
  return `${kind}/${(asset.displayCategory || "uncategorised").trim()}`;
}

function split(id: unknown): [Kind, string] {
  const [kind, name, ...rest] = String(id ?? "").split("/");
  if (!KINDS.includes(kind as Kind) || !name || rest.length) throw new SourceError("not-found", `no item '${id}' on ambientCG`);
  return [kind as Kind, name];
}

function wrap<T>(work: Promise<T>): Promise<T> {
  return work.catch((error) => {
    if (error instanceof NetworkError) throw new SourceError("unavailable", error.message);
    throw error;
  });
}

export class AmbientCG {
  http: (cache: string) => Http;
  handles = new Map<string, Source>();

  constructor(http: (cache: string) => Http = (cache) => new Http(cache)) {
    this.http = http;
  }

  async open(params: { location?: string; options?: Record<string, unknown>; cache?: string }) {
    const { location, options = {}, cache } = params;
    if (!cache) throw new SourceError("bad-params", "cache: a folder to keep the site's answers in is needed");
    let url: URL;
    try {
      url = new URL(location ?? "https://ambientcg.com");
    } catch {
      throw new SourceError("bad-params", `location: '${location}' is not a URL (use https://ambientcg.com)`);
    }
    if (!/(^|\.)ambientcg\.com$/.test(url.hostname)) throw new SourceError("unavailable", `${url.hostname} is not ambientCG (use https://ambientcg.com)`);
    const section = url.pathname.split("/").filter(Boolean)[0];
    if (section && !KINDS.includes(section as Kind)) throw new SourceError("unavailable", `ambientCG has no section '${section}' here (materials, hdris)`);
    const kinds = section ? [section as Kind] : [...KINDS];
    const http = this.http(cache);
    const assets = {} as Record<Kind, Record<string, Asset>>;
    const hash = createHash("sha1");
    let items = 0;
    for (const kind of kinds) {
      assets[kind] = {};
      for (let offset = 0; ; offset += PAGE) {
        const page = await wrap(http.json<{ foundAssets: Asset[]; numberOfResults: number }>(
          `${API}?type=${DATA_TYPE[kind]}&limit=${PAGE}&offset=${offset}&sort=Alphabet&include=downloadData,previewData,tagData,displayData,dimensionsData,mapData`));
        for (const asset of page.foundAssets ?? []) if (asset.dataType === DATA_TYPE[kind]) assets[kind][asset.assetId] = asset;
        if (!page.foundAssets?.length || offset + PAGE >= page.numberOfResults) break;
      }
      items += Object.keys(assets[kind]).length;
      for (const id of Object.keys(assets[kind]).sort()) hash.update(id + (assets[kind][id].releaseDate ?? ""));
    }
    const handle = createHash("sha1").update(`${Date.now()}${Math.random()}`).digest("hex").slice(0, 24);
    const revision = hash.digest("hex").slice(0, 16);
    this.handles.set(handle, { kinds, assets, options, revision, http });
    const byType: Record<string, number> = { texture: items };
    return { handle, title: section ? `ambientCG ${section}` : "ambientCG", revision, license: LICENSE, counts: { items, byType } };
  }

  list(params: { handle?: string; path?: string; query?: string; types?: string[]; cursor?: string; limit?: number }) {
    const source = this.source(params.handle);
    const at = (params.path ?? "").replace(/^\/+|\/+$/g, "");
    const [kindPart, ...categoryParts] = at ? at.split("/") : [];
    const category = categoryParts.join("/");
    if (kindPart && !source.kinds.includes(kindPart as Kind)) throw new SourceError("not-found", `no folder '${at}' in this source`);
    const words = (params.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const wanted = params.types?.length ? new Set(params.types) : undefined;
    const start = Number(params.cursor ?? 0) || 0;
    const limit = Math.max(1, Number(params.limit ?? 200) || 200);
    const found: { key: string; kind: Kind; id: string }[] = [];
    const folders = new Map<string, number>();
    for (const kind of source.kinds) {
      if (kindPart && kind !== kindPart) continue;
      if (wanted && !wanted.has("texture")) continue;
      for (const [id, asset] of Object.entries(source.assets[kind])) {
        const folder = folderOf(kind, asset);
        if (words.length) {
          if (category && folder !== `${kind}/${category}`) continue;
          const text = [asset.displayName ?? "", id, ...(asset.tags ?? []), asset.displayCategory ?? ""].join(" ").toLowerCase();
          if (words.every((word) => text.includes(word))) found.push({ key: id.toLowerCase(), kind, id });
        } else if (!at) {
          folders.set(kind, (folders.get(kind) ?? 0) + 1);
        } else if (!category) {
          folders.set(folder, (folders.get(folder) ?? 0) + 1);
        } else if (folder === at) {
          found.push({ key: id.toLowerCase(), kind, id });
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

  describe(params: { handle?: string; id?: string }) {
    const source = this.source(params.handle);
    const [kind, id] = split(params.id);
    const asset = this.asset(source, kind, id);
    const item = this.item(source, kind, id) as Record<string, unknown>;
    const download = this.download(source, kind, asset);
    item.dependsOn = [];
    item.files = [{ name: download.fileName, format: "zip", size: download.size }];
    const metadata: Record<string, string> = { page: asset.shortLink ?? `https://ambientcg.com/a/${id}`, category: asset.displayCategory ?? "",
                                               download: `${download.fileName} (${(download.size / 1048576).toFixed(1)} MB, unpacked on fetch)` };
    if (asset.tags?.length) metadata.tags = asset.tags.slice(0, 12).join(", ");
    if (asset.maps?.length) metadata.maps = asset.maps.join(", ");
    if (asset.dimensionX && asset.dimensionY) metadata.size = `${(asset.dimensionX / 100).toFixed(2)} x ${(asset.dimensionY / 100).toFixed(2)} m`;
    if (asset.releaseDate) metadata.released = asset.releaseDate.slice(0, 10);
    item.metadata = metadata;
    return item;
  }

  async thumbnail(params: { handle?: string; id?: string; size?: number; into?: string }) {
    const source = this.source(params.handle);
    const [kind, id] = split(params.id);
    const asset = this.asset(source, kind, id);
    if (!params.into) return { path: null };
    const asked = Number(params.size ?? 256);
    const size = [64, 128, 256, 512, 1024].find((s) => s >= asked) ?? 1024;
    const url = asset.previewImage?.[`${size}-PNG`] ?? asset.previewImage?.["256-PNG"];
    if (!url) return { path: null };
    const target = path.join(params.into, `${kind}-${id}-${size}.png`);
    await wrap(source.http.download(url, target));
    const head = fs.readFileSync(target).subarray(0, 4);
    if (head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) || (head[0] === 0xff && head[1] === 0xd8)) return { path: target };
    fs.rmSync(target, { force: true });
    return { path: null };
  }

  async fetch(params: { handle?: string; ids?: string[]; into?: string }, signal?: AbortSignal, progress?: (done: number, total: number, message: string) => void) {
    const source = this.source(params.handle);
    if (!Array.isArray(params.ids) || !params.into) throw new SourceError("bad-params", "fetch needs ids (a list) and into (a folder)");
    const files = [];
    for (const [index, itemId] of params.ids.entries()) {
      signal?.throwIfAborted();
      const [kind, id] = split(itemId);
      const asset = this.asset(source, kind, id);
      const download = this.download(source, kind, asset);
      progress?.(index, params.ids.length, download.fileName);
      const zipPath = path.join(source.http.cache, "zips", download.fileName);
      fs.mkdirSync(path.dirname(zipPath), { recursive: true });
      await wrap(source.http.download(download.downloadLink, zipPath, undefined, signal));
      const zip = fs.readFileSync(zipPath);
      if (download.size && zip.length !== download.size) {
        fs.rmSync(path.join(source.http.cache, "files", createHash("sha1").update(download.downloadLink).digest("hex")), { force: true });
        throw new SourceError("unavailable", `${download.fileName} arrived damaged (${zip.length} bytes, the site says ${download.size}): fetch again`);
      }
      let inside;
      try {
        inside = entries(zip);
      } catch (error) {
        throw new SourceError("unavailable", `${download.fileName}: ${(error as Error).message}`);
      }
      const write = (entry: { name: string; read: () => Buffer }, role: string) => {
        const name = path.basename(entry.name);
        const target = path.join(params.into!, id, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, entry.read());
        files.push({ id: itemId, path: `${id}/${name}`, format: name.split(".").pop()!.toLowerCase(), role });
      };
      if (kind === "materials") {
        const map = (suffix: string) => inside.find((e) => new RegExp(`_${suffix}\\.(jpg|jpeg|png)$`, "i").test(e.name));
        const color = map("Color");
        if (!color) throw new SourceError("unavailable", `${download.fileName} holds no Color map`);
        write(color, "main");
        const wanted = String(source.options.maps ?? "").split(/[\s,]+/).filter(Boolean).map((m) => m.toLowerCase());
        for (const word of wanted) {
          const suffix = MAPS[word];
          const entry = suffix ? map(suffix) : undefined;
          if (entry) write(entry, "sidecar");
        }
      } else {
        const hdr = inside.find((e) => /\.hdr$/i.test(e.name)) ?? inside.find((e) => /\.exr$/i.test(e.name));
        if (!hdr) throw new SourceError("unavailable", `${download.fileName} holds no .hdr or .exr`);
        write(hdr, "main");
      }
    }
    return { files };
  }

  close(params: { handle?: string }) {
    this.handles.delete(params.handle ?? "");
    return {};
  }

  private source(handle?: string) {
    const source = handle ? this.handles.get(handle) : undefined;
    if (!source) throw new SourceError("not-found", "unknown handle (the source must be opened again)");
    return source;
  }

  private asset(source: Source, kind: Kind, id: string): Asset {
    const asset = source.kinds.includes(kind) ? source.assets[kind][id] : undefined;
    if (!asset) throw new SourceError("not-found", `no item '${kind}/${id}' on ambientCG`);
    return asset;
  }

  /** The zip a fetch takes: the mount's resolution (nearest the asset has) and, for materials, its image format. */
  private download(source: Source, kind: Kind, asset: Asset): Download {
    const all = Object.values(asset.downloadFolders ?? {}).flatMap((f) => Object.values(f.downloadFiletypeCategories ?? {}).flatMap((c) => c.downloads ?? []))
      .filter((d) => d.filetype === "zip");
    const resolution = String(source.options.resolution ?? "1k").toUpperCase();
    const format = String(source.options.textureFormat ?? "jpg").toUpperCase() === "PNG" ? "PNG" : "JPG";
    const order = ["1K", "2K", "4K", "8K", "12K", "16K"];
    const wantedOrder = [resolution, ...order.filter((r) => r !== resolution)];
    for (const r of wantedOrder) {
      const found = kind === "materials" ? all.find((d) => d.attribute === `${r}-${format}`) ?? all.find((d) => d.attribute.startsWith(`${r}-`)) : all.find((d) => d.attribute === r);
      if (found) return found;
    }
    throw new SourceError("unavailable", `${asset.assetId} has no zip download on ambientCG`);
  }

  private item(source: Source, kind: Kind, id: string) {
    const asset = source.assets[kind][id];
    const download = (() => { try { return this.download(source, kind, asset); } catch { return undefined; } })();
    return { id: `${kind}/${id}`, name: id, title: asset.displayName ?? id, path: folderOf(kind, asset), type: "texture", format: FORMAT_OF[kind],
             size: download?.size, revision: `${asset.releaseDate ?? ""}-${download?.size ?? 0}`,
             license: { ...LICENSE, attribution: `${asset.displayName ?? id} (ambientcg.com, CC0)` } };
  }
}
