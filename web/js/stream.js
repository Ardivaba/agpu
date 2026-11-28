// Streamed assets: a game whose download is staged (tools/web/party-web.mjs) starts with what its first screen needs;
// the rest are EMPTY files in the runtime's file system (manifest.json "pending"), which the runtime shows as nothing
// instead of reporting missing. This module downloads them in the background, pack by pack, writes each file and tells
// the runtime (sgw_file_changed), which then takes it: the model appears, the sound plays.
//
// game/stream.json:
//   { "packs": [{ "name": "pool", "storey": 2, "bytes": N, "files": [{ "path": "/game/models/x.glb", "url": "game/models/x.glb.gz", "size": N }] }],
//     "follow": { "component": "Party", "field": "Floor" },   // optional: the level the game is on (an index compared with
//                                                             // a pack's "storey"): its pack and the next come first
//     "film": "/game/textures/tutorial-film.jpg",             // optional: ONE picture in memory that changes with the level:
//     "films": { "pool": "/game/textures/films/pool.jpg" },   // while level k is played the film file holds level k + 1's
//     "storeys": ["roof", "freezer", "pool", ...] }           // (films are 50 MB of GPU memory each: never all at once)
//
//   const stream = startStream({ game, base, fetchBytes, onProgress });
//   stream.state: { packs, done, bytes, loaded, current (pack name | null), level, finished, errors }
//   onProgress(state) after every file and pack.
const BATCH_MS = 2500;      // how often the game is asked which level it is on

export async function startStream({ game, base = "./", fetchBytes, query = "", onProgress = () => {} }) {
  const res = await fetch(base + "game/stream.json" + query);
  if (!res.ok) throw new Error(`game/stream.json: HTTP ${res.status}`);
  const stream = await res.json();
  const M = game.Module, FS = M.FS;
  const packs = (stream.packs || []).map((p) => ({ ...p, done: false }));
  const state = { packs: packs.length, done: 0, bytes: packs.reduce((n, p) => n + (p.bytes || 0), 0), loaded: 0, current: null, level: 0, finished: packs.length === 0, errors: [] };
  const filmPaths = new Set(Object.values(stream.films || {}));
  const filmBytes = new Map();     // film path -> bytes (kept by the page: only the one in use is the game's)
  let filmShown = null;

  const changed = (paths) => game.filesChanged(paths);
  const write = (path, data) => {
    const dir = path.slice(0, path.lastIndexOf("/"));
    if (dir) FS.mkdirTree(dir);
    FS.writeFile(path, data);
  };

  // ---- the film of the next level
  const filmFor = (level) => { const name = (stream.storeys || [])[level + 1]; return name && stream.films ? stream.films[name] : null; };
  const filmUrl = new Map();
  for (const p of packs) for (const f of p.files) if (filmPaths.has(f.path)) filmUrl.set(f.path, f.url);
  async function showFilm(level) {
    const path = filmFor(level);
    if (!stream.film || !path || path === filmShown) return;
    try {
      let data = filmBytes.get(path);
      if (!data) { data = await fetchBytes(base + filmUrl.get(path)); filmBytes.set(path, data); }
      if (filmFor(state.level) !== path) return;      // the game moved on while it came
      write(stream.film, data);
      await changed([stream.film]);
      filmShown = path;
    } catch (e) { state.errors.push(String(e && e.message || e)); }
  }
  // (the film the bundle starts with is the first level's)
  filmShown = filmFor(0);

  // ---- which level the game is on
  if (stream.follow && stream.follow.component) {
    const poll = async () => {
      if (game.stopped) return;
      try {
        const j = await game.component(stream.follow.component);
        const list = Array.isArray(j) ? j : j && (j.instances || j.components || j[stream.follow.component]);
        const v = list && list[0] ? +list[0][stream.follow.field] : NaN;
        if (isFinite(v) && v !== state.level) { state.level = v; onProgress(state); showFilm(v); }
      } catch { }
      if (!state.finished || stream.film) setTimeout(poll, BATCH_MS);
    };
    setTimeout(poll, BATCH_MS);
  }

  // ---- the packs: what every level shares first, then the level being played and the ones after it, then the rest
  const next = () => {
    const left = packs.filter((p) => !p.done);
    if (!left.length) return null;
    const rank = (p) => (p.name === "shared" ? -1 : p.storey >= state.level ? p.storey - state.level : 1000 + p.storey);
    return left.sort((a, b) => rank(a) - rank(b))[0];
  };
  (async () => {
    for (let pack; (pack = next());) {
      state.current = pack.name; onProgress(state);
      const queue = pack.files.slice(), written = [];
      let failed = false;
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (queue.length && !game.stopped) {
          const f = queue.shift();
          try {
            const data = await fetchBytes(base + f.url);
            if (filmPaths.has(f.path)) filmBytes.set(f.path, data);    // a film: the page's until its level comes
            else { write(f.path, data); written.push(f.path); }
            state.loaded += f.stored || 0;
          } catch (e) { failed = true; state.errors.push(`${f.url}: ${e && e.message || e}`); console.warn(`sgpu: ${f.url} did not arrive (${e && e.message || e})`); }
          onProgress(state);
        }
      }));
      if (game.stopped) return;
      try { if (written.length) await changed(written); } catch (e) { state.errors.push(String(e && e.message || e)); console.warn("sgpu: streamed files were not taken: " + (e && e.message || e)); }
      pack.done = true; pack.failed = failed; state.done++;
      console.log(`sgpu: pack ${pack.name} arrived (${pack.files.length} files${failed ? ", some missing" : ""}); ${state.done} / ${state.packs}`);
      onProgress(state);
    }
    state.current = null; state.finished = true; onProgress(state);
    console.log("sgpu: every pack has arrived");
  })();
  return { state, stream, showFilm };
}
