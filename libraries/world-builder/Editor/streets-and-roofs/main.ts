// Three npm packages behind one service: gen-city lays out streets, straight-skeleton (CGAL in WebAssembly) finds the
// ridges of a roof, ez-tree grows trees. The Python plugin asks; big answers go to a file it names.
import { writeFileSync } from "node:fs";
import { definePlugin } from "@agpu/editor";
import genCity from "gen-city";

// straight-skeleton and ez-tree are built for browsers: the few globals they touch while loading
const g = globalThis as any;
g.self ??= globalThis;
g.Image ??= class {};
const element = () => ({ addEventListener() {}, removeEventListener() {}, style: {}, getContext: () => null });
// (its WebAssembly loader also insists on a page: Electron's `process.type` is how it tells one from plain Node)
g.window ??= globalThis;
g.document ??= { currentScript: null, baseURI: "file:///" };
const type = (process as any).type;
(process as any).type = "renderer";
const { SkeletonBuilder } = ((m: any) => m.default ?? m)(await import("straight-skeleton"));
await SkeletonBuilder.init();
(process as any).type = type;
g.document = { createElementNS: element, createElement: element };
const { Tree } = await import("@dgreenheck/ez-tree");

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export default definePlugin((plugin) => {
  plugin.service("town-plan", {
    /** Streets as straight pieces on a grid of cells, the middle of the town at the middle of the grid. */
    async streets({ seed, cells, spacing, winding }: { seed: number; cells: number; spacing: number; winding: number }) {
      const next = random(seed);
      let best: number[][] = [], length = -1;
      for (let attempt = 0; attempt < 12; attempt++) {           // some seeds die out after two streets: keep the fullest
        const city = new genCity.City({ width: cells, height: cells });
        await city.generate({ mode: "SEED" as any, seed: Array.from({ length: 48 }, () => Math.floor(next() * 1000)),
          streetMinLength: spacing, probabilityIntersection: 0.34, probabilityTurn: winding * 0.12, probabilityStreetEnd: 0.0005 });
        const streets = city.getAllPaths().map((p: any) => { const { beg, end } = p.getPositions(); return [beg.x, beg.y, end.x, end.y]; });
        const total = streets.reduce((sum: number, s: number[]) => sum + Math.abs(s[2] - s[0]) + Math.abs(s[3] - s[1]), 0);
        if (total > length) { best = streets; length = total; }
      }
      return { streets: best };
    },

    /** For every outline (counter-clockwise): its roof as points [x, y, distance from the eaves] and faces over them. */
    roofs({ outlines }: { outlines: number[][][] }) {
      return { roofs: outlines.map((ring) => {
        try {
          const s = SkeletonBuilder.buildFromPolygon([[...ring, ring[0]]]);
          return s && { points: s.vertices.map((v: any) => Array.isArray(v) ? [v[0], v[1], v[2]] : [v.x, v.y, v.time]), faces: s.polygons };
        } catch { return null; }
      }) };
    },

    /** A tree as raw geometry in a JSON file: the branches and the leaves. */
    tree({ preset, seed, leaves, file }: { preset: string; seed: number; leaves: number; file: string }) {
      const tree: any = new Tree();
      tree.loadPreset(preset);
      const o = tree.options;
      o.seed = seed;
      o.branch.levels = Math.min(o.branch.levels, 2);            // a forest of these is drawn at once
      for (const k of Object.keys(o.branch.sections)) {
        o.branch.sections[k] = Math.max(2, Math.round(o.branch.sections[k] * 0.4));
        o.branch.segments[k] = Math.max(3, Math.round(o.branch.segments[k] * 0.45));
      }
      o.leaves.size *= 1 / Math.sqrt(leaves);
      o.leaves.count = Math.max(1, Math.round(o.leaves.count * leaves));
      tree.generate();
      const part = (mesh: any) => {
        const p = mesh.geometry;
        return { position: [...p.attributes.position.array], normal: [...p.attributes.normal.array],
          uv: [...p.attributes.uv.array], index: [...p.index.array] };
      };
      writeFileSync(file, JSON.stringify({ bark: part(tree.branchesMesh), leaves: part(tree.leavesMesh) }));
      return { file };
    },
  });
});
