# Writing games for A&GPU

**Start here:** you write gameplay the same way as in s&box: a scene of GameObjects with components, made with
"New Component" and attached with "Add Component". The only difference is that a component is a GLSL file in `Code/`
instead of a C# file, and it runs on the GPU:

```glsl
// Code/Rotator.glsl
[Property, Range(0, 720)] float Speed = 90.0;
[Property] vec3 Axis = vec3(0.0, 0.0, 1.0);   // s&box axes: Z is up, units are inches

void OnFixedUpdate()
{
    Rotation = sgQuatMul(sgQuatAxisAngle(normalize(Axis), radians(Speed) * iTickDelta), Rotation);
}
```

`[Property]` fields show in the inspector, `OnStart`/`OnUpdate`/`OnFixedUpdate`/`OnDestroy` work as in s&box, and
`Position`, `Rotation`, `Scale`, `EntityId` and `Body` refer to the component's GameObject.

Or write the same component in C#: **GPU#** (`Code/*.gs`) is s&box-style C# that compiles to these GLSL components, with
`WorldPosition`, `Rotation.FromYaw`, `Time.Delta`, `[Property]`, inheritance, and `[Message]` methods for talking to
other components. New Component creates a `.gs` file; both kinds mix freely in one project. The language reference is
[`gsharp.md`](gsharp.md):

```csharp
// Code/Rotator.gs
public sealed class Rotator : GpuComponent
{
	[Property, Range( 0, 720 )] public float Speed { get; set; } = 90;

	protected override void OnFixedUpdate()
	{
		WorldRotation = Rotation.FromYaw( Speed * Time.Delta ) * WorldRotation;
	}
}
```

A component can also draw itself, ray traced per pixel, with textures and data files as properties. That's how things
that aren't meshes (a ring world, a black hole) live in an ordinary scene, show in the editor's Scene view while you
place them, depth-sort against meshes and are picked like any object:

```glsl
// Code/TracedSphere.glsl (examples/traced-sphere)
[Property] float Radius = 30.0;                                 // inches
[Property, Wrap("repeat")] Texture Pattern = "checker.png";     // texture(Pattern, uv) / textureLod / texelFetch
[Property] DataTexture Palette = "palette.bin";                 // RGBA32F data: texelFetch(Palette, ivec2(0, 0), 0)

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    vec3 oc = ro - Position;
    float b = dot(oc, rd), h = b * b - (dot(oc, oc) - Radius * Radius);
    if (h < 0.0) return false;
    float t = -b - sqrt(h);
    if (t <= 0.0 || t >= hitT) return false;           // behind what is already drawn
    vec3 n = normalize(oc + rd * t);
    color = texelFetch(Palette, ivec2(0, 0), 0).rgb * max(dot(n, sgSunDirSbox()), 0.0) * sgSunColor();
    hitT = t;                                          // this surface: depth and the pick id follow
    return true;
}
```

Lenses and portals send rays on with `sgContinueRay(ro2, rd2, throughput)`. A component can also tell the editor's Scene
camera which way is up near it (`vec3 OnUpAt(vec3 pos, out float weight)`), so flying around a ring world or a planet
keeps the horizon level to its land (the "Surface Up" toggle). The rules (call order, depth, sky,
continuations, what's in scope) are in [`ARCHITECTURE.md`](../ARCHITECTURE.md#components-that-draw-themselves-onrenderpixel). The full rules are in
[`ARCHITECTURE.md`](../ARCHITECTURE.md#gpu-components-the-gameplay-programming-model).

The rest of this page covers what components and hand-written passes can use underneath: under the hood an A&GPU
game is a Shadertoy project with a few extensions. If you know Shadertoy you already know most of it:
`mainImage`, Buffers A–D, `iChannel0..3`, `iTime`, `iMouse`, the keyboard texture. The extensions add what a
game needs and Shadertoy lacks: state that survives window resizes, a fixed simulation clock, compute passes,
a 3D scene renderer, GPU physics, per-player input, sounds and multiplayer.

The rule of thumb: **the GPU owns the game.** Your shaders hold the state and make every decision. The CPU only
samples input, moves bytes over the network, plays the sounds your shaders ask for and presents frames. There is no
script language and no .NET in a shipped game: it is `sgpu-player.exe`, `sgpu.dll`, SPIR-V and your assets.

- Spec: [`ARCHITECTURE.md`](../ARCHITECTURE.md). Runtime build and CLI: [`README.md`](../README.md).
- A complete game to read: [`examples/pushover`](../examples/pushover). A third-person player with animations and
  ragdolls: [`examples/citizen`](../examples/citizen).

## 1. A project

```
my-game/
  project.json       the Shadertoy export format + an "sgpu" block
  common.glsl        optional: prepended to every pass
  state.glsl         passes, one file each (or inline "code" as Shadertoy exports it)
  image.glsl
  scene.json         optional 3D scene
  sounds/            optional
```

Any shadertoy.com export (`renderpass[]` with inline `code`) runs unmodified. For editing, prefer `"file"`:

```json
{
  "info": { "name": "My Game" },
  "renderpass": [
    { "type": "common", "file": "common.glsl" },
    { "type": "buffer", "name": "Buffer A", "file": "state.glsl",
      "inputs":  [ { "channel": 0, "type": "buffer", "id": "A" }, { "channel": 1, "type": "keyboard" } ],
      "outputs": [ { "id": "A", "channel": 0 } ],
      "sgpu": { "size": [16, 4], "rate": "tick" } },
    { "type": "image", "file": "image.glsl",
      "inputs": [ { "channel": 0, "type": "buffer", "id": "A" } ] }
  ],
  "sgpu": { "tickRate": 60 }
}
```

## 2. Passes and the clock

| Pass | Entry point | Runs |
|---|---|---|
| `common` | none (code only) | prepended to every pass |
| `buffer` (A–D) | `void mainImage(out vec4 c, in vec2 fragCoord)` | every frame, or every tick with `"rate": "tick"` |
| `compute` (extension) | `void mainCompute(uvec3 id)` | every frame or tick; `"dispatch"` groups of `"local"` threads |
| `image` | `mainImage` | every frame, presented |

`"rate": "tick"` runs the pass on a fixed clock (`sgpu.tickRate`, default 60), as many times per frame as needed to
catch up, so the simulation behaves the same at 30 or 240 fps. Use ticks for game logic and frames for visuals.

`"size": [w, h]` fixes a buffer's resolution. Shadertoy buffers are screen sized, so resizing the window wipes any
state stored in them; a fixed-size buffer keeps it.

## 3. Uniforms

All Shadertoy uniforms exist (`iResolution`, `iTime`, `iTimeDelta`, `iFrameRate`, `iFrame`, `iChannelTime`,
`iChannelResolution`, `iMouse`, `iDate`, `iSampleRate`), plus:

| Uniform | Meaning |
|---|---|
| `int iTick`, `float iTickDelta` | fixed simulation tick and its length |
| `vec2 iMouseDelta` | raw mouse motion (works while the pointer is captured) |
| `int iPlayer`, `int iPlayerCount` | this machine's player slot (0 = host or single player), players connected |
| `int iNetRole` | 0 offline, 1 host, 2 client |
| `int iEditor` | 1 in the editor viewport while not playing |

## 4. State

Besides Shadertoy-style texel state in buffers, every pass can read and write `sg_state`, a persistent storage
buffer of 32-bit words sized by `"sgpu": { "state": { "bytes": 65536 } }`:

```glsl
#define S_SCORE 0
#define S_POS   1   // 3 floats
sgSetU(S_SCORE, sgStateU(S_SCORE) + 1u);
vec3 p = sgStateV3(S_POS);
sgSetV3(S_POS, p + vec3(0.0, 1.0, 0.0) * iTickDelta);
```

Helpers: `sgStateU/I/F/V2/V3/V4(i)` and `sgSetU/I/F/V2/V3/V4(i, v)`. It survives resizes and hot reloads with an
unchanged layout. Many threads may run a pass at once: give every word one writer, or use atomics on `sg_state[i]`.

## 5. Input

The Shadertoy keyboard channel works as usual (`"type": "keyboard"`: 256×3, row 0 held, 1 pressed, 2 toggled, JS key
codes). Without binding a channel, any pass can use:

```glsl
if (sgKeyDown(87)) ...            // W held
if (sgKeyPressed(32) > 0.5) ...   // Space pressed since the last frame (or tick, in tick passes)
```

Mouse buttons are keys 1 (left), 2 (right) and 4 (middle). For multiplayer, read input per player:

```glsl
SG_Input in_ = sgInput(p);              // mouse, mouseDelta, buttons, connected
float w = sgPlayerKey(p, 87);           // player p's W key
float jump = sgPlayerKeyPressed(p, 32);
```

## 6. Sounds and other events

Shaders emit events into a ring the host reads back a frame or two later:

```glsl
sgSound2D(SND_CLICK, 1.0, 1.0);                 // flat (UI) sound
sgListener(cameraPos, cameraForward);           // once per tick/frame
sgSoundAt(SND_BOOM, worldPos, 0.8, 1.0);        // positional, relative to the listener
sgEmit(SG_EVENT_USER + 1u, a, b, vec4(...));    // your own events (sg_game_poll_events on the host)
```

Sound ids index `"sgpu": { "events": { "sounds": ["sounds/click.wav", ...] } }`. Files can be `.wav`, `.mp3`,
`.flac`, or s&box `.sound` definitions (volume, pitch, falloff curve). Ringgate-style sound rows from `../shaders`
(`"events": { "buffer", "row", "slots", "sounds" }`) are also supported.

## 7. Text

```glsl
#include "sgpu_text.glsl"
float t = sgPrintInt(fragCoord, vec2(20.0), 3.0, score, 3);         // zero padded integer
const int title[] = int[](72, 73);                                  // "HI"
float h = 0.0; SG_PRINT(h, fragCoord, vec2(20.0, 60.0), 4.0, title);
col = mix(col, vec3(1.0), max(t, h));
```

## 8. 3D scene

`"sgpu": { "scene": "scene.json" }` adds the GPU scene renderer: meshes (primitives, glTF/GLB, OBJ), PBR-lite
materials, lights, a shadowed sun, sky and fog. The rendered image is the `"type": "scene"` channel (and
`"scene_depth"` for linear depth); with no Image pass it is presented directly.
Skinned meshes animate on the GPU, and gameplay can take a skeleton over joint by joint: `SkinnedModelRenderer.SetJoint( joint,
worldPosition, worldRotation )` writes a joint's transform for the frame (the skinning stage reads driven joints as written
after the kernels, until `ReleaseJoints()`), and `Anim.Sample( clip, joint, time )` returns a clip's parent-relative pose for
any joint at any time, so a ragdoll's skin (`examples/island-gs` RagdollSkin.gs) or a procedural rig blends poses itself. The format is in
[`src/scene/README.md`](../src/scene/README.md). The **Export Scene to GPU Project** of the s&box editor addon (not in this repository) converts an open
s&box scene into one.

Gameplay passes see the scene through `sgpu_scene.glsl` (bindings 16–21):

```glsl
uint slot = sgSceneFindEntity(42u);                       // entity id → instance slot
sg_instances[slot].position.xyz += vec3(0.0, iTickDelta, 0.0);
sgSetCamera(eye, sgQuatLookAt(eye, target), 70.0, 0.05, 500.0);   // the game camera, from the GPU
```

## 9. Physics

`"sgpu": { "physics": { "maxBodies": 4096, "gravity": [0, -9.81, 0] } }` runs GPU Box3D every tick: spheres,
capsules, boxes and static triangle meshes, contacts with friction and restitution, joints and sleeping. Scene
entities with a `"body"` become physics bodies and their instances follow them.

Gameplay drives it through a command queue and queries, never from the CPU: spawn, destroy, set transform or
velocity, kinematic targets, impulses and forces, joints; raycasts, sphere casts and overlaps answered before the
next tick. The GLSL API and buffer layouts are documented in [`src/physics/README.md`](../src/physics/README.md).

## 10. Multiplayer

Declare what to replicate:

```json
"sgpu": { "players": 8, "net": { "replicate": ["state", "Buffer A", "physics"], "rate": 20, "port": 27015 } }
```

The model is host authoritative. Every machine runs the same shaders. Clients send their input each tick; the host
feeds all players' input to `sgInput(p)` / `sgPlayerKey(p, ...)`, and 20 times a second sends the replicated
resources to the clients (delta compressed). Between snapshots clients keep simulating with what they know, which
hides latency for the local player. Write gameplay so it depends only on replicated state and `sgInput`, and give
each player's logic its own thread or texel. The transport is described in [`src/net/README.md`](../src/net/README.md).

Snapshots overwrite what a client predicted, so a client's own player would jump back a little whenever one arrives
(its input reaches the host a moment later). With GPU components (`"replicate": ["components", ...]`), mark the
player component's owner and the fields its owner simulates:

```glsl
[Property, Owner] int Slot = 0;                    // which player slot owns this instance
[State, Predicted] float Yaw;                      // the owner's client keeps its own value over snapshots
[State, Predicted(Tolerance = 96)] vec3 Feet;      // ...unless it is more than 96 units off the host's
[State] int Score;                                 // not predicted: always the host's
```

On the owner's client, `[Predicted]` fields of the instances it owns are never overwritten by snapshots; everything
else still is. Predict what the player's own input drives (view, movement, its own cooldowns), not what other players
or the host decide (score, hits it takes): read those as host-authoritative fields. `Tolerance` lets the host correct
a field that drifted too far (a knockback the client didn't see coming). Pushover's `PushoverPlayer` is the example.

Some effects belong to one machine only (the flash on the screen of the player who was hit). Keep them in `[Local]`
fields (never replicated, never overwritten) and deliver them with an RPC:

```glsl
[Local] float FlashTime = -100.0;
[Rpc(Owner)] void Flashbang(vec3 at, float strength) { FlashTime = iTime; }   // runs on the target's owner's machine
...
Player_Send_Flashbang(otherPlayerEntity, at, 1.0);   // in OnFixedUpdate: sent by the machine controlling this instance
```

Every machine runs the same gameplay, so an RPC call is emitted only by the machine that controls the sending
instance (its `[Owner]` slot's client, otherwise the host); the others skip it. `To` is `Owner` (the target's owner),
`Host`, `All` or `Others`. Calls arrive before the receiver's next tick. Same-machine calls between instances are
`[Message]` functions (`Player_Send_Damage(e, 10.0, Position)`), applied before the next tick in a fixed order;
their effects reach other machines through replicated `[State]` as usual.

## 11. Editor and publishing

In the A&GPU editor an A&GPU project is an `.sbproj` with `"Runtime": "sgpu"` and its GPU project in `gpu/`. The
GPU Viewport shows the game live; saving a pass hot-reloads it, keeping state when the layout didn't change.
Play/Pause/Step drive the GPU simulation. **A&GPU → Publish Game** compiles every pass to SPIR-V and writes a folder
with `sgpu-player.exe`, `sgpu.dll` and your assets: no shader compiler, .NET or Source 2 inside.

Players can press **P** to record the game with its sound into an `.mp4` on their Desktop, **P** again to pause /
resume (the pause is cut out of the file) and **O** to save it (H.264 + AAC; see [README.md](../README.md#video-recorder)).
The keys are the player's, not the game's: a game that needs P or O moves them with
`"sgpu": { "recorder": { "key": "F9", "saveKey": "F10" } }` (or turns the recorder off with `"enabled": false`); `"dir"`
picks another folder.

**Shader autotune and reproducible output.** Every optimised (`-O`) shader exists in two versions, plain and
spirv-opt optimised; the player keeps whichever the GPU driver's statistics say is faster (register count, spills,
instruction count) and remembers that decision in `.sgpu/cache/autotune`. A published game ships those decisions, so
players never compile both. While you develop, a program without a decision first runs the old choice and the other
version is tried in the background; from the next launch the winner is used. The two versions compute the same thing
but not always to the last bit, so **output can differ by one LSB in a few pixels between your first launches after a
shader change, until the decisions settle**; two runs after that are byte-identical. For image comparisons and golden
tests either let the decisions settle (one run), run with `SGPU_AUTOTUNE_MODE=race` (decide within the run), or
switch the autotune off with `SGPU_O_AUTOTUNE=0`. Details: tests/shaderstats/README.md.

**Compile times.** Programs compile as one overlapped stream: glslang runs on a pool of workers while the components
are still being generated, and the driver starts on each pipeline as soon as its SPIR-V exists (the largest first), so
a cold start costs about the slowest single driver compile plus the rest spread over every core. Compiled SPIR-V is
also kept machine-wide in `%LOCALAPPDATA%\sgpu\spirv` (by the hash of the generated source, so the module is
byte-identical): a new worktree, a fresh `.sgpu/cache` or a teammate's checkout at the same code skips glslang for
everything any run on the machine compiled before. To measure a truly cold start, run with `SGPU_SHARED_CACHE=0` and a
fresh `--cache` (and `__GL_SHADER_DISK_CACHE_PATH` pointing at an empty folder, so the NVIDIA driver's own cache is cold
too). `SGPU_COMPILE_TRACE=1` prints the whole timeline; src/components/README.md lists the switches.
