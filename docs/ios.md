# A&GPU on iOS and iPadOS

The same C runtime as macOS (`mac/README.md`: Vulkan on Metal through MoltenVK, the Win32 calls served by
`mac/compat`), built for iPhone / iPad and the iOS simulator, with a UIKit player (`ios/player/main.m`). Games ship
baked: a phone runs no compilers, so every shader, GPU# component and physics kernel is SPIR-V made on the Mac at
export.

```bash
node tools/fetch-toolchain.mjs --ios                       # once: MoltenVK's static xcframework → .toolchain/moltenvk
node tools/export.mjs examples/topdown --target ios --out out/ios               # → out/ios/Top-down.app (simulator)
node tools/ios/run.mjs out/ios/Top-down.app --screenshot shot.png --seconds 8   # headless simulator, install, launch
```

Xcode, once per machine: accept its license (`sudo xcodebuild -license accept`), `xcodebuild -runFirstLaunch`
(CoreSimulator) and `xcodebuild -downloadPlatform iOS` (the simulator runtime, 8 GB). `xcode-select` may stay on the
Command Line Tools: the iOS builds and tools use `/Applications/Xcode.app` by themselves when it is there.

Without Xcode (only the Command Line Tools) the iOS and simulator SDKs are missing; `--sdk catalyst` builds the same
UIKit player as a Mac Catalyst app, which runs on the Mac and checks everything above the SDK (UIKit, the lifecycle,
the baked load, the layer, touch through the trackpad):

```bash
node tools/export.mjs examples/pushover --target ios --sdk catalyst --out out/cat
node tools/ios/run.mjs out/cat/Pushover.app --seconds 30 --screenshot shot.png -- --quit-after 300
```

## Pieces

| | |
|---|---|
| `build.mjs --ios` / `--ios-sim` / `--ios-catalyst` | the runtime for `arm64-apple-ios16.0` (device), `…-simulator`, `…-macabi` with `xcrun --sdk <sdk> clang` → `build/<target>/libsgpu.a` + `sgpu-player` |
| `ios/player/main.m` | the player: UIApplication, a view whose layer is a `CAMetalLayer`, a `CADisplayLink` loop |
| `ios/player/pending.c` | weak stand-ins for mobile entry points not yet in the runtime (none missing today; the runtime's win the link) |
| `tools/ios/package.mjs` | the .app: bake (tools/package.mjs, macOS folder layout), bundle, Info.plist, icons, sign |
| `tools/ios/run.mjs` | the simulator (booted headless with `simctl`, no Simulator.app window) or the Catalyst app; logs and screenshots |
| `tools/fetch-toolchain.mjs --ios` | MoltenVK 1.4.2's release: the static `ios-arm64` and `ios-arm64_x86_64-simulator` slices and headers |

### MoltenVK, statically

iOS has no Vulkan loader and an app may not load dylibs from anywhere but its own bundle, so MoltenVK is linked in.
The runtime is built with `-DSGPU_STATIC_VULKAN`: `init_vulkan_loader` (`src/core/context.c`) hands MoltenVK's ICD
entry point `vk_icdGetInstanceProcAddr` to `volkInitializeCustom`. volk defines a global function pointer for every
Vulkan command (`vkCreateInstance`, ...), and MoltenVK defines the functions of those names: linked side by side they
would clash, or worse (volk's pointers as common symbols would silently be replaced by MoltenVK's code). So the runtime's
objects are compiled `-fvisibility=hidden -fno-common` and prelinked with `ld -r` into one object, which turns every
hidden symbol into a local one: `libsgpu.a` exports exactly the `sg_*` API (`nm -gU build/ios-sim/libsgpu.a`).
The app then links `libsgpu.a`, `libMoltenVK.a`, libc++ and the frameworks (UIKit, Metal, QuartzCore, IOSurface,
AVFoundation, AudioToolbox, CoreMotion, GameController, ...). Catalyst has no MoltenVK slice in the release, so the
Catalyst build loads Homebrew's `libMoltenVK.dylib` as macOS does (development only).

### Platform branches in the runtime

- `src/audio/audio.c`: miniaudio's iOS half includes AVFoundation, so `build.mjs` compiles audio.c as Objective-C for
  iOS targets; `MA_NO_AVFOUNDATION` (the audio session is set up by the audio module: ambient / playback category) and
  the macOS-only `AudioObject` overload listener is left out under `TARGET_OS_IPHONE`.
- Compilers: none run on iOS (`SG_CONTEXT_BAKED_ONLY`, docs/mobile.md). A missing baked module fails the load and
  `sg_game_diagnostics` names it.
- Files: `sg_set_file_system` with the bundle's `game/` as the read-only root, `Library/Caches/sgpu` as the cache and
  `Application Support/<bundle id>` as the data folder: the runtime never writes into the signed bundle.

## The player

- **Loading** runs on a background queue with a spinner: a cold start compiles every Metal pipeline (MoltenVK turns
  the SPIR-V into MSL, then Metal compiles it), which took 18 s for `pushover` on an M1 with a fresh Metal cache, longer
  than iOS lets `didFinishLaunching` take. Later launches find the pipelines in Metal's cache and `pipelines.bin`.
- **Frames**: a `CADisplayLink` at the screen's rate (ProMotion: up to 120 Hz); project.json `"sgpu.ios.fps": 60` or
  `--fps` caps it (and `sg_view_set_frame_rate`). The drawable is the view's size in points times the render scale:
  the screen's native scale, at most 2 (a 3x iPhone renders at 2x and is scaled up); `--render-scale S` overrides.
- **Fingers**: every `UITouch` goes to `sg_input_touch` (id = the touch, view pixels, bottom-left origin, force and
  radius); `sg_input_set_touch_screen(1)` makes the engine draw the on-screen controls of project.json `sgpu.touch` and
  turn the first free finger into the mouse (docs/touch.md).
- **Keyboard**: a hardware keyboard through `UIPress` (HID usage → JavaScript key code). When the game asks for text
  (`sg_input_text_requested`), a hidden `UIKeyInput` view becomes first responder, the soft keyboard shows, typing goes
  to `sg_input_text`, Backspace / Return as keys 8 / 13.
- **Motion**: project.json `"sgpu.motion": true` starts CoreMotion; gravity, user acceleration (m/s²) and rotation rate
  turned to the interface orientation go to `sg_input_motion`.
- **Screen**: on every layout (rotation, iPad split view, size change) `sg_view_set_display` gets the size, the scale,
  the safe area insets in view pixels and the orientation. Status bar hidden, home indicator auto-hidden, system edge
  gestures deferred to the game.
- **Lifecycle**: resign active (home, app switcher, a call, Control Center) stops the display link, cancels keys and
  fingers and suspends the game (`sg_game_set_suspended`: audio stops, the clock holds); active again resumes it. A
  memory warning calls `sg_context_trim_memory`.
- **Orientations**: project.json `"sgpu.orientation": "landscape" | "portrait"` (or `--orientation` at export) goes
  into Info.plist; default all four.
- Launch arguments for tests (`run.mjs ... -- ARGS`, `simctl launch`): `--scene NAME`, `--frames N --screenshot FILE`
  (the engine's own picture, relative to Documents), `--quit-after N` (prints `SGPU_RESULT` and exits), `--log-fps`
  (`SGPU_IOS {"fps",...}` once a second), `--orientation portrait|landscape`, `--rotate-at N` (turns the interface at
  frame N), `--render-scale S`, `--fps N`.

## Packaging

`tools/ios/package.mjs` (or `tools/export.mjs --target ios`):

1. runs `tools/package.mjs --platform macos --layout folder` into a scratch folder: the export set, the game's code
   compiled by the macOS player into `game/.sgpu/cache`, the physics kernels, and the check that it runs without
   compilers. The SPIR-V is the same on iOS: both run MoltenVK and the same runtime sources.
2. builds the iOS player when it is missing or older than the sources (`node build.mjs --ios-sim` ...);
3. assembles `<Name>.app`: the player as `<slug>`, `game/`, `sgpu-shaders/`, `CREDITS.txt`, MoltenVK's licence;
   drops the Mac's `pipelines.bin` and any CPU-component dylib (macOS code; see below);
4. icons: project.json `"sgpu.icon"` (a square PNG) or, when there is none, a picture of the game rendered headless
   at 1024x1024, scaled with `sips` to the iPhone / iPad sizes (`CFBundleIconFiles`, no asset catalog needed);
5. Info.plist: `UILaunchScreen` (no storyboard; black: a one-colour asset catalog compiled with `actool`), iPhone + iPad, iOS 16+, full screen, orientations, arm64 + metal;
6. signs: simulator and Catalyst ad hoc; a device build with `--identity` (or `--team TEAMID`: the first Apple
   Development identity of that team in the keychain) and `--profile <file.mobileprovision>`, whose entitlements are
   used (`security cms -D`). Environment: `SGPU_IOS_TEAM`, `SGPU_IOS_IDENTITY`, `SGPU_IOS_PROFILE`. No identity,
   team id or profile is ever written to the repository.

Bundle id: `--bundle-id`, project.json `"sgpu.ios.bundleId"`, else `game.agpu.<slug>`.

## CPU components

Yes, on iOS too. iOS runs no code it did not ship, so `CpuComponent` / `MixedComponent` C++ is compiled into the app at
export instead of into a dylib at run time:

1. the bake keeps each library's source (`tools/package.mjs --keep-cpu-source`: `cpu/<hash>/game.cpp` + `sgpu_cpu.hpp`);
2. `tools/ios/package.mjs` appends a registration to it (the `sgcpu_*` entry points by name, and a constructor calling
   `sg_cpu_register_static(0x<hash>, names, fns, n)`, sgpu.h), compiles it with the target's clang++ (`link.json`, which
   `build.mjs` writes next to the player, has the target's flags and the player's link line), `ld -r`s it into an object
   that exports nothing (two libraries' identical names never meet), and links the player again with it;
3. at run time `comp_cpu_load` computes the same hash as always and finds it registered: no compiler, no dlopen. A
   baked-only run (a phone) whose library is neither registered nor a dylib fails with "the CPU components (cpu/<hash>)
   are not in this app: export the game again".

The registry is checked on every platform, so any host can link CPU components in the same way. `examples/cpu-components`
on the Catalyst build: Spinner.Spun = Speed x ticks / 60 exactly (324 = 120 x 162 / 60), Follower.Seen = Spinner.Spun
(a GPU component reading the CPU one), Comet (mixed) started and moved; no dylib in the bundle. `tests/cpu/run.mjs` on macOS
still passes.

## The iOS simulator's GPU

The simulator (Xcode 27.2, iOS 27.2) gives Metal as **GPU family Apple 2**: at most 31 buffers per stage, no indirect
draws, no subgroup operations beyond elect. Every device that runs iOS 16 is Apple 4 or newer, so this is the
simulator's limit, not a phone's. In practice:

- Shadertoy-style games (passes only: `topdown`) run fully: 60 fps at 804x1748 on an iPhone 18 Pro simulator,
  rotation (1748x804, the controls inside the safe area clear of the Dynamic Island), background / foreground (the
  clock holds: suspended and resumed at the same frame).
- Scenes, GPU components and physics (`pushover`, `frontier`, `touch-lab`, `cpu-components`) do not get going: compute
  pipelines with more than 31 buffers are refused ("only 31 buffers are supported in the simulator"), the scene's
  indirect draws are refused, and physics kernels using subgroups fail to convert. The app installs and launches; the
  engine reports each refusal.

So: the UIKit player, packaging, lifecycle, rotation and touch are checked on the simulator; the full engine on iOS's
code path is checked as Mac Catalyst (the same UIKit player on the Mac's GPU: all five examples ran, values included),
and on a real iPhone / iPad (`--sdk device`).

## Devices

`--sdk device` builds an arm64 app signed for your devices; install it with Xcode (Window > Devices and Simulators,
drag the .app) or `xcrun devicectl device install app --device <id> <App.app>`. TestFlight / App Store need an .ipa
from an archive and a distribution profile: not wired yet.

## Not there yet

- Baked modules that depend on the GPU's features: the SPIR-V is made on the Mac's GPU; a variant chosen by a feature an
  iPhone lacks would be missing (BAKED_ONLY names it). To be checked on a real device.
- `run.mjs` on a physical device (`devicectl`), .ipa export.
- The networking flags and the recorder (P / O) of the desktop players.
