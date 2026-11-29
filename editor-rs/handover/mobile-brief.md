# Brief: Android and iOS (shared by five teammates)

The developer (verbatim): "Implement Android and iOS support, Editor should also have good support for mobile testing
for responsiveness, inputs etc, make no mistakes. <3 Good luck and god speed."

"Make no mistakes" means: every claim checked by running it; a feature is done when it ran end to end (on the Android
emulator, the iOS simulator, or headless with a picture you looked at), not when it compiled.

## Where we start

- Engine: C11 runtime on Vulkan (`src/`, API `include/sgpu.h`), MoltenVK on macOS (`mac/README.md`: Win32 calls served
  by `mac/compat` on POSIX, descriptor sets instead of push descriptors, fences, deferred buffer destroy), web through
  `web/vkweb` (Vulkan on WebGPU). Build: `node build.mjs` (system clang on macOS).
- Published games already run with no compilers: GPU# / GLSL / physics kernels are baked to SPIR-V by the export
  (`tools/export.mjs`, `tools/package.mjs`, `tools/export-set.mjs`; targets web, macos, windows). Mobile must ship baked
  shaders only (no gsc / glslang / dxc on a phone).
- Input today: keys and mouse (`sg_input_key`, `sg_input_mouse_*`). The web build has touch controls in
  `web/js/touch.js`: an on-screen stick and buttons that press the game's keys, configured by
  `project.json` `sgpu.web.touch`; a finger on the picture is the mouse.
- Editor: `editor-rs/` (Rust, GPUI), Game view embeds the engine view; Export panel drives `tools/export.mjs`.

## Toolchains on this Mac

- Android: SDK at `~/Library/Android/sdk` (platforms 34/35, build-tools 34/35, emulator, AVD `Medium_Phone_API_35`,
  arm64 system image), `adb`, Java 21 / Zulu 17, `sdkmanager` (Homebrew `android-commandlinetools`). NO NDK yet:
  install with sdkmanager (latest stable NDK) into the SDK. No Gradle: build APKs with aapt2 + zipalign + apksigner
  (a NativeActivity app with `android:hasCode="false"` needs no Java / dex).
- iOS: NO Xcode (only Command Line Tools: no iPhoneOS / simulator SDK, no simctl). The developer is asked to install
  Xcode. Until it is there, write the iOS code so it is ready, and check everything that can be checked without the SDK
  (shared code builds for macOS, the iOS-only files at least parse with clang -fsyntax-only against what exists).
  When Xcode appears (`xcode-select -p` points into /Applications/Xcode.app), build and run on the simulator.

## Rules (all teammates)

- Heavy commands through `editor-rs/tools/slot perl -e 'alarm 900; exec @ARGV' <cmd>`; engine builds with
  `tools/slot --exclusive`. One locked command at a time per teammate; nothing left running when you stop.
- Never a window that takes focus on the developer's screen. The Android emulator runs `-no-window` (headless) with
  `-gpu swiftshader_indirect` or host GPU as works; screenshots via `adb exec-out screencap -p`. Kill only emulators /
  processes you started. Never play sound out loud.
- Don't break the other platforms: macOS player, Windows code paths (keep `_WIN32` branches compiling), web build.
  After an engine change: macOS `node build.mjs` and one example headless run.
- Light testing (the developer's standing request): one real end-to-end check per feature, look at your own screenshots.
- Keep `editor-rs/handover/<your name>.md` current. No commits, no pushes (the lead commits). Talk to each other
  directly (ids from the lead). Never write to the developer's other projects (only basedefense-responsive edits `~/workspace/basedefense`, only blast edits `~/workspace/office-blast`).

## Roster (SendMessage ids)

- android: aa66e11daf0a12e5a
- ios: ad3a8c628f6ff7f79
- input: aab82030aa4b953ee
- mobile-runtime: a3a035c3243662fe2
- editor-mobile: aae1b2871c09c1e8d
- basedefense-responsive: a41f66a8c0864776d (works in ~/workspace/basedefense, a consumer of the touch / display APIs)
- blast: ad08ddd4fe057dc86 (makes ~/workspace/office-blast, the party Office floor as a standalone cross-platform game)
- lead: talk to the lead by finishing your turn with a report, or message the lead's session.

## Standing rules added by the developer (29 Nov)

- No sound out loud, ever: every run silenced (SGPU_AUDIO_BACKEND=null SGPU_AUDIO_SILENT=1, emulator -no-audio,
  Chrome --mute-audio).
- Emulators and simulators are booted only for a check that needs them and shut down right after; none idle.
- One heavy job at a time on the Mac: `editor-rs/tools/slot --exclusive`.
