// Four npm packages behind one service: osmtogeojson reads OpenStreetMap's answer (and its multipolygons), suncalc knows
// where the sun stands, straight-skeleton (CGAL in WebAssembly) finds roof ridges, ez-tree grows trees.
import { readFileSync, writeFileSync } from "node:fs";
import { definePlugin } from "@agpu/editor";
import osmtogeojson from "osmtogeojson";
import SunCalc from "suncalc";

// straight-skeleton and ez-tree are built for browsers: the few globals they touch while loading
const g = globalThis as any;
g.self ??= globalThis;
g.window ??= globalThis;
g.document ??= { currentScript: null, baseURI: "file:///" };
g.Image ??= class {};
const type = (process as any).type;
(process as any).type = "renderer";
const { SkeletonBuilder } = ((m: any) => m.default ?? m)(await import("straight-skeleton"));
await SkeletonBuilder.init();
(process as any).type = type;
const element = () => ({ addEventListener() {}, removeEventListener() {}, style: {}, getContext: () => null });
g.document = { createElementNS: element, createElement: element };
const { Tree } = await import("@dgreenheck/ez-tree");

export default definePlugin((plugin) => {
  plugin.service("mapwork", {
    /** OpenStreetMap's JSON in `file` -> one line per thing: kind, tags, and its rings / line / point as [lon, lat]. */
    read({ file, out }: { file: string; out: string }) {
      const made: any[] = [];
      for (const f of (osmtogeojson as any)(JSON.parse(readFileSync(file, "utf8"))).features) {
        const tags = f.properties?.tags ?? f.properties ?? {};
        const add = (shape: string, at: any) => made.push({ id: String(f.id), tags, shape, at });
        const { type, coordinates: c } = f.geometry;
        if (type === "Polygon") add("area", c);
        else if (type === "MultiPolygon") for (const p of c) add("area", p);
        else if (type === "LineString") add("line", c);
        else if (type === "MultiLineString") for (const l of c) add("line", l);
        else if (type === "Point") add("point", c);
      }
      writeFileSync(out, JSON.stringify(made));
      return { things: made.length };
    },

    /** For every outline (a list of rings: the outer counter-clockwise, holes clockwise): points [x, y, distance from the eaves], faces. */
    roofs({ outlines }: { outlines: number[][][][] }) {
      return { roofs: outlines.map((rings) => {
        try {
          const s = SkeletonBuilder.buildFromPolygon(rings.map((r) => [...r, r[0]]));
          return s && { points: s.vertices.map((v: any) => [v[0], v[1], v[2]]), faces: s.polygons };
        } catch { return null; }
      }) };
    },

    /** Where the sun is: height above the horizon and bearing (both in degrees, the bearing clockwise from north). */
    sun({ lat, lon, hour, day }: { lat: number; lon: number; hour: number; day: string }) {
      const at = new Date(Date.parse(`${day}T00:00:00Z`) + (hour - lon / 15) * 3600_000);   // solar time, near enough to the clock
      const p = SunCalc.getPosition(at, lat, lon);
      return { height: (p.altitude * 180) / Math.PI, bearing: ((p.azimuth * 180) / Math.PI + 180) % 360 };
    },

    tree({ preset, seed, file }: { preset: string; seed: number; file: string }) {
      const tree: any = new Tree();
      tree.loadPreset(preset);
      const o = tree.options;
      o.seed = seed;
      o.branch.levels = Math.min(o.branch.levels, 2);            // a wood of these is drawn at once
      for (const k of Object.keys(o.branch.sections)) {
        o.branch.sections[k] = Math.max(2, Math.round(o.branch.sections[k] * 0.4));
        o.branch.segments[k] = Math.max(3, Math.round(o.branch.segments[k] * 0.45));
      }
      tree.generate();
      const part = (mesh: any) => {
        const p = mesh.geometry;
        return { position: [...p.attributes.position.array], normal: [...p.attributes.normal.array], index: [...p.index.array] };
      };
      writeFileSync(file, JSON.stringify({ bark: part(tree.branchesMesh), leaves: part(tree.leavesMesh) }));
      return { file };
    },
  });
});
