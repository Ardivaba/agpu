# Fonts

`Roboto-Regular.ttf` (Google, Apache License 2.0, https://github.com/googlefonts/roboto) - the same file as
`game/core/fonts/Roboto-Regular.ttf`, s&box's default gizmo font. Embedded into sgpu.dll by
`src/scene/gen_font.mjs` (`src/scene/scene_font.gen.h`); `src/scene/scene_text.c` turns it into an SDF atlas with
stb_truetype when the first text is drawn.
