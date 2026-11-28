// Prototype video on examples/gsharp: one continuous take of the Runner, five live edits that each change the
// picture in a big way (the camera is framed on the subject before the save lands).
//
//   node tools/video/render.mjs tools/video/timelines/gsharp.mjs --out C:/Users/Shadow/Desktop/SGPU_Prototype_GSharp.mp4
//
// Format
//   runs:  id → { project, frames, input?, script?, edits?, net? }   one recorded sgpu-player run each (frames at `fps`)
//            input:  the player's raw --input ("F:VK:DOWN;F:VK:UP;F:m:DX:DY")
//            script: [{ key, from, to } | { tap, at } | { tap, from, to, every } | { click, at } | { look: [right°, down°], from, to }]
//            edits:  [{ id, at, file, find, replace, type?, chip?, before? }]  at frame `at` the player saves `file` with
//                    `find` replaced (cumulative); the editor types it in over `type` seconds before that (selection
//                    first); a frozen "before" thumbnail shows for `T.before` seconds after the reload (before: false = none)
//            net:    { port, pace, clientAt, input?, script?, frames? }   also start a client (--join localhost), shown as a PiP
//   shots: the video in order: { run, from (run frame), dur (s) | to (run frame), layout: "split" | "title" | "end",
//            step: "NN|TEXT", caption: { title, text } (`code` and *highlight* markup),
//            code: { file, focus: "text" | line, at: 0..1 (where the focus line sits), occ: "Word" (highlight every
//                    occurrence), lens: [{ match, text }] (chips at the end of lines), lensStagger: s, band: [match] },
//            pip: { label, host } (show the network client), card: { sub, sub2, row: [...], foot } (title/end) }
const RUNNER = "Code/Runner.gs", BH = "Code/BlackHole.gs", PU = "Code/Pickup.gs";

export default {
  projectName: "GPU# Example",
  fps: 60,
  live: "60 FPS · all on the GPU",
  runs: {
    main: {
      project: "examples/gsharp",
      frames: 2400,
      script: [
        // title: slow look around from the spawn
        { look: [20, 0], from: 0, to: 240 },
        // A: hop in place (jumping whenever grounded), camera tilted down at the arena, gentle sway
        { look: [-10, 25], from: 240, to: 380 }, { look: [-10, 0], from: 380, to: 760 },
        { tap: "Space", from: 250, to: 760, every: 20 },
        // B/C: tilt up to the black hole (top of the frame, above the player), strafe right then left
        { look: [8, -30], from: 760, to: 860 }, { look: [-10, 0], from: 860, to: 1360 },
        { key: "D", from: 820, to: 1090 }, { key: "A", from: 1090, to: 1360 },
        // D: sweep across the arena's pickups
        { look: [-40, 14], from: 1360, to: 1460 }, { look: [80, 0], from: 1460, to: 1760 },
        // E: slow orbit around the player's shield
        { look: [70, -6], from: 1760, to: 2160 },
        // end: drift
        { look: [30, -6], from: 2160, to: 2400 },
      ],
      edits: [
        { id: "jump", at: 470, file: RUNNER, find: "Velocity.z = JumpSpeed;", replace: "Velocity.z = JumpSpeed * 4;", type: 0.8, chip: "Hot reloaded · jump ×4", measureAfter: 2 },
        { id: "hole", at: 1000, file: BH, find: "var rs = HorizonRadius * WorldScale.x;", replace: "var rs = HorizonRadius * WorldScale.x * 4;", type: 0.8, chip: "Hot reloaded · black hole ×4" },
        { id: "disk", at: 1240, file: BH, find: "return new Color( DiskColor.Rgb * heat", replace: "return new Color( new Vector3( 0.03f, 0.002f, 0.025f ) * heat", type: 1.6, chip: "Hot reloaded · purple disk" },
        { id: "orbs", at: 1560, file: PU, find: "Centre, Radius );", replace: "Centre, Radius * 6 );", type: 0.8, chip: "Hot reloaded · pickups ×6" },
        { id: "shield", at: 1930, file: RUNNER, find: "Chest, ShieldRadius );", replace: "Chest, ShieldRadius * 2.5f );", type: 0.9, chip: "Hot reloaded · shield ×2.5" },
      ],
    },
  },
  shots: [
    { run: "main", from: 0, dur: 4, layout: "title",
      card: { sub: "The GPU-first game engine", sub2: "Gameplay, physics, rendering and audio in one language — *GPU#* — all on the GPU.", foot: "examples/gsharp · every frame below is recorded from the running game" } },
    { run: "main", from: 240, to: 760, step: "01|Gameplay code",
      caption: { title: "Jump ×4: the runner *launches high over the arena*", text: "`Runner.gs` is gameplay code — C# syntax, running on the GPU. Saved mid-run; the next jump uses it." },
      code: { file: RUNNER, focus: "if ( input.Pressed( \"Jump\" ) )" } },
    { run: "main", from: 760, to: 1120, step: "02|Ray marched black hole",
      caption: { title: "The black hole *swells to four times its size*", text: "`BlackHole.gs` bends every camera ray that passes it — the lensing is GPU# code." },
      code: { file: BH, focus: "var rs = HorizonRadius" } },
    { run: "main", from: 1120, to: 1360, step: "02|Ray marched black hole",
      caption: { title: "…and its blazing disk turns *deep purple*", text: "One line of the shading function, evaluated for every pixel the disk covers." },
      code: { file: BH, focus: "Color DiskEmission(", at: 0.25 } },
    { run: "main", from: 1360, to: 1760, step: "03|Inheritance",
      caption: { title: "Every pickup orb *grows six times*", text: "One edit in the abstract base class `Pickup` — health packs and boosters both change." },
      code: { file: PU, focus: "bool Orb(" } },
    { run: "main", from: 1760, to: 2160, step: "04|Ray traced draw",
      caption: { title: "The shield bubble *engulfs the player*", text: "A `[Draw]` method: one ray–sphere test per pixel. Same state, no restart." },
      code: { file: RUNNER, focus: "bool ShieldBubble(" } },
    { run: "main", from: 2160, dur: 4, layout: "end",
      card: { sub: "Gameplay, physics, rendering and audio", sub2: "in one language, all on the GPU — edited while it runs.", row: ["GPU# (.gs)", "hot reload", "ray tracing", "GPU physics", "GPU audio", "networking"] } },
  ],
};
