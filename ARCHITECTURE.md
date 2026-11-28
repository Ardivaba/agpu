# A&GPU architecture

A&GPU is a GPU-first game engine. Games run on **`sgpu`**, a native C11 + Vulkan 1.3 runtime in this
repository, and their gameplay is written as Shadertoy-style GLSL, or in GPU# (C# syntax compiled to that GLSL,
`tools/gsharp`). There is no CPU-side renderer, physics engine or managed game runtime underneath.

A&GPU was built inside a fork of s&box and extracted from it into this repository. Its component model, units and
axes still follow s&box conventions (see "GPU components"), and scenes exported from an s&box project load as they
did. The editor it was first driven from was the s&box editor with an addon (C#, P/Invoke to `sgpu.dll`): that addon
stayed in the fork and is not part of this repository. Where this document says "the editor", "the s&box editor" or
names an addon class (`SgpuSceneMirror`, `GpuComponent`, ...), it describes that host: read it as the contract any
host of `include/sgpu.h` follows. The hosts in this repository are the players (`src/player`, `mac/player`,
`web/src`) and the standalone editors in `editor/`.

```
 ┌──────────────────────── A host: an editor or a tool (any language with a C FFI) ─────────────────────────┐
 │   • a viewport  ── native window ──▶ sgpu swapchain (Vulkan)                                             │
 │   • pass/shader editor, hot reload, scene outliner + inspector, Play/Pause/Step, Publish                 │
 │   • calls into sgpu.dll / libsgpu.dylib (flat C ABI, include/sgpu.h)                                     │
 └──────────────────────────────────────────────┬──────────────────────────────────────────────────────────┘
                                                │ same library, same project files
 ┌──────────────────────── Published game (no .NET, no Source 2) ──────────────────────────────────────────┐
 │  sgpu-player.exe ─▶ sgpu.dll ─▶ vulkan-1.dll (driver)                                                   │
 │  project.json (Shadertoy JSON + "sgpu" block) + *.spv + assets                                           │
 └─────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## Principles

1. **The GPU owns the game.** Game state, gameplay rules, physics, rendering and scene data live in GPU
   resources and are advanced by shaders. The CPU only: samples input, moves bytes over the network,
   plays audio that the GPU asked for, and presents frames.
2. **Shadertoy is the base syntax.** A project is a Shadertoy export (`renderpass[]`: Common, Buffer A–D,
   Image, `iChannel0..3`, `mainImage`). Any Shadertoy export runs unmodified. Extensions are opt-in and
   additive (extra pass types, extra uniforms, extra channel types, an `"sgpu"` block).
3. **No compilers or managed code in shipped games.** Shaders are compiled to SPIR-V at build time
   (glslang for GLSL, DXC for the HLSL physics kernels). The editor compiles on save for hot reload.
4. **Native, dependency-light.** C11, Vulkan via volk, Win32 windowing, WinSock, miniaudio, stb_image.
   Built with `zig cc` (bundled clang + mingw headers); toolchain is fetched into `.toolchain`.

## Layout

```
(repository root)
  include/sgpu.h            public C ABI (editor P/Invoke + player). Stable, versioned (SG_API_VERSION).
  src/core/                 device, memory, buffers, images, pipelines, swapchain, offscreen, screenshots
  src/shadertoy/            project loader (JSON), pass graph, uniforms, channels, ping-pong buffers
  src/game/                 fixed tick clock, state buffers, input, events ring, hot reload
  src/physics/              GPU Box3D host side (buffers, dispatch sequence, commands, queries)
  src/scene/                GPU scene (entities, meshes, materials) + raster renderer + picking
  src/net/                  host/client replication over UDP (WinSock)
  src/audio/                miniaudio playback of GPU events
  src/recorder/             in-game video recorder: presented frame → NV12 (compute) → H.264 + AAC .mp4 (Media Foundation)
  src/player/main.c         sgpu-player.exe
  shaders/                  engine shaders + gameplay includes (sgpu.glsl), physics kernels (HLSL)
  third_party/              volk, miniaudio, stb_image(_write), cJSON (vendored, single-file)
  tests/                    headless tests (render to offscreen, compare/inspect PNGs and buffer dumps)
  build.mjs                 build script (zig cc; the system clang on macOS) → build/sgpu.dll, sgpu-player.exe
  tools/gsharp/             the GPU# compiler (gsc, .NET) → build/gsharp/
  mac/, web/                the macOS port (MoltenVK) and the web port (WebGPU)
  examples/                 the projects
```

## Project format

A project folder contains `project.json` (Shadertoy export schema) and source files. Pass `code` may be
inline (as exported by Shadertoy) or `"file": "buffer_a.glsl"` (preferred for editing).

```jsonc
{
  "info": { "name": "My Game" },
  "renderpass": [
    { "type": "common", "file": "common.glsl" },
    { "type": "buffer", "name": "Buffer A", "file": "state.glsl",
      "inputs":  [{ "channel": 0, "type": "buffer", "id": "A" }, { "channel": 1, "type": "keyboard" }],
      "outputs": [{ "id": "A", "channel": 0 }],
      "sgpu": { "size": [64, 8], "rate": "tick", "format": "rgba32f" } },   // EXTENSION (optional)
    { "type": "compute", "name": "Gameplay", "file": "gameplay.glsl",       // EXTENSION pass type
      "sgpu": { "rate": "tick", "dispatch": [1, 1, 1], "local": [64, 1, 1] } },
    { "type": "image", "file": "image.glsl", "inputs": [{ "channel": 0, "type": "scene" }] }
  ],
  "sgpu": {                                    // EXTENSION block, all optional
    "tickRate": 60,                            // fixed simulation rate for "rate":"tick" passes
    "state":   { "bytes": 65536 },             // persistent SSBO `sg_state` (resolution independent)
    "players": 8,                              // max players (input slots)
    "physics": { "maxBodies": 4096, "gravity": [0, -9.81, 0], "substeps": 4 },
    "scene":   "scene.json",                   // GPU scene (meshes, materials, bodies)
    "events":  { "capacity": 256, "sounds": ["sounds/shot.wav"] },
    "net":     { "replicate": ["Buffer A", "state", "physics"], "rate": 20, "port": 27015 }
  }
}
```

### Shadertoy compatibility (must match shadertoy.com)

Uniforms `iResolution, iTime, iTimeDelta, iFrameRate, iFrame, iChannelTime[4], iChannelResolution[4],
iMouse, iDate, iSampleRate`; `iChannel0..3` samplers; `mainImage(out vec4, in vec2)`; Common prepended
to every pass; buffers are rgba32f ping-pong (a buffer reading itself sees last frame); keyboard channel
is a 256×3 R8 texture (row 0 held, 1 pressed this frame, 2 toggled) indexed by JS keyCode; Image output
is presented. Channel types: `buffer`, `keyboard`, `texture` (png/jpg + `data:file.bin` float textures
and `noise:rgba:256` as in `../shaders`), `cubemap`, `volume` (later). Sampler filter/wrap/vflip honoured.

### Extensions (all names prefixed so they never collide with Shadertoy code)

Uniforms (always declared, zero when unused):
| name | type | meaning |
|---|---|---|
| `iTick` | `int` | fixed-rate simulation tick index |
| `iTickDelta` | `float` | 1 / tickRate |
| `iMouseDelta` | `vec2` | raw relative mouse motion this tick (pointer lock friendly) |
| `iPlayer` | `int` | local player slot (0 = host/offline) |
| `iPlayerCount` | `int` | connected players |
| `iNetRole` | `int` | 0 offline, 1 host, 2 client |
| `iEditor` | `int` | 1 when running inside the editor viewport in edit (not play) mode |

Channel types: `players` (per-player input texture: 256×(4·players), per player 3 keyboard rows + an input row, see
`sgpu.glsl`), `scene` / `scene_depth` (raster scene color/depth), `state` (state SSBO viewed as texture).

Pass types: `compute` with `void mainCompute(uvec3 id)`; may read/write `sg_state[]`, read/append
physics commands, read bodies, append events.

Pass rate: `"frame"` (default, Shadertoy behaviour) or `"tick"` (runs `n` times per frame to catch up the
fixed clock; deterministic tick index). Pass size: `"size":[w,h]` fixes a buffer's resolution so state
survives window resizes.

The include `sgpu.glsl` (auto-prepended after Common for extension projects) provides helpers:
`sgKey(code)`, `sgKeyPressed`, `sgKeyToggled`, `sgInput(player)`, `sgEmit(type, a, b)` (event ring),
`sgSound(id, pos, vol, pitch)`, physics helpers `sgBody(i)`, `sgRaycast(...)`, `sgApplyImpulse(...)`,
`sgSpawnBody(...)`, scene helpers, and the `sg_state` SSBO.

### Networking model

Host-authoritative snapshot replication. Clients send their input (keyboard rows + mouse + buttons)
each tick to the host; the host feeds all players' inputs to the `players` channel. Every 1/rate s the
host reads back the replicated resources (buffers / state SSBO / physics bodies) and sends them as a
versioned, chunked, compressed snapshot over UDP; clients upload the latest snapshot and keep simulating
locally between snapshots (implicit prediction). The CPU never interprets game data.

### GPU → CPU events

A ring SSBO `sg_events` (`uvec4` records: type, a, b, c + vec4 payload). Read back asynchronously each
frame (N-frame latency) and dispatched to: audio (`SG_EVENT_SOUND`), editor log (`SG_EVENT_LOG`), and
user callbacks via the C API. Ringgate-style sound rows (`"events":{"buffer":..}`) are also supported for
compatibility with `../shaders`.

## Editor integration

> This section describes the first host of the runtime: the s&box editor with the A&GPU addon, where the engine was
> built. That addon is not in this repository; the section stays as the description of what a host does through
> `include/sgpu.h` (views, the scene mirror, picking, Play, Publish).

The s&box editor is kept as it is: Scene view, Game view, hierarchy, inspector, prefabs, gizmos. There are no special
"GPU" docks. What changes is underneath:

* **Rendering:** the standard views (`SceneRenderingWidget`: Scene view, Game view) render through sgpu instead of
  Source 2. Each view gets an `sg_view` on its native window and is drawn with its own camera via
  `sg_game_render_view`. A Source 2 fallback can be switched on for debugging.
* **Scene mirror:** `SgpuSceneMirror` syncs the managed s&box scene into an sgpu scene every frame, incrementally
  (`sg_game_create_scene`, `sg_scene_upsert_mesh/material/texture`, `sg_scene_set_entities`, lights, environment).
  Model geometry and textures are read from the loaded models and cached. Create a Box in the hierarchy and the
  views show it, drawn by sgpu.
* **Gizmos, selection, picking** go through sgpu (lines, gizmo meshes, selection outline, id-buffer picking).
* **Play** runs the scene on sgpu: GPU components (`Code/*.glsl`), GPU physics for colliders and rigidbodies, and
  sgpu rendering in the Game view. No C# game code runs and none is compiled for A&GPU projects.
* **Export** (the editor's normal Export... wizard) exports the startup scene as Play does, compiles everything (GLSL and
  GPU#) to SPIR-V and writes the player as `<game>.exe` + `sgpu.dll` + runtime kernels + the game in `game/` (sources,
  cache, referenced files), a folder with no managed assemblies and no Source 2 files, test-run with no shader compiler.
* **Gizmo text and sprites:** gizmo / debug / TextRenderer text uses the runtime's built-in SDF font
  (`sg_game_set_overlay_text`); SpriteRenderers are quads with billboard materials (`SG_MATERIAL_BILLBOARD`).
* The editor host itself still runs on the downloaded Source 2 binaries (Qt windows, asset compilation and loading).
  Shipped games do not.

Raw Shadertoy projects (`project.json` with passes) remain supported by the runtime and `sgpu-player` as an advanced
option and for compatibility with existing shaders such as Ringgate.

## Physics

GPU Box3D (from `../shaders`) compiled with DXC `-spirv`. Host side lives in `src/physics`; see
`src/physics/README.md` for buffer layouts and the dispatch sequence once ported.

## GPU components (the gameplay programming model)

Nothing new to learn for s&box developers: it is the same scene, GameObjects and components, the same "New
Component", "Add Component" and inspector. The only difference is the language a component is written in: a
component is a GLSL file in `Code/` instead of a C# file, and its instances run on the GPU. Project JSON, passes and
bindings are generated behind the scenes; hand-written Shadertoy passes remain available for advanced use.

Components can also be written in **GPU#** (`Code/*.gs`): s&box-style C# that a compiler front end
(`tools/gsharp`, gsc) turns into the GLSL component format below, so they go through exactly the same pipeline
(and every feature they use is a GLSL feature). See [`docs/gsharp.md`](docs/gsharp.md).

```glsl
// Code/Rotator.glsl
[Property, Range(0, 720)] float Speed = 90.0;     // degrees per second, editable in the inspector
[Property] vec3 Axis = vec3(0.0, 0.0, 1.0);          // s&box axes: Z is up
[State] float Spun;                               // per-instance persistent field, not shown in the inspector

void OnStart()
{
    Spun = 0.0;
}

void OnFixedUpdate()
{
    float a = radians(Speed) * iTickDelta;
    Rotation = sgQuatMul(sgQuatAxisAngle(normalize(Axis), a), Rotation);   // Axis (0,0,1) = up
    Spun += a;
}
```

### File rules

* Location: the project's `Code/` folder (any subfolder), like C# components. One component per file; the type name
  is the file name without `.glsl` (a valid identifier, unique per project). A `.glsl` file is a component when it
  declares a `[Property]`/`[State]` field or a lifecycle method; other `.glsl` files are shared code to `#include`. Optional first-line metadata comments:
  `//@ title "Spinning Thing"`, `//@ category "Motion"`, `//@ icon "rotate_right"`, `//@ order 10` (execution order,
  default 0, ties by name).
* Per-instance fields are top-level declarations with an attribute list:
  * `[Property, ...] type Name = default;` — saved in the scene, shown in the inspector, readable/writable at run time.
    Inspector attributes: `Range(min, max)`, `Step(x)`, `Color` (vec3/vec4 as a colour picker), `Title("...")`,
    `Group("...")`, `Description("...")`, `Hide`.
  * `[State] type Name;` or `= default` — persistent per instance, zeroed/defaulted on spawn, not saved, replicated.
  * `[Local] type Name;` or `= default` — like `[State]` but per machine: never replicated, never overwritten by a
    snapshot, not saved, not in the inspector (what one machine shows: a screen flash, a camera shake).
  * Supported types: `float int uint bool vec2 vec3 vec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 mat4`, and `Entity`
    (a uint entity id; the inspector shows a GameObject picker; 0 = none). Fixed-size arrays: `[Property] float W[4];`.
  * Asset properties (not arrays, `[Property]` only): `Texture` (png/jpg/tga..., RGBA8 UNORM as the Shadertoy loader
    uploads it: no sRGB decode, no flip, mipmapped; default sampler mipmap + repeat) and `DataTexture` (a `.bin`: int32
    width, int32 height, then width*height RGBA float32; RGBA32F, nearest + clamp). The default is a path in quotes
    (`[Property] Texture Atlas = "shadertoy/ringworld_atlas.png";`); `Filter("nearest"|"linear"|"mipmap")` and
    `Wrap("clamp"|"repeat")` choose the sampler. In code the field is a `sampler2D` (`texture(Atlas, uv)`, `textureLod`,
    `texelFetch`, `textureSize`); `T_Get_<Field>(i)` returns the texture slot and `sgTexture(slot)` is that slot as a
    `sampler2D`, so any component program can read another type's texture. Paths resolve like the project's other
    assets: absolute, the project folder (`..` allowed), the assets root, the project folder's parents. Each distinct
    (file, kind, sampler) loads once into one bound array of 64 (slot 0 = a black stand-in, also used for missing files,
    which are logged). The scene stores the path string; instances store the slot.
* Everything else is ordinary GLSL (constants, helper functions, `#include`). Common and `sgpu.glsl`, the scene,
  physics and audio GLSL are all available.
* Lifecycle functions, all optional, all `void` and parameterless:
  `OnStart()` (first tick the instance exists), `OnFixedUpdate()` (every tick), `OnUpdate()` (every frame, before
  rendering; use for visuals), `OnDestroy()` (the tick it is removed), `OnPhysicsStep()` (inside the physics solver,
  every substep, for an instance whose GameObject has a body: `sgStepVelocity/SetVelocity/AngularVelocity/
  SetAngularVelocity/AddForce/Mass/Position` change that body directly, no command queue).
* Render hook, optional: `bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)` makes the component
  draw itself (see "Components that draw themselves").
* Attributed functions: `[Message]` / `[Rpc(To)]` (calls between instances and machines, "Messages and RPCs") and
  `[Draw(...)]` (mesh vertex/pixel shaders, screen passes, "Draw hooks").
* Surface Up, optional: `vec3 OnUpAt(vec3 pos, out float weight)` returns the land's up at `pos` (s&box space, any length) and
  how strongly the instance claims that point (0..1, falling off smoothly with distance). The editor's Scene view camera
  ("Surface Up" toolbar toggle, per viewport, on by default) yaws around and levels to normalize(Σ wᵢ·upᵢ + max(0, 1 − Σwᵢ)·Z),
  smoothed: a ring world's land inside it, away from a planet's centre near it, world Z elsewhere. `sgViewUnrolled` is set
  when the view shows unrolled layouts (return their up). One compute dispatch per type with OnUpAt per editor frame, a
  few vec4 read back asynchronously (`sg_game_query_up`); never runs in games.
* Procedural audio, optional: `vec2 OnAudio(float t)` returns the instance's stereo sample at audio time `t` (see
  "Audio from components").

### Units and axes

Components use **s&box conventions**: inches, Z up, X forward, Y left, the same numbers the inspector shows, so C#
component code ports over directly. `Position`, `Rotation`, `Scale`, velocities, gravity, raycast inputs and results
are all in this space inside a component. The runtime converts once at the boundary to its internal render/physics
space (meters, Y up); component code never sees the internal space.

### Implicit members (like `this` in C#)

| Name | Meaning |
|---|---|
| `Position`, `Rotation` (quat xyzw), `Scale` | the GameObject's world transform (read/write, an lvalue into the scene instance) |
| `EntityId` | the GameObject's stable id (`uint`) |
| `Body` | its physics body index, or `SG_NONE` |
| `Enabled` | `bool`, write `false` to disable this component instance |
| `ComponentIndex` | this instance's index within its type |

Other components are reached by entity: the compiler generates, for every component type `T`,
`bool T_Has(uint entity)`, `uint T_Find(uint entity)` (instance index or `SG_NONE`) and accessors
`T_Get_Field(uint instance)` / `T_Set_Field(uint instance, value)` for each field, e.g. `Health_Set_Hp(i, Health_Get_Hp(i) - 10.0)`.
Writes to another instance race with that instance's own update; prefer messages (below), events or atomics.

### Messages and RPCs (calls between instances and machines)

```glsl
[Message] void Damage(float amount, vec3 from) { Health -= amount; }          // runs on the receiving instance
[Rpc(Owner)] void Flashbang(vec3 at, float strength) { FlashTime = iTime; }    // Owner | Others | All | Host
Player_Send_Damage(otherEntity, 10.0, Position);                               // generated for every type and method
```

A `[Message]` call is recorded on the GPU (one atomic append to an inbox of 64-byte records) and applied before the next
tick by one thread per receiving instance, in a deterministic order (sending event, sender type, sender instance,
sequence), so senders never race on the receiver's fields. An `[Rpc]` call goes through the same inbox on the target
machines: it is emitted only by the machine controlling the sender (the `[Owner]` slot's client, else the host), the
part for other machines is read back from a GPU ring and shipped by the net module as opaque reliable messages (it
reads only the routing bits), and receivers upload it for their next tick. Details: `src/components/README.md`.

### Execution

Per tick: messages and RPCs received since the last tick, every type's `OnStart` for new instances, then `OnFixedUpdate` for all types in `order`, then the project's
own tick passes, then physics. Per frame: `OnUpdate`, then frame passes, scene render, Image. Each (type, event) is one
compute dispatch with one thread per instance (64-wide groups). Instances of one type never run the same event twice
in a tick.

### Components that draw themselves (`OnRenderPixel`)

Things that can't be meshes (a ray traced ring world, a black hole, a portal) are components with a render hook:

```glsl
// Called for each pixel of each rendered view, once per enabled instance, inside the scene's opaque pass.
// ro/rd: the view ray in s&box space (inches, rd normalized; ro = the eye). hitT in: the nearest distance drawn so far
// by rendering components (1e30 if none); color in: what they drew (0 if none). Return true to make color the pixel's
// colour; lowering hitT also moves the pixel's depth and entity id to this surface.
bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
```

* **Order.** Per pixel, types run in execution order (`//@ order N`, then type name), instances in index order. Returning
  true without lowering hitT changes the colour only (e.g. an atmosphere over a sky); a pixel no call drew keeps what
  the meshes and the sky drew there.
* **Depth.** hitT becomes the scene's reverse-Z depth (camera relative, so large coordinates keep their precision), so
  traced surfaces and raster meshes depth-test against each other; hitT at or beyond the far plane (>= 1e29 for a sky
  at infinity) is the far plane. The pixel's entity id (and selection outline) is the instance that set hitT, so
  picking in the editor selects its GameObject. `color` is linear HDR, already lit: by the component's own math, or by
  the scene's lighting like a mesh, `sgLightingStandard(sgSurface(pos, normal, albedo, roughness, emissive))` (sun with
  the shadow map, point/spot lights, ambient, fog: the same code as `forward.frag`). Traced surfaces receive mesh
  shadows but don't cast scene shadows.
* **In scope.** Fields, `Position/Rotation/Scale/EntityId` (read-only), every accessor and texture, `iTime` (advancing in
  the editor's edit mode too), `sgSunDirSbox()` (towards the sun, unit), `sgSunColor()` (linear, intensity included),
  `sgCameraPosSbox()`, `float sgPixelAngle` (2 tan(fovY/2) / viewport height, for LOD), `bool sgViewUnrolled` (the view asks components
  with a curved layout (rings) to draw their unrolled/flat layout for editing: the editor Scene view's "Unrolled"
  toolbar toggle, per viewport; always false in game views, Play and the player; `SG_RENDER_UNROLLED` in sgpu.h). The same file is also compiled for
  its compute events, where these helpers are constants; guard derivatives (`dFdx`, `fwidth`) with `#ifdef SGPU_FRAGMENT`
  in a component that also has `OnUpdate`/`OnFixedUpdate`. `SG_RENDER_PIXEL` is defined in the render program.
* **Continuation rays** (lenses, portals): `sgContinueRay(ro2, rd2, throughput)` in a call that returns true and lowers
  hitT makes the pixel `color + throughput * trace(ro2, rd2)`, where trace runs every rendering type again for the new
  ray from scratch (hitT 1e30, colour 0; meshes not included). A later nearer surface cancels it. Non-blocking calls
  (true, hitT unchanged) dim it through `vec3 sgBehind` / `sgAttenuateBehind(t)`. `int sgRayLevel` (0 = camera ray) and
  `bool sgCanContinue`: two continuation levels; at the last one sgContinueRay is ignored (draw a fallback). Depth and
  entity id stay the camera ray's. Turned on when a component file contains `sgContinueRay`.
* **Everywhere.** Edit mode (editor Scene view: the editor gives its scene game the project's `Code/` and each GameObject
  with GPU components an entity, `sg_game_set_components_dir` / `sg_game_set_entity_components`), Play and the player.

Implementation: one fullscreen fragment program per rendering type, through a scene render hook
(`sg_scene_add_hook`: `prepare` outside rendering after the GPU camera and culling, `draw` inside the opaque pass). With
one rendering type and no continuations its program draws directly into the opaque pass (hdr, ids, `gl_FragDepth`,
discarding pixels nobody drew). Otherwise every type runs per ray level into a per-view accumulator buffer (buffer
device address, one vec4 plane per quantity: 32 B/pixel, 160 B/pixel with continuations), and the last type's program
composites the levels in the opaque pass. Programs write back only what changed; pending continuations are flags in
the pixel's id plane, so a deeper level costs pixels without one a single 16-byte load, and the deeper levels are
indirect draws whose instance count stays 0 until some pixel of the level above continued (subgroup-elected atomic).

### Draw hooks (`[Draw]`: custom mesh shaders and screen-space passes)

```glsl
[Property] SkinnedModelRenderer Body;                                     // an Entity: the GameObject whose mesh is drawn
[Draw(Body)] SgVertexOut BodyVertex(SgVertex v) { return sgProject(v.position - v.normal * Dent); }
[Draw(Body)] vec4 BodyPixel(SgSurface s) { return sgLightingStandard(s) + vec4(Rim, 0.0); }
[Draw(AfterLighting)] vec4 Hurt(SgScreenPixel px) { if (Slot != iPlayer) return px.color; ... }
```

A component can take over how a mesh is drawn: the vertex hook gets each vertex after skinning (world position,
normal, uv; s&box space) and returns where it goes (`sgProject`), in the camera pass and the shadow pass alike; the
pixel hook gets the surface (material colour, normal, view direction, ...) and returns the lit colour, with the
scene's own lighting available as `sgLightingStandard`. `[Draw]` without an argument draws the component's own
GameObject; `[Draw] bool F(ro, rd, hitT, color)` is another `OnRenderPixel`. GPU side only: per (component type, mesh
field) a claim program marks the drawn instance slots before culling, culling routes their submeshes into the
variant's indirect lists, and the components module draws those lists with generated pipelines inside the scene's
shadow and opaque passes. Screen hooks run after lighting on the linear HDR image (one fullscreen pass per type, over
its instances), read scene colour/depth at any uv (`sgSceneColor`, `sgSceneColorBlur`, `sgSceneDepth`,
`sgScreenWorldPos`) and gate per machine with `iPlayer`. Details: `src/components/README.md`.

### Audio from components (`OnAudio`)

```glsl
[State] float Throttle;                                   // written in OnFixedUpdate like any state
vec2 OnAudio(float t) {
    float hum = sin(6.2831853 * sgOsc(0, 60.0 + 200.0 * Throttle));   // phase-continuous oscillator
    return sgAudioAt(Position, 0.3 * Throttle * hum, 2000.0);         // panned + attenuated from the camera
}
```

The GPU computes the sound itself; the CPU only moves finished samples to the device. Every frame in play mode,
when something listens (an output device or `--audio-capture`), the components module renders the next block of samples
at 48 kHz: one compute dispatch per type with OnAudio, one thread per sample looping over the type's instances (so
an instance's branches are uniform across a subgroup), types adding into the same block in execution order (no
atomics; the same input gives the same samples). The block lands in a host-visible slot. Once its frame has finished
it is pushed to the audio module's component stream (`SG_AUDIO_STREAM_COMPONENTS`), which miniaudio mixes with the event
voices and the Sound pass stream. Blocks lie back to back on a sample cursor (`t` = cursor / rate). Each frame tops
queued + in flight up to about four frame times + 15 ms, so latency follows the frame rate (about 3 frames at the
device), variable frame rates never gap or overlap, and an underrun plays silence until the next block arrives.

Fields read inside OnAudio ramp across the block from the previous block's values (a GPU copy taken after each block)
to the current ones. Position does the same, and so does the listener (the game camera). A state that changes every
tick therefore glides instead of clicking. `sgOsc(k, hz)` keeps per-instance oscillator phases across blocks. It
integrates the frequency ramp, so pitch changes stay continuous too. Types without OnAudio cost nothing: no stream,
no device. Nothing plays in edit mode. On a network, every machine renders its own audio from its replicated state
and its own camera; no audio crosses the network. Details: `src/components/README.md` ("OnAudio"); test:
`node tests/onaudio/run.mjs`.

### Data and scene format

The compiler parses the declarations, lays fields out std430 in one `SgComp_<Type>` struct, and generates a wrapper:
a storage buffer of instances per type, the implicit members as macros bound to the current instance, and the
dispatch entry point. Scene files carry instances on their entities:

```json
{ "id": 42, "name": "Fan", "position": [0, 2, 0], "mesh": "fan",
  "components": [ { "type": "Rotator", "enabled": true, "Speed": 180, "Axis": [0, 1, 0] } ] }
```

The runtime module (`src/components`) owns the per-type instance buffers, (re)builds them from the scene, compiles one
pipeline per (type, event), dispatches them, and exposes the instance buffers for net replication (`"components"` in
`sgpu.net.replicate`) and hot reload (field layout unchanged → values kept).

### Editor side

> As above: this is how the s&box editor addon (not in this repository) hosted GPU components.

The s&box scene editor stays the authoring tool. One generic C# editor component, `GpuComponent` (editor/data only,
never shipped), stores the component type name plus a property bag; the Add Component menu lists every
component file as its own entry (title, category, icon from the metadata), and a custom inspector draws the
parsed `[Property]` fields with the right controls. Undo, prefabs, copy/paste and multi-select come from the scene
editor. The scene exporter writes these as `"components"`. Play runs the exported scene on sgpu.

## Skinned meshes, animation and ragdolls

Everything runs on the GPU; the CPU only uploads assets.

* **Skinned meshes (scene module).** A skinned mesh carries 4 joint indices + 4 weights per vertex and a skeleton
  (joint count, parent index per joint, inverse bind matrices, rest pose). Each skinned instance owns a range of the
  **bone palette** — one SSBO of joint matrices (model space, `mat3x4` or `mat4`) shared by all instances — and the
  vertex shader (and the shadow pass) skins with it. The instance → palette range mapping lives in a small per-instance
  side table (the 64-byte `SgInstance` stays as is). Culling uses a bound that covers the animated pose.
* **Who writes the palette.** Anything on the GPU: the animation module (sampled clips), the ragdoll path (physics
  bodies → joints), or gameplay (`sgSetJointLocal`, ...). A per-instance pose pass turns local joint transforms
  (translation, rotation, scale per joint) into palette matrices using the skeleton's parent indices, so writers can
  work in local or model space.
* **Animation.** Clips (per-joint translation/rotation/scale keyframes) are uploaded once; a compute pass samples them
  per instance (clip, time, speed, loop) with blending between two clips and a layer weight. glTF skins and animations
  are imported; s&box models come through the editor exporter.
* **Ragdolls (physics module).** A ragdoll description per skeleton: a body per mapped joint (capsule/box/hull, mass)
  and spherical joints with swing/twist limits between them. Spawned on the GPU from the instance's current pose
  (so a running animation can go limp mid-motion), and a physics export pass writes joint matrices back into the
  palette (joint = body transform × offset). Blending ragdoll ↔ animation is a per-instance weight.
* **Editor.** SkinnedModelRenderer and ModelPhysics are mirrored: skinned geometry with weights, the skeleton, clips,
  and the ragdoll description from the model's physics parts and joints. Source 2's CPU animation may drive the editor
  preview's palette until GPU animation covers it; shipped games animate on the GPU only.
