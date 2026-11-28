// The Cube (examples/cube): the A&GPU showcase video. One star script, Code/Cube.gs.
//
//   node tools/video/render.mjs tools/video/timelines/cube.mjs --out C:/Users/Shadow/Desktop/SGPU_Cube_Demo.mp4
//
// Timeline format: see timelines/gsharp.mjs. Controls (cube agent): W 87, Space 32 (climb a wall hatch), key 1 = left
// click (punch a bouncy hole where you aim), key 2 = right click (Provoke: room Danger +0.25), E 69 (lever: the room
// slides to a free neighbour cell). Spawn: home room (green, safe) facing +X, 16 balls on the floor front-right.
const CUBE = "Code/Cube.gs";

// left click / right click as the cube level reads them (keys 1 and 2)
const click = (f, k = 1) => [{ key: k, from: f, to: f + 2 }];

export default {
  projectName: "The Cube",
  fps: 60,
  live: "60 FPS · all on the GPU",
  layout: { pip: { w: 512, h: 384 } },
  runs: {
    // two players on localhost: the host aims at the balls and punches a hole; the client (started when the host is at
    // frame clientAt) punches a second hole, pulls the lever (E: the room slides, both ride along) and provokes (Danger)
    net: {
      project: "examples/cube",
      frames: 1150,
      input: "5:m:158:122",
      net: { port: 27045, pace: 0.35, clientAt: 20, frames: 950,
             input: "90:87:down;140:87:up;150:m:477:140;300:1:down;302:1:up;520:2:down;522:2:up;532:2:down;534:2:up;544:2:down;546:2:up;760:69:down;764:69:up" },
    },
    home: {
      project: "examples/cube",
      frames: 2300,
      script: [
        // frame the ball cluster (lower right), drift slowly while the setup is explained
        { look: [20.4, 18.9], from: 5, to: 40 }, { look: [5, 0], from: 40, to: 280 },
        ...click(280), { look: [-10.4, 0], from: 290, to: 380 },
        ...click(380), { look: [14.4, 0], from: 390, to: 480 },
        ...click(480), { look: [24, 0], from: 490, to: 1300 },
        ...click(1100), { look: [-20, -6], from: 1300, to: 2300 },
      ],
      edits: [
        { id: "ring", at: 960, file: CUBE, find: "sunk += (drum + ripple) * MathF.Exp( -1.2f * a );", replace: "sunk += (drum + ripple) * MathF.Exp( -0.05f * a );", type: 1.2, chip: "Hot reloaded · holes never calm down" },
        { id: "flip", at: 1800, file: CUBE, find: "static readonly Vector3 Down = new Vector3( 0, 0, -1 );", replace: "static readonly Vector3 Down = new Vector3( 0, 0, 1 );", type: 0.6, chip: "Hot reloaded · gravity flipped", measureAfter: 1.5 },
        { id: "unflip", at: 2130, file: CUBE, find: "static readonly Vector3 Down = new Vector3( 0, 0, 1 );", replace: "static readonly Vector3 Down = new Vector3( 0, 0, -1 );", type: 0.6, chip: "Hot reloaded · gravity back down", measureAfter: 1.5 },
      ],
    },
    // gravity: a clean take from the back-left corner with the detached spectator camera (F), the body left under the
    // camera (out of the shot): gravity flips (the balls fall to the ceiling), then flips back
    gravity: {
      project: "examples/cube",
      frames: 1420,
      input: "10:65:down;90:65:up;90:83:down;130:83:up;140:m:300:-100;160:70:down;162:70:up;161:72:down;163:72:up;240:m:1:0;246:m:1:0;252:m:1:0;258:m:1:0;264:m:1:0;270:m:1:0;276:m:1:0;282:m:1:0;288:m:1:0;294:m:1:0;300:m:1:0;306:m:1:0;312:m:1:0;318:m:1:0;324:m:1:0;330:m:1:0;336:m:1:0;342:m:1:0;348:m:1:0;354:m:1:0;360:m:1:0;366:m:1:0;372:m:1:0;378:m:1:0;384:m:1:0;390:m:1:0;396:m:1:0;402:m:1:0;408:m:1:0;414:m:1:0;420:m:1:0;426:m:1:0;432:m:1:0;438:m:1:0;444:m:1:0;450:m:1:0;456:m:1:0;462:m:1:0;468:m:1:0;474:m:1:0;480:m:1:0;486:m:1:0;492:m:1:0;498:m:1:0;504:m:1:0;510:m:1:0;516:m:1:0;522:m:1:0;528:m:1:0;534:m:1:0;540:m:1:0;546:m:1:0;552:m:1:0;558:m:1:0;564:m:1:0;570:m:1:0;576:m:1:0;582:m:1:0;588:m:1:0;594:m:1:0;600:m:1:0;606:m:1:0;612:m:1:0;618:m:1:0;624:m:1:0;630:m:1:0;636:m:1:0;642:m:1:0;648:m:1:0;654:m:1:0;660:m:1:0;666:m:1:0;672:m:1:0;678:m:1:0;684:m:1:0;690:m:1:0;696:m:1:0;702:m:1:0;708:m:1:0;714:m:1:0;720:m:1:0;726:m:1:0;732:m:1:0;738:m:1:0;744:m:1:0;750:m:1:0;756:m:1:0;762:m:1:0;768:m:1:0;774:m:1:0;780:m:1:0;786:m:1:0;792:m:1:0;798:m:1:0;804:m:1:0;810:m:1:0;816:m:1:0;822:m:1:0;828:m:1:0;834:m:1:0;840:m:1:0;846:m:1:0;852:m:1:0;858:m:1:0;864:m:1:0;870:m:1:0;876:m:1:0;882:m:1:0;888:m:1:0;894:m:1:0;900:m:1:0;906:m:1:0;912:m:1:0;918:m:1:0;924:m:1:0;930:m:1:0;936:m:1:0;942:m:1:0;948:m:1:0;954:m:1:0;960:m:1:0;966:m:1:0;972:m:1:0;978:m:1:0;984:m:1:0;990:m:1:0;996:m:1:0;1002:m:1:0;1008:m:1:0;1014:m:1:0;1020:m:1:0;1026:m:1:0;1032:m:1:0;1038:m:1:0;1044:m:1:0;1050:m:1:0;1056:m:1:0;1062:m:1:0;1068:m:1:0;1074:m:1:0;1080:m:1:0;1086:m:1:0;1092:m:1:0;1098:m:1:0;1104:m:1:0;1110:m:1:0;1116:m:1:0;1122:m:1:0;1128:m:1:0;1134:m:1:0;1140:m:1:0;1146:m:1:0;1152:m:1:0;1158:m:1:0;1164:m:1:0;1170:m:1:0;1176:m:1:0;1182:m:1:0;1188:m:1:0;1194:m:1:0;1200:m:1:0;1206:m:1:0;1212:m:1:0;1218:m:1:0;1224:m:1:0;1230:m:1:0;1236:m:1:0;1242:m:1:0;1248:m:1:0;1254:m:1:0;1260:m:1:0;1266:m:1:0;1272:m:1:0;1278:m:1:0;1284:m:1:0;1290:m:1:0;1296:m:1:0;1302:m:1:0;1308:m:1:0;1314:m:1:0;1320:m:1:0;1326:m:1:0;1332:m:1:0;1338:m:1:0;1344:m:1:0;1350:m:1:0;1356:m:1:0;1362:m:1:0;1368:m:1:0;1374:m:1:0;1380:m:1:0;1386:m:1:0;1392:m:1:0;1398:m:1:0",
      edits: [
        { id: "flip", at: 300, file: CUBE, find: "static readonly Vector3 Down = new Vector3( 0, 0, -1 );", replace: "static readonly Vector3 Down = new Vector3( 0, 0, 1 );", type: 0.6, chip: "Hot reloaded · gravity flipped", measureAfter: 1.5 },
        { id: "unflip", at: 480, file: CUBE, find: "static readonly Vector3 Down = new Vector3( 0, 0, 1 );", replace: "static readonly Vector3 Down = new Vector3( 0, 0, -1 );", type: 0.6, chip: "Hot reloaded · gravity back down", measureAfter: 1.5 },
        // the turn: gravity is one line in OnPhysicsStep, so it can be any function of each ball: a tornado
        { id: "swirl", at: 1000, file: CUBE, find: "body.AddForce( (Gravity + rattle * Danger * Danger * 600 + fall * 1500) * k * k * body.Mass );", replace: "// a tornado: each ball chases its own point on a spinning funnel, narrow and fast at the floor, wide at the top\n\t\t\tfloat j = i % 16, ring = 20 + j * 6.5f, turn = Time.Now * (7 - j * 0.3f) + j * 0.7f;\n\t\t\tvar want = WorldPosition + new Vector3( MathF.Cos( turn ) * ring, MathF.Sin( turn ) * ring, j * 20 - 165 );\n\t\t\tbody.AddForce( ((want - q) * 60 - body.Velocity * 12 + fall * 1500) * k * k * body.Mass );", type: 3.2, chip: "Hot reloaded · gravity is now a tornado", measureAfter: 4 },
      ],
    },
    // death: walk into the +X hatch, climb into the laser room; the sheet cuts the player (Terry) at f875: diced into
    // ~73 GPU-physics cubes, in-engine slow motion and an orbit camera, "DICED", the pile burns away, respawn at f1265
    death: {
      camlog: true,
      project: "examples/cube",
      frames: 1300,
      // f830-850 look 60° down at the floor, f866 punch a hole where the pieces will land: the drum throws them
      script: [{ key: "W", from: 5, to: 200 }, { tap: "Space", at: 90 }, { look: [0, 60], from: 830, to: 850 }, ...click(866)],
    },
    // the premise explainer, an A&GPU scene of its own (examples/cube-explainer/premise): beat frame = (2 + Beats time) * 60
    explainer: {
      project: "examples/cube-explainer/premise",
      frames: 1110,
    },
    // the same explainer, recorded full-frame 16:9 for the finale (Draft10)
    explainerHD: {
      project: "examples/cube-explainer/premise",
      frames: 1110,
      width: 1920, height: 1080,
    },
    laser: {
      camlog: true,
      project: "examples/cube",
      frames: 960,
      // walk into the +X hatch, climb (Space), stop in the laser room's tunnel at f117; slow pan; Provoke ×3 after the edit
      script: [
        { key: "W", from: 5, to: 117 }, { tap: "Space", at: 90 },
        { look: [24, 0], from: 130, to: 960 },
        ...click(620, 2), ...click(632, 2), ...click(644, 2),
      ],
      edits: [
        { id: "grid", at: 600, file: CUBE, find: "float box = MathF.Max( MathF.Abs( d.x ), MathF.Abs( d.y ) );", replace: "float box = MathF.Sin( d.x * 2 ) * MathF.Sin( d.y * 2 ) + 1;", type: 1.6, chip: "Hot reloaded · new laser pattern", measureAfter: 2 },
      ],
    },
  },
  // narration: ElevenLabs Eleven v4 (eleven.mjs; key file from ELEVEN_KEY_FILE), "Chris" (warm, down-to-earth)
  voice: { provider: "eleven", voice: "iP95p4xoKVk53GoZ742B", model: "eleven_v4", stability: 0.4, similarity: 0.75, takes: 3, gain: 1.0 },
  music: { prompt: "Dark minimal synth score for a sci-fi horror puzzle game trailer: low pulsing analog bass drone, slow eerie arpeggio, subtle building tension, no drums, no vocals, sparse and tasteful, steady volume", seconds: 100, gain: 0.2 },
  sfx: {
    whoosh: { prompt: "short cinematic whoosh transition, deep and airy, clean, no music", seconds: 1.2 },
    hit: { prompt: "deep cinematic sub boom impact, short, clean", seconds: 1.5 },
  },
  sfxGain: 0.55,
  gameDuck: { key: 30, threshold: 0.008, ratio: 10, attack: 20, release: 900 },
  loudness: -14, truePeak: -1,
  before: 2.5,
  shots: [
    // ---- cold open: the most surprising moment first (slow motion), one line
    { run: "home", from: 274, to: 352, speed: 0.21, replayLabel: false, layout: "hero",
      marks: [{ from: 284, to: 304, x: 0.56, y: 0.48, r: 150, label: "one click" }],
      say: [{ at: 282, text: "One click... [laughs] and the floor eats them, and spits them right back out." }] },
    { run: "home", from: 352, dur: 6.4, layout: "title",
      card: { sub: "One script. Everything on the GPU." },
      sfx: [{ t: 0, name: "hit", gain: 0.8 }],
      say: [{ t: 0.4, text: "[warm] This is S and GPU." }, { t: 2.75, text: "[dry, confident] The whole game runs on the graphics card. ALL of it." }] },
    { run: "home", from: 30, to: 292, hold: 1.0, chapter: "The cell", chapterN: "01", focus: "game", step: "01|The cell",
      captions: [{ kind: "Watch", title: "the floor" }],
      marks: [{ from: 110, to: 270, x: 0.54, y: 0.45, r: 135, label: "16 physics balls" }],
      code: { file: CUBE, focus: "public float Well(", at: 0.2 },
      say: [{ at: 40, until: 292, text: "You're stuck in a cube with sixteen balls. [curious] Let's poke the floor." }] },
    { run: "home", from: 292, to: 352, speed: 0.165, replayLabel: "SLOW MOTION", step: "01|The cell",
      captions: [{ kind: "Result", title: "vertex shader + physics" }],
      marks: [
        { from: 292, to: 330, path: [[292, 0.58, 0.5, 140], [302, 0.52, 0.47, 150], [314, 0.5, 0.56, 190], [330, 0.5, 0.6, 190]], label: "floor: vertex shader", code: "float drum = " },
        { from: 330, to: 352, path: [[330, 0.45, 0.32, 210], [352, 0.45, 0.3, 230]], label: "balls: physics" },
      ],
      code: { file: CUBE, focus: "public float Well(", at: 0.2 },
      say: [{ at: 294, until: 352, text: "[laughs] It's soft! The floor's a vertex shader... and the balls are real physics." }] },
    { run: "home", from: 352, to: 625, focus: "code", step: "01|The cell",
      captions: [{ kind: "Why", title: "one function: Well()" }],
      code: { file: CUBE, focus: "public float Well(", at: 0.2, band: ["public float Well("], lens: [{ match: "public float Well(", text: "floor mesh · physics · sound" }] },
      say: [{ t: 0.2, text: "Both come from ONE function. How? [dry] Hold that thought." }] },
    { run: "home", from: 625, to: "land:ring", hold: 1.0, chapter: "Live edit", chapterN: "02", focus: "code", step: "02|Live edit",
      captions: [{ kind: "Watch", title: "one number" }],
      code: { file: CUBE, focus: "sunk += (drum + ripple)", band: ["sunk += (drum + ripple)"], lens: [{ match: "sunk += (drum + ripple)", text: "how fast a hole calms down" }] },
      say: [{ at: 640, text: "Now I edit it while it runs. One number: how fast a hole calms down." }] },
    { run: "home", from: "land:ring", to: 1295, focus: "game", step: "02|Live edit",
      captions: [{ kind: "Result", title: "never calms down" }],
      marks: [{ from: "land:ring+0.6", to: "land:ring+3.6", x: 0.5, y: 0.62, r: 180, label: "every old hole rings again" }],
      code: { file: CUBE, focus: "sunk += (drum + ripple)" },
      say: [{ at: "land:ring+0.5", text: "[laughs] And now it never does. Every hole just keeps... ringing." }] },
    { run: "gravity", from: 128, to: "land:flip", hold: 1.0, chapter: "Gravity", chapterN: "03", focus: "code", step: "03|Gravity", zoom: { x: 0.5, y: 0.47, scale: 1.3 }, 
      captions: [{ kind: "Watch", title: "Down = (0, 0, -1)" }],
      marks: [{ from: 170, to: 300, x: 0.47, y: 0.85, r: 100, label: "16 balls on the floor" }],
      code: { file: CUBE, focus: "static readonly Vector3 Down" },
      say: [{ at: 132, text: "Gravity's one constant. Let's flip it." }] },
    { run: "gravity", from: "land:flip", to: 470, focus: "game", step: "03|Gravity", zoom: { x: 0.5, y: 0.47, scale: 1.3 }, 
      captions: [{ kind: "Result", title: "everything falls UP ↑" }],
      marks: [{ from: 312, to: 440, path: [[312, 0.47, 0.85, 110], [350, 0.47, 0.83, 120], [370, 0.43, 0.56, 140], [390, 0.47, 0.39, 140], [410, 0.55, 0.24, 130], [470, 0.58, 0.24, 130]], label: "the balls fall up" }],
      code: { file: CUBE, focus: "static readonly Vector3 Down" },
      say: [{ at: 316, text: "[excited] Everything falls UP." }] },
    { run: "gravity", from: 556, to: "land:swirl", focus: "code", step: "03|Gravity", zoom: { x: 0.5, y: 0.47, scale: 1.3 }, 
      captions: [{ kind: "Why", title: "gravity = one line in the solver" }],
      cut: true,
      code: { file: CUBE, focus: "protected override void OnPhysicsStep", at: 0.12, ownEdits: true, band: ["protected override void OnPhysicsStep"],
              lens: [{ match: "protected override void OnPhysicsStep", text: "runs on the GPU · every ball · every substep" }] },
      say: [{ at: 562, text: "[dry] Every engine can flip gravity. But here, gravity is just a line in the solver... so it can be ANYTHING." }] },
    { run: "gravity", from: "land:swirl", to: 1385, focus: "game", step: "03|Gravity", 
      captions: [{ kind: "Result", title: "per-ball gravity: a tornado" }],
      code: { file: CUBE, focus: "protected override void OnPhysicsStep", at: 0.12, band: ["protected override void OnPhysicsStep"] },
      say: [{ at: "land:swirl+1.0", text: "[laughs] Now it's a tornado. Every ball, its own gravity." }] },
    { run: "net", from: 150, to: 330, hold: 1.0, chapter: "Company", chapterN: "04", focus: "game", step: "04|Company",
      captions: [{ kind: "Watch", title: "his screen ↘" }],
      pip: { label: "Player 2 · another machine", host: "Player 1 · me", offset: 0 },
      code: { file: CUBE, focus: "public void Dent(" },
      say: [{ at: 155, text: "A friend joins from another machine. That's his screen." }] },
    { run: "net", from: 330, to: 650, focus: "game", step: "04|Company",
      captions: [{ kind: "Result", title: "his click, my floor" }],
      marks: [{ from: 332, to: 470, path: [[332, 0.44, 0.58, 150], [380, 0.42, 0.6, 160], [470, 0.42, 0.6, 160]], label: "the hole", side: "left" },
        { from: 380, to: 470, x: 0.773, y: 0.79, r: 70, label: "same hole, his view", side: "left", dy: 62 }],
      pip: { label: "Player 2 · another machine", host: "Player 1 · me", offset: 0 },
      code: { file: CUBE, focus: "public void Dent(" },
      say: [{ at: 400, text: "His click, my floor. [impressed] Same hole." }] },
    { run: "net", from: 650, to: 830, focus: "game", step: "04|Company",
      captions: [{ kind: "Result", title: "he provoked the room" }],
      pip: { label: "Player 2 · another machine", host: "Player 1 · me", offset: 0 },
      code: { file: CUBE, focus: "public void Provoke()", band: ["public void Provoke()"] },
      say: [{ at: 662, text: "[dry] And now he's made the room angry." }] },
    { run: "laser", from: 330, to: 545, hold: 1.0, chapter: "Lasers", chapterN: "05", focus: "game", step: "05|Lasers",
      captions: [{ kind: "Watch", title: "the gap" }],
      marks: [{ from: 350, to: 525, gap: true, label: "the only safe spot" }],
      code: { file: CUBE, focus: "float box = " },
      say: [{ at: 338, text: "Next room. [pause] A wall of lasers... with one door-shaped gap." }] },
    { run: "laser", from: 545, to: "land:grid", focus: "code", step: "05|Lasers",
      captions: [{ kind: "Watch", title: "Cut()" }],
      code: { file: CUBE, focus: "float box = " } },
    { run: "laser", from: "land:grid", to: 680, focus: "game", step: "05|Lasers",
      captions: [{ kind: "Result", title: "checkerboard" }],
      marks: [{ from: 650, to: 760, x: 0.36, y: 0.5, r: 130, label: "new gaps", code: "float box = " }],
      code: { file: CUBE, focus: "float box = " },
      say: [{ at: 666, text: "[excited] Checkerboard! The same function draws the beams AND decides who dies." }] },
    // (v2) the rest of the sweep in slow motion, so the beams stay on screen until the line ends
    { run: "laser", from: 680, to: 842, speed: 0.6, replayLabel: false, focus: "game", step: "05|Lasers",
      captions: [{ kind: "Result", title: "checkerboard" }],
      marks: [{ from: 650, to: 760, x: 0.36, y: 0.5, r: 130, label: "new gaps", code: "float box = " }],
      code: { file: CUBE, focus: "float box = " } },
    { run: "death", from: 690, to: 875, layout: "hero", step: "Peak", dipIn: 14,
      say: [{ at: 706, text: "[quietly] So... what happens if you're NOT in a gap?" }] },
    { run: "death", from: 875, to: 1040, layout: "hero", step: "Peak",
      marks: [{ from: 888, to: 960, prisoner: 0, r: 200, label: "that's you" }],
      say: [{ at: 996, text: "[impressed, quietly] Seventy-three cubes... all GPU physics." }] },
    { run: "death", from: 1040, to: 1232, layout: "hero", step: "Peak", zoom: { x: 0.36, y: 0.56, scale: 1.4 } },
    { run: "home", from: 1300, to: 1624, speed: 0.6, replayLabel: false, focus: "code", step: "06|One script",
      captions: [{ kind: "Why", title: "one function, five callers" }],
      code: { file: CUBE, delay: 0.2, stagger: 0.7, snippets: [
        { title: "① Vertex shader — the walls bend", match: ["p = Sunk( p, v.Normal );", "Vector3 Sunk("], call: "Well" },
        { title: "② Physics — balls roll into the hole", match: ["var fall = new Vector3( Slope(", "float Slope("], call: "Well" },
        { title: "③ Collision — nothing passes through", match: "depth = MathF.Min( depth, Half - r + Well(", call: "Well" },
        { title: "④ Screen — the lens bends toward the hole", match: "var uv = px.Uv + toHole.Normal", call: "Well" },
        { title: "⑤ Audio — the boing", match: "float sunk = MathF.Abs( Well( hole", call: "Well" },
      ] },
      say: [{ t: 0.35, text: "The trick? Five systems call Well." },
            { t: 3.22, text: "That's not C sharp. It's GPU sharp. And all five share ONE memory." }] },
    // ---- the why, as spectacle: the in-engine explainer (cube-explainer/premise): the bus jams, shatters on "skipped", the pour
    { run: "explainerHD", from: 100, to: 740, layout: "full", zoom: { x: 0.82, y: 0.64, scale: 1.6, until: 230 },
      say: [{ at: 138, text: "Most engines run the game on the CPU, and mail every frame to the GPU. [dry] The mail is slow." },
            { at: 570, text: "So we skipped the mail." }] },
    { run: "explainerHD", from: 740, dur: 5.4, layout: "end",
      card: { sub: "One script. Everything on the GPU." },
      say: [{ t: 0.3, text: "And the CPU? [chuckles] It read the keyboard." }, { t: 4.3, text: "[dry, quietly pleased] Have fun." }] },
  ],
};
