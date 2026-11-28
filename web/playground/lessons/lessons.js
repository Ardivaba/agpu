// The lessons. Data only (no DOM): the page renders them (src/lessons-ui.js), and tools/fixtures.mjs compiles every
// state they lead to with the native compiler, so nothing here may use API that doesn't exist.
//
// A lesson: { id, title, open (the file it opens), start (changes to the original project it begins from:
//   { files: { path: text | null } }), intro (html), steps: [ step ], look (html: what to watch) }
// A step:   { text (html), done(ctx) -> bool, edits: [ { file, find, replace } ] (what "Do it for me" does, and what
//   the fixtures tool applies), expectError (the state after the edits must NOT compile: the lesson is about the error) }
// ctx (src/lessons-ui.js): saved(path) -> the saved text or null, kind(type) -> "gpu" | "cpu" | "mixed" | null (from what
//   the engine generated last), ok (the last save reloaded without errors), flags (things the page saw happen since
//   the lesson started: walked, codeOpen, viewed:<path>, tab:scene, error:<path>, fixed:<path>, was:<Type>:<kind>),
//   entities() -> the scene's entities, types() -> [{ name, base, file }], original(path).

const has = (ctx, path, re) => { const t = ctx.saved(path); return !!t && re.test(t); };

export const lessons = [
  {
    id: "tour",
    title: "What you are looking at",
    open: "Code/Spinner.gs",
    intro: `
<p>This is a small A&amp;GPU game, running live. Each moving object has one <b>component</b> on it: a C# class
(the dialect is called GPU#) from the project's <code>Code/</code> folder. What makes A&amp;GPU different is where
those classes run. The base class decides:</p>
<table class="mini">
<tr><td><span class="dot" style="background:#cc2a1f"></span>red box</td><td><code>Spinner</code></td><td><span class="k cpu">CpuComponent</span></td><td>turns, counts its laps on the CPU</td></tr>
<tr><td><span class="dot" style="background:#2457cc"></span>blue ball</td><td><code>Bouncer</code></td><td><span class="k gpu">GpuComponent</span></td><td>bounces, computed on the GPU</td></tr>
<tr><td><span class="dot" style="background:#e6a824"></span>gold box</td><td><code>Follower</code></td><td><span class="k gpu">GpuComponent</span></td><td>on the GPU, reads the Spinner's CPU state</td></tr>
<tr><td><span class="dot" style="background:#e6e6e6"></span>white ball</td><td><code>Comet</code></td><td><span class="k mixed">MixedComponent</span></td><td>the CPU moves it, the GPU colours it</td></tr>
</table>
<p>A <code>GpuComponent</code> is compiled to a shader: every instance is one GPU thread. A <code>CpuComponent</code>
is ordinary code called once per instance on the game thread. Both keep their fields in the same kind of record,
so they can read each other. The camera you walk with is a component too (<code>FpsCamera</code>).</p>`,
    steps: [
      { text: `<span class="for-keys">Click the game and walk around: <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> and the mouse. <kbd>Esc</kbd> gives the mouse back.</span><span class="for-touch">Walk around: the stick at the game's lower left walks, dragging the picture looks.</span>`, done: (c) => c.flags.has("walked") },
      { text: `<span class="for-keys">Open the code panel: the <b>Code</b> button, or <kbd class="mod">E</kbd>. The game keeps running beside it.</span><span class="for-touch">Open the code: tap <b>Code</b>. The game keeps running next to it.</span>`, done: (c) => c.flags.has("codeOpen") },
      { text: `Open <code>Spinner.gs</code>, <code>Bouncer.gs</code> and <code>Comet.gs</code> from the tabs and read the heading of the right-hand pane for each: it says where the class runs and shows what it was compiled to.`,
        done: (c) => ["Code/Spinner.gs", "Code/Bouncer.gs", "Code/Comet.gs"].every((f) => c.flags.has("viewed:" + f)) },
      { text: `Open the <b>Scene</b> tab: every object, its component and the component's fields, live.`, done: (c) => c.flags.has("tab:scene") },
    ],
    look: `Left: the C# you can edit. Right: what the engine made of it. For <code>Bouncer</code> that is GLSL (a compute
shader), for <code>Spinner</code> JavaScript (C++ in the native engine), for <code>Comet</code> both.`,
  },

  {
    id: "first-edit",
    title: "Your first edit",
    open: "Code/Spinner.gs",
    intro: `
<p>Saving a file is all it takes: the engine notices the change, recompiles and swaps the new code in while the
game runs. Fields with the same name and type keep their values, so nothing starts over.</p>
<p><code>[Property]</code> fields are saved in the scene and <code>[State]</code> fields live only while the game
runs. This scene gives the red box <code>Speed: 120</code>, so changing the default <code>= 90</code> would do nothing
to it. Change the code instead.</p>`,
    steps: [
      { text: `In <code>OnFixedUpdate</code>, make the box turn four times as fast: change <code>Speed * Time.Delta</code> on the <code>WorldRotation</code> line to <code>Speed * 4 * Time.Delta</code>, then save<span class="for-keys"> with <kbd class="mod">S</kbd></span><span class="for-touch"> with the <b>Save</b> button</span>.`,
        edits: [{ file: "Code/Spinner.gs", find: "Rotation.FromYaw( Speed * Time.Delta )", replace: "Rotation.FromYaw( Speed * 4 * Time.Delta )" }],
        done: (c) => c.ok && has(c, "Code/Spinner.gs", /FromYaw\(\s*Speed\s*\*\s*[\d.]+f?\s*\*\s*Time\.Delta\s*\)/) },
      { text: `Now break it on purpose: delete the <code>;</code> at the end of the <code>Spun += ...</code> line and save.`,
        edits: [{ file: "Code/Spinner.gs", find: "Spun += Speed * Time.Delta;", replace: "Spun += Speed * Time.Delta" }],
        expectError: true,
        done: (c) => c.flags.has("error:Code/Spinner.gs") },
      { text: `Put the <code>;</code> back and save.`,
        edits: [{ file: "Code/Spinner.gs", find: "Spun += Speed * Time.Delta\n", replace: "Spun += Speed * Time.Delta;\n" }],
        done: (c) => c.ok && c.flags.has("fixed:Code/Spinner.gs") },
    ],
    look: `After the first save the log under the code says <code>reloaded</code> and the box spins faster at once. In the
<b>Scene</b> tab <code>Spun</code> and <code>Laps</code> carry on from where they were: state is kept across a reload.
With the error, the message shows under the code and on its line, and the game keeps running the last version that
compiled.`,
  },

  {
    id: "one-word",
    title: "GPU to CPU in one word",
    open: "Code/Bouncer.gs",
    intro: `
<p><code>Bouncer</code> only uses its own fields, its transform, time and maths. A class like that runs unchanged
on either side: the base class is the whole difference.</p>
<p>On the GPU the class becomes GLSL, compiled to a compute shader that runs once per instance per tick. On the CPU
the same generated code is compiled as ordinary code and called for each instance: C++ in the native engine,
JavaScript here in the browser.</p>`,
    steps: [
      { text: `Change <code>GpuComponent</code> to <code>CpuComponent</code> on the class line and save, or press the <b>CpuComponent</b> button above the code (it does exactly that).`,
        edits: [{ file: "Code/Bouncer.gs", find: "Bouncer : GpuComponent", replace: "Bouncer : CpuComponent" }],
        done: (c) => c.kind("Bouncer") === "cpu" },
      { text: `Switch it back to <code>GpuComponent</code>.`,
        edits: [{ file: "Code/Bouncer.gs", find: "Bouncer : CpuComponent", replace: "Bouncer : GpuComponent" }],
        done: (c) => c.flags.has("was:Bouncer:cpu") && c.kind("Bouncer") === "gpu" },
    ],
    look: `The right-hand pane flips from <i>Generated GLSL &middot; runs on the GPU</i> to <i>Generated JavaScript &middot;
runs on the CPU</i>, and back. Read both: the body of <code>OnFixedUpdate</code> is the same code twice. The ball
doesn't miss a beat, because its fields (<code>Home</code>, <code>Phase</code>) stay in the same record.`,
  },

  {
    id: "across",
    title: "Components talking across the boundary",
    open: "Code/Follower.gs",
    intro: `
<p><code>Follower</code> runs on the GPU and has a property of type <code>Spinner</code>: a reference to another
object's component (the scene sets <code>"Target": 2</code>, the red box's id). <code>Target.Spun</code> reads a field
of a component that runs on the CPU.</p>
<p>That works because a CPU component's record has the same layout as a GPU one, and after the CPU's calls each tick
its records are copied to the GPU. In the generated GLSL the read is <code>Spinner_Get_Spun(...)</code>: a plain
buffer read.</p>
<p>The rule is: a component writes only its own fields; it reads anyone's.</p>`,
    steps: [
      { text: `Open <code>Follower.gs</code> and find <code>Spinner_Get_Spun</code> in the generated GLSL on the right.`, done: (c) => c.flags.has("viewed:Code/Follower.gs") },
      { text: `Read a second CPU field: make the gold box also step sideways with the Spinner's lap count. Change the last line of <code>OnFixedUpdate</code> to<br><code>WorldPosition = Home + Vector3.Up * ( Seen % 360f ) * 0.2f + Vector3.Left * ( Target.Laps % 4 ) * 20f;</code><br>and save.`,
        edits: [{ file: "Code/Follower.gs", find: "WorldPosition = Home + Vector3.Up * ( Seen % 360f ) * 0.2f;", replace: "WorldPosition = Home + Vector3.Up * ( Seen % 360f ) * 0.2f + Vector3.Left * ( Target.Laps % 4 ) * 20f;" }],
        done: (c) => c.ok && has(c, "Code/Follower.gs", /Target\s*\.\s*Laps/) },
    ],
    look: `The gold box rises as the red one turns and now moves one step sideways per lap: the lap count is computed by a
loop on the CPU and read by a shader. The other direction is not there yet: the <b>CpuComponent</b> button on
<code>Follower</code> is disabled, because a CPU component can't read other components today.`,
  },

  {
    id: "mixed",
    title: "MixedComponent: who owns which field",
    open: "Code/Comet.gs",
    intro: `
<p>A <code>MixedComponent</code> is one class with a side on each. Its <code>OnCpuStart</code>,
<code>OnCpuFixedUpdate</code> and <code>OnCpuUpdate</code> run on the CPU; everything else (here the
<code>[Draw]</code> method that shades the ball) runs on the GPU. Both sides work on one record.</p>
<p>Every field has one owner. Fields marked <code>[Cpu]</code> are the CPU's: they are uploaded after its calls, so the
GPU reads this tick's value. All other fields are the GPU's: the CPU sees them two or three frames late. Nothing
stops the wrong side from writing a field yet; the write is simply overwritten.</p>
<p>In <code>Comet</code> the CPU side moves the ball and writes <code>Speed</code>; the GPU side reads
<code>Speed</code> to pick the colour.</p>`,
    steps: [
      { text: `Open <code>Comet.gs</code>. The right-hand pane shows both sides and, above them, who owns each field.`, done: (c) => c.flags.has("viewed:Code/Comet.gs") },
      { text: `Change the GPU side only: in <code>Shade</code>, make the hot colour green,<br><code>var hot = new Vector3( 0.10f, 1.00f, 0.20f );</code><br>and save.`,
        edits: [{ file: "Code/Comet.gs", find: "var hot = new Vector3( 1.00f, 0.45f, 0.05f );", replace: "var hot = new Vector3( 0.10f, 1.00f, 0.20f );" }],
        done: (c) => c.ok && !!c.saved("Code/Comet.gs") && !/var hot = new Vector3\( 1\.00f, 0\.45f, 0\.05f \)/.test(c.saved("Code/Comet.gs")) && /var hot\s*=/.test(c.saved("Code/Comet.gs")) },
      { text: `Now the CPU side: make it report the opposite, <code>Speed = 1f - MathF.Abs( MathF.Cos( turn ) );</code>, and save.`,
        edits: [{ file: "Code/Comet.gs", find: "Speed = MathF.Abs( MathF.Cos( turn ) );", replace: "Speed = 1f - MathF.Abs( MathF.Cos( turn ) );" }],
        done: (c) => c.ok && has(c, "Code/Comet.gs", /Speed\s*=\s*1(\.0)?f?\s*-\s*MathF\.Abs/) },
    ],
    look: `After the first edit only the GLSL half of the pane changed, and the ball glows green through the middle of its
swing. After the second only the CPU half changed, and the ball now glows at the turns instead: the shader is the
same, the number the CPU hands it is different.`,
  },

  {
    id: "your-own",
    title: "Write your own",
    open: "Code/Spinner.gs",
    intro: `
<p>A component type is a class in a <code>.gs</code> file in <code>Code/</code>; the scene says which objects carry
it. Make one of each.</p>
<p>Scene positions are in metres with Y up (the scene file's units). Inside a component, positions are in inches
with Z up, as in s&amp;box: <code>Vector3.Up</code> is up, <code>Vector3.Left</code> is sideways.</p>`,
    steps: [
      { text: `Press <b>New script</b>, pick <b>GPU component</b>, keep the name <code>Wobbler</code> (or choose one) and create it.`,
        action: { newScript: { template: "gpu", name: "Wobbler" } },
        done: (c) => c.types().some((t) => !c.original(t.file)) },
      { text: `Open the <b>Scene</b> tab and press <b>New object</b>: a sphere, any colour, your component on it. It appears in the game at once.`,
        action: { newObject: { shape: "sphere", color: "#34c759", position: [-1.5, 1, 2], component: "Wobbler" } },
        done: (c) => { const mine = c.types().filter((t) => !c.original(t.file)).map((t) => t.name);
          return c.entities().some((e) => (e.components || []).some((k) => mine.includes(k.type))); } },
      { text: `Now make it yours: in your script's <code>OnFixedUpdate</code>, change <code>Vector3.Up</code> to <code>Vector3.Left</code> and save.`,
        edits: [{ file: "Code/Wobbler.gs", find: "Home + Vector3.Up * (", replace: "Home + Vector3.Left * (" }],
        done: (c) => c.ok && c.types().some((t) => !c.original(t.file) && /Home \+ Vector3\.Left/.test(c.saved(t.file) || "")) },
      { text: `And move it to the CPU with the <b>CpuComponent</b> button.`,
        edits: [{ file: "Code/Wobbler.gs", find: "Wobbler : GpuComponent", replace: "Wobbler : CpuComponent" }],
        done: (c) => c.types().some((t) => !c.original(t.file) && c.kind(t.name) === "cpu") },
    ],
    look: `Your object bobs as soon as it is created, slides sideways after the edit, and keeps doing so when its code moves
to the CPU. The <b>Scene</b> tab shows its <code>Phase</code> running.`,
  },

  {
    id: "which",
    title: "When to use which",
    open: "Code/Spinner.gs",
    intro: `
<table class="mini wide">
<tr><th></th><th><span class="k gpu">GpuComponent</span></th><th><span class="k cpu">CpuComponent</span></th></tr>
<tr><td>runs as</td><td>one GPU thread per instance, all at once</td><td>one call per instance, one after another, on the game thread</td></tr>
<tr><td>good at</td><td>thousands of instances; shading (<code>[Draw]</code>); kernels; physics hooks</td><td>branchy logic; loops whose length is data; a handful of objects</td></tr>
<tr><td>can't do</td><td>unbounded loops (<code>while</code>), recursion, heap, strings as data</td><td>draw hooks, kernels, messages, textures; reading other components (yet)</td></tr>
</table>
<p><b>Use the GPU</b> when there are many of something, or when it draws. <b>Use the CPU</b> for the few things
that decide: a game mode, a state machine, and (planned, not there yet) files, sockets and native libraries.
<b>Use Mixed</b> when one object needs both: logic on the CPU, looks on the GPU.</p>
<p><b>What crossing costs.</b> CPU to GPU is cheap and immediate: the records of CPU components (and the
<code>[Cpu]</code> fields of mixed ones) are uploaded every tick, before the GPU's work. GPU to CPU is late: the
GPU-owned fields of a mixed component reach the CPU two or three frames afterwards. And CPU components are called
one by one, so ten thousand of them cost ten thousand calls; ten thousand GPU instances cost one dispatch.</p>
<p><b>Limits today.</b> A CPU component can use its own fields, its transform, <code>Time</code>, <code>Input</code>
and the maths, nothing else. Natively CPU components are macOS only so far. In this page the CPU side is JavaScript,
where the native engine compiles C++.</p>`,
    steps: [
      { text: `Try the other direction: <code>Spinner</code> counts its laps with a loop whose length depends on data. Move it to the GPU with the <b>GpuComponent</b> button. It still compiles, because the <code>for</code> has a condition; the GPU just has to run it per instance.`,
        edits: [{ file: "Code/Spinner.gs", find: "Spinner : CpuComponent", replace: "Spinner : GpuComponent" }],
        done: (c) => c.kind("Spinner") === "gpu" },
      { text: `Open <code>Follower.gs</code>: it didn't change and still works. Reading <code>Target.Spun</code> is the same whether the Spinner runs on the CPU or the GPU.`, done: (c) => c.flags.has("viewed:Code/Follower.gs") },
    ],
    look: `The red box keeps turning and the gold one keeps following. The <b>Reference</b> (top bar) lists what each side
can use today.`,
  },

  {
    id: "primes",
    demo: "primes",
    title: "Prime finder: the same work on the CPU and on the GPU",
    open: "Code/PrimeFinder.gs",
    intro: `
<p>4096 boxes, one <code>PrimeFinder</code> each. Every finder has its own block of numbers and tests them for
primes the slow, honest way: divide by every odd number up to the square root. That is the whole workload, and it is
there to be heavy.</p>
<p>The work per frame is the load. It starts near nothing and climbs for <code>RampSeconds</code> (60) to what fills
a frame on this machine: in its first two seconds the script measures that itself, by adding work until frames take
twice as long. If frames get slower than <code>SlowFrame</code> (50 ms) it backs off, so the page stays usable and no
single piece of GPU work gets long. The boxes rise with the load and hop when they find a prime.</p>
<p>The class only uses its own fields, its transform, time and maths, so it runs unchanged on either side.</p>`,
    steps: [
      { text: `Open the <b>Usage</b> tab and watch the ramp start: numbers tested per second climbs with the load.`, done: (c) => c.flags.has("tab:usage") && (c.flags.has("ramp:gpu") || c.flags.has("ramp:cpu")) },
      { text: `Open <code>PrimeFinder.gs</code> and press <b>CpuComponent</b>. The ramp starts again, now on the CPU.`,
        edits: [{ file: "Code/PrimeFinder.gs", find: "PrimeFinder : GpuComponent", replace: "PrimeFinder : CpuComponent" }],
        done: (c) => c.kind("PrimeFinder") === "cpu" },
      { text: `Let it climb for a while, then compare <i>numbers tested per second</i> with what the GPU did at the same load.`, done: (c) => c.flags.has("ramp:cpu") },
      { text: `Switch back with <b>GpuComponent</b>.`,
        edits: [{ file: "Code/PrimeFinder.gs", find: "PrimeFinder : CpuComponent", replace: "PrimeFinder : GpuComponent" }],
        done: (c) => c.flags.has("was:PrimeFinder:cpu") && c.kind("PrimeFinder") === "gpu" },
    ],
    look: `The same loop, the same numbers, a very different speed. On the GPU every finder is its own thread: 4096 of them
work at the same moment. On the CPU they run one after another on one core, here as JavaScript (C++ in the native
engine). Measured in this page on an Apple M1 Pro in Chrome, at full load: about <b>17 million</b> numbers tested per
second on the GPU (35 ms of GPU work in a 45 ms frame) and about <b>2.2 million</b> on the CPU (34 ms of JavaScript in
a 50 ms frame, while the GPU needs 7 ms to draw), so roughly eight times as many. The long frames are the script's own
limit, not a fault. Your machine will give other numbers: read them off the
<b>Usage</b> tab. One GPU thread alone is slow, slower than the CPU: with 1024 finders instead of 4096 the GPU only
managed 2.6 times the CPU. The GPU wins by how many run at once.`,
  },
  // [demolition] the third demo (an export of its own: examples/demolition)
  {
    id: "demolition",
    demo: "demolition",
    title: "Demolition: bring it down safely, on the GPU, the CPU or both",
    open: "Code/BlastSensor.gs",
    intro: `
<p>Four old structures: a brick chimney, a bridge, a tower block and a factory. Each is built from boxes that are real
rigid bodies in the engine's physics: masonry is held by weight and friction alone, concrete and steel members are
tied with <b>welds</b> (breakable joints). Nothing about a collapse is scripted. You choose which <b>charges</b> go
off and how long apart, and the solver does the rest.</p>
<p>The game is to bring the structure down <i>safely</i>: into the green zone, away from the houses, the road and the
bridge next door. The score is the share of the pieces brought down, less twice the share that ends up outside the
zone, less 5 for every piece that ends up against something protected.</p>
<p><b>What a charge does.</b> Every piece carries a <code>BlastSensor</code>. While charges are sounding it cuts
each of the piece's six faces into patches (16 a face by default) and, for every patch and every charge, works out
the pressure pulse that reaches it: when it arrives (340 m/s), how hard (falling off with the cube of the distance),
its shape in time (a push, then a weaker suction), once for the charge and once for its reflection off the ground.
The patches add up to a push and a twist on the piece, and to the damage of its hardest-hit face. A second
component, <code>BlastBody</code>, applies them to the rigid body. A piece whose damage passes its strength is broken
up and leaves the solver: that is how a cut takes a wedge out of a chimney. For the chimney's 720 bricks that is
about 690 000 pulses a tick: real work, and it is a game model of a blast, not a simulation of air.</p>
<p><b>What runs where.</b> The rigid-body solver always runs on the GPU. <code>BlastSensor</code> uses only its own
fields, the clock and the keys, so it runs on either side: as a <code>GpuComponent</code> every piece is one GPU
thread, as a <code>CpuComponent</code> the pieces are done one after another in JavaScript (C++ in the native
engine). The <b>Mixed</b> build splits it: the maths on the CPU, and a GPU side that reports each body's position to
it and shades the piece by its damage. The CPU side cannot call physics: it reads what the GPU side reported, a frame
or two late.</p>`,
    steps: [
      { text: `In the <b>Demolition</b> tab, press <b>Detonate</b> (or <kbd>Space</kbd> in the game). Charge 1 is armed: it sits inside the chimney on the side of the green zone.`, done: (c) => c.flags.has("demolition:fired") },
      { text: `Watch it fall and come to rest, then read the score. <span class="for-keys">The mouse looks (click the game first), <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> fly, the arrow keys circle.</span>`, done: (c) => c.flags.has("demolition:settled") },
      { text: `Press <b>Reset</b>, then switch <i>Blast logic runs on</i> to <b>CPU</b>. The code panel shows the same class with one word changed, and what it compiles to is now JavaScript.`, done: (c) => c.flags.has("demolition:mode:cpu") },
      { text: `Detonate again and compare the rows of <i>Measured in this page</i>: ms per frame, GPU ms, CPU-component ms.`, done: (c) => c.flags.has("demolition:mode:cpu") && c.flags.has("demolition:fired") },
      { text: `Switch to <b>Mixed</b>: the pieces now darken where the blast scorched them, drawn by the GPU side from what the CPU side decided.`, done: (c) => c.flags.has("demolition:mode:mixed") },
      { text: `Try another level, arm other charges (the numbered buttons, or <kbd>1</kbd> to <kbd>6</kbd>) and change the delay. The tower wants its inner columns to go first.`, done: (c) => c.flags.has("demolition:level") },
    ],
    look: `Read the numbers for what they are. The solver is on the GPU in all three modes: after the blast the
collapse costs the same whichever side you chose. What the switch moves is the blast itself: on the GPU every piece
works out its pulses on its own thread, on the CPU the pieces are done one after another. Measured in headless
Chrome on an Apple M1 Pro, 720 bricks, default detail: about 60 frames per second through the blast on the GPU, about
20 on the CPU (39 ms of JavaScript a frame). Your machine will give other numbers: they are in the panel.`,
  },
  // [frontier] the site's first screen (an export of its own: examples/frontier, packed by tools/web/frontier-web.mjs)
  {
    id: "frontier",
    demo: "frontier",
    title: "Frontier: change how the player moves",
    open: "Code/FpsCamera.gs",
    intro: `
<p>Five scenes built from one kit of models, each with its own sky, haze and grade drawn by a pass over the picture.
You walk through them as <code>FpsCamera</code>: one GPU# class, a <code>GpuComponent</code>, that reads the keys (or
the stick), asks the engine's physics for the ground under its feet and what its capsule touched, and sets its body's
velocity every tick. The collisions are real rigid-body physics on the GPU: walls, rocks and vehicles stop you.</p>
<p>The same script is on an object of every scene, so an edit holds in all five. <b>Play full screen</b> (the button
on the game) goes back to the game alone.</p>`,
    steps: [
      { text: `Jump higher. In <code>OnFixedUpdate</code> a jump sets the upward speed: <code>Rise = JumpSpeed;</code> (230 inches a second, about 0.85 m up). Make it <code>Rise = JumpSpeed * 2f;</code> and save. (Changing the property's default would not reach the player already in the scene: a hot reload keeps every instance's values.)`,
        done: (c) => /Rise = JumpSpeed \* 2f;/.test(c.saved("Code/FpsCamera.gs") || "") && c.ok,
        edits: [{ file: "Code/FpsCamera.gs", find: "Grounded = 0; Rise = JumpSpeed; }", replace: "Grounded = 0; Rise = JumpSpeed * 2f; }" }] },
      { text: `Walk a step, then jump (<kbd>Space</kbd>, or the Jump button on a touch screen): four times as high, since the height goes with the square of the speed. The state was kept across the reload: you are where you were.`, done: (c) => c.flags.has("walked") },
      { text: `Run faster: the line that picks the speed is <code>var speed = Input.Down( "Run" ) ? RunSpeed : WalkSpeed;</code>. Double the run, save, and hold <kbd>Shift</kbd> (or push the stick to its rim).`,
        done: (c) => /\? RunSpeed \* 2f :/.test(c.saved("Code/FpsCamera.gs") || "") && c.ok,
        edits: [{ file: "Code/FpsCamera.gs", find: 'Input.Down( "Run" ) ? RunSpeed : WalkSpeed;', replace: 'Input.Down( "Run" ) ? RunSpeed * 2f : WalkSpeed;' }] },
    ],
  },
];
