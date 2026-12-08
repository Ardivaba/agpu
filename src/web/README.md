# src/web — web pages in textures

A `Texture` property whose value is `"web:<width>x<height>:<url>"` is a live web page. Chromium renders it, and every
component program samples it like any other texture: a world panel's `Ui.Image`, a mesh pixel draw, a traced draw.

```csharp
[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Page { get; set; } = "web:1280x800:https://duckduckgo.com";
Web.Show( Page );                       // every frame it is drawn
Web.Pointer( Page, uv, buttons );       // uv (0, 0) top left; buttons 1 left, 2 right, 4 middle (held)
Web.Wheel( Page, uv, Ui.Wheel );
Web.Focus( Page, true );                // the host's keys go to the page, the game sees none
Web.Back / Forward / Reload / Home / Stop( Page );
```

| File | What |
|---|---|
| `web.h` | `sg_web_texture` (the components module's `"web:"` slots), `sg_web_key` and `sg_web_focus_lost` (host input) |
| `web_module.c` | The `web` module (order 22): CEF through its C API, pages, uploads, `SG_EVENT_WEB` |
| `helper/main.c` | `sgpu-web-helper.exe`: Chromium's other processes (not part of sgpu.dll) |

**How it runs.**
- **CEF startup.** The Chromium Embedded Framework runs windowless (`node tools/fetch-toolchain.mjs --cef` → `.toolchain/cef`; build.mjs copies its runtime to `build/cef/`). The runtime loads `libcef.dll` from `<sgpu.dll's folder>/cef` at run time (`SGPU_CEF_DIR` overrides). CEF starts once per process with its own UI thread (`multi_threaded_message_loop`), so a host's window loop is never re-entered.
- **Pixels.** Paints land in a locked BGRA copy per page. `begin_frame` copies what changed to a staging buffer and onto the page's `B8G8R8A8_UNORM` image, which stays in `SHADER_READ_ONLY_OPTIMAL`.
- **Page lifetime.** A page is made on its first event, so the editor's edit-mode game, which runs no gameplay, never starts Chromium. A page with no events for 3 s is hidden and stops painting. Links that would open a window open in the page.
- **Input.**
  - GPU code sends `SG_EVENT_WEB` (40): a = the texture slot, b = 0 show, 1 pointer, 2 wheel, 3 focus, 4 navigate. See `shaders/include/sgpu.glsl`.
  - Presses and releases are found from the change in the held buttons. Double and triple clicks are counted.
  - While a page has the keyboard, `sg_input_key` hands keys to it as `RAWKEYDOWN`/`KEYUP`. The characters come from `ToUnicode` with the player's keyboard layout. The game's held keys are released when the page takes the keyboard.
- **Software raster.** Chromium is started with `--disable-gpu`, so it never takes the GPU from the game.
- **Cache.** Cookies and logins persist per program in `%LOCALAPPDATA%\agpu\web\<exe name>`. The log is `cef.log` there.

**Sound.** A page's audio is handed over (CEF audio handler; Alloy-style browsers only) and pushed as the live sound
`"web"` (`src/audio` `sg_audio_live_push`): list `"live:web"` in `sgpu.events.sounds` and play it like any loop,
`Sound.Loop( slot, "live:web", position, volume, pitch, range )`. A typed address goes over as `Web.Char` events and
`Web.Go` (a bare name gets https://, words are searched for).

**Not yet.** IME composition, drag and drop, file dialogs. The export doesn't copy `cef/` yet. The headless player's
pages don't paint (their sound does). On macOS and the web it is the black stand-in, with a warning naming why.
