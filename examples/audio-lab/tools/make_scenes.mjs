// The audio lab's scenes, built from code so each one is exact and every variant the harness needs (a bigger
// shoebox, the same room in another material) is one call: `node tools/make_scenes.mjs` writes ../scenes/*.json.
// `import { buildScene } from "./make_scenes.mjs"` gives the harness the same builder with options.
//
// Scene space is the scene file's: metres, Y up, the camera looks down -Z by default. The camera is the listener
// (ears at 1.6 m). Every surface's material carries an "acoustic" name (concrete, plaster, carpet, wood, curtain,
// glass, stone, grass, asphalt, metal, brick); a variant can override it per entity with "acoustic" too.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// what each surface looks like; "acoustic" is the acoustic material the simulation reads
export const MATERIALS = {
  concrete: { color: [0.52, 0.52, 0.5, 1], roughness: 0.85 },
  plaster:  { color: [0.86, 0.84, 0.8, 1], roughness: 0.9 },
  carpet:   { color: [0.45, 0.12, 0.12, 1], roughness: 1 },
  wood:     { color: [0.55, 0.36, 0.2, 1], roughness: 0.6 },
  curtain:  { color: [0.16, 0.2, 0.42, 1], roughness: 1 },
  glass:    { color: [0.7, 0.85, 0.95, 0.3], roughness: 0.05 },
  stone:    { color: [0.72, 0.66, 0.55, 1], roughness: 0.8 },
  brick:    { color: [0.6, 0.3, 0.22, 1], roughness: 0.9 },
  grass:    { color: [0.25, 0.45, 0.18, 1], roughness: 1 },
  asphalt:  { color: [0.16, 0.16, 0.17, 1], roughness: 0.9 },
  metal:    { color: [0.75, 0.1, 0.08, 1], roughness: 0.35, metallic: 0.8 },
  fabric:   { color: [0.85, 0.8, 0.65, 1], roughness: 1 },
};

class Scene {
  constructor(name, info) {
    this.name = name;
    this.info = info;
    this.entities = [];
    this.lights = [];
    this.nextId = 1;
    this.used = new Set(["source"]);
  }
  // a box by its centre and full size (metres, scene space)
  box(name, center, size, material, extra = {}) {
    this.used.add(material);
    const e = { id: this.nextId++, name, position: center, scale: size, mesh: "box", material, ...extra };
    if (extra.acoustic) this.used.add(extra.acoustic);
    this.entities.push(e);
    return e;
  }
  // a box by its two corners
  span(name, a, b, material, extra = {}) {
    const c = [0, 1, 2].map(i => (a[i] + b[i]) / 2), s = [0, 1, 2].map(i => Math.abs(b[i] - a[i]));
    return this.box(name, c, s, material, extra);
  }
  // a closed room by its interior: floor, ceiling and four walls, each its own entity (so a variant can change one)
  room(prefix, lo, hi, m, t = 0.3) {
    const mat = typeof m === "string" ? { floor: m, ceiling: m, walls: m } : m;
    const [x0, y0, z0] = lo, [x1, y1, z1] = hi;
    return {
      floor: this.span(`${prefix}Floor`, [x0 - t, y0 - t, z0 - t], [x1 + t, y0, z1 + t], mat.floor),
      ceiling: this.span(`${prefix}Ceiling`, [x0 - t, y1, z0 - t], [x1 + t, y1 + t, z1 + t], mat.ceiling),
      left: this.span(`${prefix}Wall Left`, [x0 - t, y0, z0 - t], [x0, y1, z1 + t], mat.left ?? mat.walls),
      right: this.span(`${prefix}Wall Right`, [x1, y0, z0 - t], [x1 + t, y1, z1 + t], mat.right ?? mat.walls),
      front: this.span(`${prefix}Wall Front`, [x0, y0, z0 - t], [x1, y1, z0], mat.front ?? mat.walls),
      back: this.span(`${prefix}Wall Back`, [x0, y0, z1], [x1, y1, z1 + t], mat.back ?? mat.walls),
    };
  }
  // a sound source: a small glowing ball with a LabSource (and whatever else rides on it)
  source(name, at, props, more = []) {
    const e = { id: this.nextId++, name, position: at, mesh: "marker", material: "source", castShadows: false,
                components: [{ type: "LabSource", ...props }, ...more] };
    this.entities.push(e);
    return e;
  }
  light(position, intensity = 1.5, range = 12, color = [1, 0.95, 0.85]) {
    this.lights.push({ type: "point", position, color, intensity: intensity * 0.1, range });
  }
  listener(position, target, fov = 70) { this.camera = { position, target, fov, near: 0.05, far: 600 }; }
  json(outdoor) {
    const materials = [...this.used].filter(n => n === "source" || MATERIALS[n]).map(name => name === "source"
      ? { name: "source", color: [1, 0.55, 0.15, 1], emissive: [4, 1.8, 0.4], roughness: 0.4 }
      : { name, ...MATERIALS[name], acoustic: name });
    return {
      schema: 1,
      info: this.info,
      camera: this.camera,
      environment: outdoor
        ? { sky_top: [0.25, 0.45, 0.8], sky_horizon: [0.7, 0.78, 0.88], sky_ground: [0.3, 0.3, 0.28],
            sun: { direction: [-0.4, -0.8, -0.45], color: [1, 0.93, 0.8], intensity: 3, shadows: true },
            ambient: [0.25, 0.28, 0.33] }
        : { sky_top: [0.05, 0.05, 0.06], sky_horizon: [0.05, 0.05, 0.06], sky_ground: [0.05, 0.05, 0.06],
            sun: { direction: [-0.4, -0.8, -0.45], color: [1, 0.93, 0.8], intensity: 0, shadows: false },
            ambient: [0.06, 0.06, 0.065] },
      materials,
      meshes: [
        { name: "box", primitive: "box", size: [1, 1, 1] },
        { name: "marker", primitive: "sphere", radius: 0.12, segments: 16 },
      ],
      entities: this.entities,
      lights: this.lights,
    };
  }
}

// Per-scene options (the harness passes these): see each builder for its own.
export const BUILDERS = {
  // A shoebox you can resize (LabRoom moves six oversized slabs round the interior; drag Width / Depth / Height).
  // opts: width, depth, height (m), material, signal (sound index), growTo
  shoebox(o = {}) {
    const W = o.width ?? 6, D = o.depth ?? 8, H = o.height ?? 3, T = 0.3, m = o.material ?? "plaster", big = 64;
    const s = new Scene("shoebox", { title: "Shoebox", what: "A plain rectangular room that LabRoom resizes live: the decay time grows with the volume." });
    // slabs: larger than the largest room (30 m), centred on the interior's faces (LabRoom keeps them there)
    const floor = s.box("Floor", [0, -T / 2, 0], [big, T, big], m);
    const ceiling = s.box("Ceiling", [0, H + T / 2, 0], [big, T, big], m);
    const left = s.box("Wall Left", [-W / 2 - T / 2, H / 2, 0], [T, 32, big], m);
    const right = s.box("Wall Right", [W / 2 + T / 2, H / 2, 0], [T, 32, big], m);
    const front = s.box("Wall Front", [0, H / 2, -D / 2 - T / 2], [big, 32, T], m);
    const back = s.box("Wall Back", [0, H / 2, D / 2 + T / 2], [big, 32, T], m);
    s.entities.push({ id: s.nextId++, name: "Room", position: [0, 0, 0], components: [{ type: "LabRoom",
      Width: W, Depth: D, Height: H, Thickness: T, GrowTo: o.growTo ?? 0, GrowSeconds: o.growSeconds ?? 10,
      Floor: floor.id, Ceiling: ceiling.id, Left: left.id, Right: right.id, Front: front.id, Back: back.id }] });
    s.source("Source", [W * 0.2, 1.5, -D * 0.25], { SoundIndex: o.signal ?? 0, Interval: o.interval ?? 3, Slot: o.slot ?? 0 });
    s.listener([-W * 0.15, 1.6, D * 0.25], [W * 0.2, 1.5, -D * 0.25]);
    s.light([0, H - 0.4, 0], 8, Math.max(W, D) * 1.5);
    return s.json(false);
  },

  // A long bare concrete corridor: flutter between the walls, a long tail along it.
  corridor(o = {}) {
    const m = o.material ?? "concrete";
    const s = new Scene("corridor", { title: "Concrete corridor", what: "2.4 m x 3 m x 30 m of bare concrete; the source 8 m ahead." });
    s.room("", [-1.2, 0, -18], [1.2, 3, 12], m);
    s.source("Source", [0.3, 1.5, 2], { SoundIndex: o.signal ?? 0, Interval: o.interval ?? 3, Slot: o.slot ?? 0 });
    s.listener([0, 1.6, 10], [0.3, 1.5, 2]);
    for (const z of [-12, -2, 8]) s.light([0, 2.7, z], 5, 9);
    return s.json(false);
  },

  // A small furnished bedroom: carpet, curtains, a bed: short and dry.
  bedroom(o = {}) {
    const s = new Scene("bedroom", { title: "Carpeted bedroom", what: "4 m x 3.5 m x 2.5 m, carpet, curtains on two walls, a bed and a wardrobe: short, dry, dark." });
    s.room("", [-2, 0, -1.75], [2, 2.5, 1.75], o.material ?? { floor: "carpet", ceiling: "plaster", walls: "plaster", front: "curtain", left: "curtain" });
    s.span("Bed", [-1.9, 0, -1.7], [-0.3, 0.55, 0.3], "fabric");
    s.span("Wardrobe", [1.3, 0, -1.7], [1.95, 2.1, -0.4], "wood");
    s.source("Source", [0.5, 1.4, -0.6], { SoundIndex: o.signal ?? 0, Interval: o.interval ?? 3, Slot: o.slot ?? 0 });
    s.listener([-0.6, 1.6, 1.3], [0.5, 1.4, -0.6]);
    s.light([0, 2.2, 0], 5, 6);
    return s.json(false);
  },

  // A cathedral-sized stone nave with pillars: seconds of tail.
  hall(o = {}) {
    const m = o.material ?? "stone";
    const s = new Scene("hall", { title: "Stone hall", what: "A 24 m x 22 m x 60 m stone nave with two rows of pillars; the source 15 m ahead." });
    s.room("", [-12, 0, -40], [12, 22, 20], m, 1);
    for (let z = -34; z <= 14; z += 8) for (const x of [-7, 7]) s.box(`Pillar ${x < 0 ? "L" : "R"}${z}`, [x, 9, z], [1.4, 18, 1.4], m);
    s.source("Source", [0, 1.8, -5], { SoundIndex: o.signal ?? 0, Interval: o.interval ?? 8, Slot: o.slot ?? 0 });
    s.listener([0, 1.6, 10], [0, 1.8, -5]);
    for (let z = -35; z <= 15; z += 10) s.light([0, 16, z], 40, 30);
    return s.json(false);
  },

  // Two rooms and a wall between them with a door (hinged, opens at 4 s, shuts at 8 s) and a window (slides up at
  // 11 s, down at 15 s). The source talks in room B; the listener stands in room A, with neither opening in line.
  door(o = {}) {
    const s = new Scene("door", { title: "Door and window", what: "Room A (listener) and room B (source) share a wall with a door and a window that open and close on a schedule." });
    const m = o.material ?? "plaster", t = 0.2;
    s.room("A ", [-5, 0, -3], [0, 3, 3], { floor: "wood", ceiling: m, walls: m, right: "none" });
    s.room("B ", [0, 0, -3], [5, 3, 3], { floor: "wood", ceiling: m, walls: m, left: "none" });
    s.entities = s.entities.filter(e => e.material !== "none");
    // the shared wall at x = 0 with a door (z 1.5 .. 2.4, up to 2.1 m) and a window (z -2 .. -0.8, y 1 .. 2)
    const X = [-t / 2, t / 2];
    s.span("Wall", [X[0], 0, -3], [X[1], 3, -2], m);
    s.span("Wall", [X[0], 0, -0.8], [X[1], 3, 1.5], m);
    s.span("Wall", [X[0], 0, 2.4], [X[1], 3, 3], m);
    s.span("Wall under window", [X[0], 0, -2], [X[1], 1, -0.8], m);
    s.span("Wall over window", [X[0], 2, -2], [X[1], 3, -0.8], m);
    s.span("Wall over door", [X[0], 2.1, 1.5], [X[1], 3, 2.4], m);
    s.box("Door", [0, 1.05, 1.95], [0.05, 2.1, 0.9], "wood", { components: [{ type: "LabDoor",
      Hinge: [17.7, 0, 0], OpenAngle: 90, OpenAt: o.doorOpen ?? 4, CloseAt: o.doorClose ?? 8, Swing: 0.6 }] });
    s.box("Window", [0, 1.5, -1.4], [0.02, 1, 1.2], "glass", { components: [{ type: "LabDoor",
      Hinge: [0, 0, 0], OpenAngle: 0, Slide: 40, SlideAxis: [0, 0, 1], OpenAt: o.windowOpen ?? 11, CloseAt: o.windowClose ?? 15, Swing: 0.8 }] });
    s.source("Source", [3, 1.5, -0.2], { SoundIndex: o.signal ?? 4, Looping: true });
    s.listener([-3.2, 1.6, -0.2], [0, 1.5, -0.2]);
    s.light([-2.5, 2.7, 0], 6, 7);
    s.light([2.5, 2.7, 0], 6, 7);
    return s.json(false);
  },

  // An L-shaped corridor: the listener looks down the first leg, the source is round the corner to the right, 12 m
  // down the second. The direct line goes through two walls; what is heard should arrive from the corner (~10 deg
  // right), not from the source itself (~59 deg right).
  lcorridor(o = {}) {
    const m = o.material ?? "concrete", t = 0.3;
    const s = new Scene("lcorridor", { title: "L-shaped corridor", what: "Source round a right-hand corner: it must be heard from the corner." });
    // leg 1: x -1.2..1.2, z -14.4..10; leg 2: x -1.2..14, z -14.4..-12
    s.span("Floor", [-1.2 - t, -t, -14.4 - t], [14 + t, 0, 10 + t], m);
    s.span("Ceiling", [-1.2 - t, 3, -14.4 - t], [14 + t, 3 + t, 10 + t], m);
    s.span("Leg 1 left", [-1.2 - t, 0, -14.4 - t], [-1.2, 3, 10 + t], m);
    s.span("Leg 1 right", [1.2, 0, -12], [1.2 + t, 3, 10 + t], m);
    s.span("Leg 1 end", [-1.2, 0, 10], [1.2, 3, 10 + t], m);
    s.span("Leg 2 back", [-1.2, 0, -14.4 - t], [14 + t, 3, -14.4], m);
    s.span("Leg 2 front", [1.2, 0, -12 - t], [14 + t, 3, -12], m);
    s.span("Leg 2 end", [14, 0, -14.4], [14 + t, 3, -12 - t], m);
    s.source("Source", [12, 1.5, -13.2], { SoundIndex: o.signal ?? 4, Looping: o.looping ?? true, Interval: o.interval ?? 2, Slot: o.slot ?? 0 });
    s.listener(o.listener ?? [0, 1.6, -6], [0, 1.6, -14]);
    for (const z of [6, -2, -10]) s.light([0, 2.7, z], 5, 9);
    for (const x of [5, 11]) s.light([x, 2.7, -13.2], 5, 9);
    return s.json(false);
  },

  // Outdoors: grass, and one concrete wall 30 m to the listener's left. A clap 3 m ahead echoes back from the left
  // ~175 ms later (2 x 30 m at 343 m/s).
  courtyard(o = {}) {
    const s = new Scene("courtyard", { title: "Courtyard echo wall", what: "Open ground and one wall 30 m to the left: a single clean echo ~175 ms after the clap." });
    const d = o.wall ?? 30;
    s.box("Ground", [0, -0.25, 0], [300, 0.5, 300], "grass");
    s.box("Echo wall", [-d - 0.25, 5, -3], [0.5, 10, 30], o.material ?? "concrete");
    s.source("Source", [0, 1.5, -3], { SoundIndex: o.signal ?? 3, Interval: o.interval ?? 2, Slot: o.slot ?? 0 });
    s.listener([0, 1.6, 0], [0, 1.5, -3]);
    return s.json(true);
  },

  // A car on a straight road 6 m in front of the listener, 25 m/s (90 km/h) from 150 m left to 150 m right.
  // opts.signal 5 = the engine (default), 6 = a 1 kHz tone (the Doppler measurement: 1079 Hz coming, 932 Hz going).
  flyby(o = {}) {
    const v = o.speed ?? 25;
    const s = new Scene("flyby", { title: "Flyby", what: `A car passing 6 m in front at ${v} m/s: the pitch drops as it passes (Doppler).` });
    s.box("Ground", [0, -0.25, 0], [600, 0.5, 600], "grass");
    s.box("Road", [0, 0.01, -6], [600, 0.02, 7], "asphalt");
    const car = s.box("Car", [-150, 0.8, -6], [4.2, 1.4, 1.8], "metal", { components: [
      { type: "LabMover", Direction: [0, -1, 0], Speed: v, Distance: 300, StartAt: 0.5 }] });
    // the engine rides at the car's front: a source entity moved by its own LabMover in step with the car
    s.source("Engine", [-148.5, 0.8, -6], { SoundIndex: o.signal ?? 5, Looping: true, Range: 12000 },
      [{ type: "LabMover", Direction: [0, -1, 0], Speed: v, Distance: 300, StartAt: 0.5 }]);
    s.listener([0, 1.6, 0], [0, 1.2, -6], 80);
    void car;
    return s.json(true);
  },

  // One room, every surface the same material, chosen by opts.material: concrete, wood or curtain (the harness renders
  // all three). Live in the game, LabMaterials will cycle it once Acoustics.SetMaterial exists.
  materials(o = {}) {
    const m = o.material ?? "concrete", live = o.material === undefined;
    const s = new Scene("materials", { title: live ? "Material swap (live: concrete, wood, curtains)" : `Material swap (${m})`,
      what: "7 m x 5 m x 3 m, every surface one material; with no material given, LabMaterials swaps them every 6 s while it plays." });
    const r = s.room("", [-3.5, 0, -2.5], [3.5, 3, 2.5], m);
    if (live) s.entities.push({ id: s.nextId++, name: "Materials", position: [0, 0, 0], components: [{ type: "LabMaterials", Period: o.period ?? 6, Fixed: -1,
      Floor: r.floor.id, Ceiling: r.ceiling.id, Left: r.left.id, Right: r.right.id, Front: r.front.id, Back: r.back.id }] });
    s.source("Source", [1.5, 1.5, -1], { SoundIndex: o.signal ?? 0, Interval: o.interval ?? 3, Slot: o.slot ?? 0 });
    s.listener([-1.5, 1.6, 1.2], [1.5, 1.5, -1]);
    s.light([0, 2.6, 0], 7, 9);
    return s.json(false);
  },
};

export function buildScene(name, opts) { return BUILDERS[name](opts); }

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const out = path.join(HERE, "..", "scenes");
  fs.mkdirSync(out, { recursive: true });
  for (const name of Object.keys(BUILDERS)) {
    fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(buildScene(name), null, 1) + "\n");
    console.log(`scenes/${name}.json`);
  }
}
