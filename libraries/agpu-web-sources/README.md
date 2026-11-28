# agpu-web-sources

Websites with free-licence assets as asset sources: **Poly Haven** and **ambientCG**. First **Poly Haven**
(polyhaven.com): about 520 models, 870 PBR texture sets and 1000 HDRIs, all CC0, behind a documented public API
(`api.polyhaven.com`, https://github.com/Poly-Haven/Public-API). One TypeScript plugin,
`Editor/node/web-sources` (contract: `editor-rs/CONTRACT.md`, "Asset sources and importers (v0.1)").

```json
agpu.json of a project:
{ "libraries": { "agpu-web-sources": "path:../../libraries/agpu-web-sources",
                 "agpu-importers-common": "path:../../libraries/agpu-importers-common" },
  "sources":   [ { "id": "ph", "kind": "polyhaven", "location": "https://polyhaven.com",
                   "options": { "resolution": "1k" } } ] }
```

## What it does (`kind: polyhaven`, service `source-polyhaven`)

| | |
|---|---|
| location | `https://polyhaven.com` (everything) or `.../models`, `.../textures`, `.../hdris` (one kind) |
| folders | `models`, `textures`, `hdris`, then the site's categories |
| item id | `<kind>/<the site's asset id>` (`models/CheeseBox_01`): stable |
| search | `query` over name, id, tags and categories; `types`; paging |
| describe | the files a fetch would write with their sizes; authors, categories, tags, polygon count, real-world size, date, page |
| thumbnail | the site's rendered thumbnail (PNG) |
| fetch | **model**: its glTF at the chosen resolution (`main`) with its `.bin` and textures (`sidecar`), laid out as the glTF names them, so the model importer of agpu-importers-common turns it into one .glb with base colour, normal and ARM maps. **texture**: the diffuse map (`main`), plus the maps named in the option `maps` (`nor_gl`, `Rough`, `arm`, `AO`, `Displacement`...) as sidecars. **hdri**: the `.hdr` |
| options | `resolution` (`1k` default, `2k`, `4k`, `8k`; the nearest one the asset has), `textureFormat` (`jpg` / `png`), `maps` |
| licence | the source's is CC0-1.0 (`redistributable: true`, url https://polyhaven.com/license); every item adds its credit line, `<asset> by <authors> (polyhaven.com, CC0)`, which lands in `assets.lock` and in `agpu-assets asset where` / `export-set --attribution` |
| revision | per item the site's `files_hash`; for the source a hash over all of them: an asset the site updates is offered for re-import |

## ambientCG (`kind: ambientcg`, service `source-ambientcg`; `ambientcg.ts`, `zip.ts`)

ambientCG (ambientcg.com): about 2050 PBR materials and 440 HDRIs, all CC0, behind its documented API v2
(`https://ambientcg.com/api/v2/full_json`, https://docs.ambientcg.com/api/), no key.

| | |
|---|---|
| location | `https://ambientcg.com` (materials and HDRIs) or `.../materials`, `.../hdris` |
| folders | `materials`, `hdris`, then the site's display category (Bricks, Wood, Fabric...) |
| item id | `<kind>/<the site's asset id>` (`materials/Bricks076`): stable |
| search | `query` over display name, id, tags, category; `types`; paging |
| describe | the zip a fetch takes (name, size), maps, tags, real-world size, release date, page |
| thumbnail | the site's PNG preview at the nearest size (64 to 1024) |
| fetch | the site hands out one zip per resolution and format: it is downloaded into the mount's cache once (its size checked against the site's), then **material**: the Color map (`main`) and the maps named in the option `maps` (`normal` = NormalGL, `roughness`, `ao`, `metalness`, `displacement`, `opacity`, `emission`) as sidecars; **HDRI**: the `.hdr` (an `.exr`, which the engine does not read, only when there is none) |
| options | `resolution` (`1k` default; the nearest the asset has), `textureFormat` (`jpg` / `png`), `maps` |
| licence | CC0-1.0 for the source (`redistributable: true`); each item adds `<name> (ambientcg.com, CC0)` (not required by CC0; kept for credits lists) |
| revision | per item: release date and the size of the chosen zip |
| zip | `zip.ts`: a 50-line reader of the central directory on Node's own `zlib` (stored and deflated entries): no package added |

The API's `type=3DModel` filter is not honoured (it answers materials), so ambientCG's models are not offered.

## Being a polite client (`http.ts`)

- **User-Agent**: `agpu-web-sources/0.1.0 (A&GPU editor asset source plugin)`: the application's name, as the API asks;
  nothing about the user, the project or the machine in any request (a test checks every request's address and
  headers for the user name, host name, home folder and working folder).
- **Rate**: at most 2 requests at a time and 4 per second (p-queue).
- **Cache** (in the mount's cache folder): API answers for a day, an asset's file table for as long as its
  `files_hash` stays; downloaded files for good, named by the site's MD5 and checked against it (a damaged download is
  refused and not kept). The second import of an asset makes no request.
- **Without the network**: what was seen before still lists, describes and fetches from the cache (stale answers are
  used when the site cannot be reached); a first visit answers `unavailable` with the host's name.
- `open` and `fetch` answer `{pending, job}` when the network takes longer than 1.5 s (`poll`, `cancel`).

## Limits

- Models arrive as the site's glTF: fine for the engine. Its `.blend`, `.fbx` and USD downloads are not offered.
- A texture set is one `texture` item (its diffuse map), not a material: the engine's scene materials take a base
  colour texture only (see docs/libraries-and-asset-sources.md). The other maps come along as sidecars on request and
  are copied beside it.
- HDRIs are listed and fetched as `.hdr`; the runtime reads the file, but has no image-based sky yet.
- The site's image server sometimes answers a thumbnail's `.png` address with WebP (seen at width 128): such an
  answer is passed over and another size is asked; with none left the item has no thumbnail.
- No login, no API key, nothing personal: sites that need a key are out of scope here.

## Other sites looked at

| site | licence | API | verdict |
|---|---|---|---|
| **Poly Haven** | CC0 | documented, no key, checksums per file | built |
| ambientCG | CC0 | documented v2 JSON API, no key; downloads are zip archives per material | **built** (materials, HDRIs; unzip on Node's zlib) |
| Kenney | CC0 | none: asset packs are zip downloads from web pages | no API to build on; a pack's unzipped folder works today with agpu-sources-folder |
| Sketchfab | per model (CC variants and others) | documented, but downloading needs the user's OAuth token | not built: needs credentials, and licences vary per model |

## Why TypeScript on Node

A web source is HTTP, JSON, streams, a queue and a cache. Node has `fetch`, `AbortSignal`, `crypto` and promises
built in, runs TypeScript as it is (no build step in the Node host), and npm has the small pieces around them:
`p-queue` (pinned in `package-lock.json`) is the rate limiter. The source is 250 lines, the HTTP layer 80.

## Build, test

Through the team's build lock (`lockf -k editor-rs/.build.lock <command>`), from this folder:

```sh
(cd Editor/node/web-sources && npm ci)                 # once: p-queue from package-lock.json
node --test tests/polyhaven.test.mjs tests/ambientcg.test.mjs   # 13 + 7 tests, OFFLINE (recorded fixtures; ambientCG: API pages and zips made in the test)
node tests/record.mjs                                  # re-records tests/fixtures from the live site (network)
../../editor-rs/target/debug/agpu-assets conformance Editor/node/web-sources   # live: polyhaven.com/models and ambientcg.com/hdris (each kind's conformance location)
```

`tests/fixtures/` (640 KB): answers recorded from the real API and CDN by `tests/record.mjs` through the plugin's own
HTTP layer: the three asset lists cut down to a few assets each, the file tables of one model, one texture and one
HDRI, the model `CheeseBox_01` at 1k (glTF, buffer, three textures) and its thumbnail. Poly Haven content, CC0
(`fixtures/LICENSE.md`). The tests' `fetch` serves these and throws for every other address, so a test that touched
the network would fail.

## Verified (28 Nov 2026)

- Offline: 13 tests pass (open and counts, sections, folders, search, paging, describe for the three kinds with
  options, thumbnails incl. the WebP case, fetch layout and checksums, no second download, a damaged download,
  cached-then-offline and first-visit-offline, the User-Agent and nothing personal in any request, handles).
- Live, through `agpu-assets` (registry + bus + Node host): mount of `https://polyhaven.com/models` (522 items), search,
  import of `models/CheeseBox_01` (5 raw files, 494 KB) through agpu-importers-common into one .glb (884 triangles,
  base colour + normal + ARM maps), `asset where` shows `CC0-1.0, redistributable` and the credit line with the
  author; rendered by the engine headless (0.24 m wide box, textured, no errors). Conformance against the live site:
  20 passed, 0 failed. There is no offline conformance location (the source is a website), so `plugin.json` names none.
