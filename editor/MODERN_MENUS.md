# Synty INTERFACE Modern Menus: editor skin source guide

Source inspected: `C:/Users/Shadow/Downloads/INTERFACE_Modern_Menus_SourceFiles_v1`.
Product: [INTERFACE Modern Menus](https://syntystore.com/products/interface-modern-menus).
The product describes modern simulation, heist, sports and management interfaces;
its faceted silver frames and restrained input controls suit this editor. The
source download contains PNG and FBX files, not the Unity package's animated
prefab behaviors. It contains no font file or nine-slice metadata.

The shared owned-asset scanner currently discovers `POLYGON_`, `SIDEKICK_`,
`SIMPLE_` and `Synty_` directories, so it does not index this `INTERFACE_` pack.
Use this guide to locate its UI sources. Paths below are relative to the source
root. Keep source artwork verbatim when copying a selected subset; do not copy
the entire pack or example screenshots into the editor.

## Inventory

Full inventory: 1,759 files, comprising 1,620 PNGs and 139 FBXs.

| Directory | PNG count | Purpose |
| --- | ---: | --- |
| `Sprites/ModernMenus` | 342 | Frames, buttons, sliders, selection states and other widgets |
| `Sprites/General` | 72 | General shapes and decorative layers |
| `Sprites/Cursors` | 10 | Pointers, brackets and crosshairs |
| `Sprites/Fonts` | 1 | Font gradient texture; not a font |
| `Sprites/FX` | 10 | Effects textures |
| `Sprites/Icons_ModernMenus` | 264 | Rendered three-dimensional icons |
| `Sprites/Icons_ModernMenus_Flat` | 351 | 117 shapes with Clean, Stroke and Underlay variants |
| `Core/Icons_Input/GamepadGeneric` | 50 | Generic gamepad prompts |
| `Core/Icons_Input/MouseKeyboard` | 38 | Mouse and keyboard prompts |
| `Core/Icons_Input/PlayStation` | 83 | Controller prompts |
| `Core/Icons_Input/SteamDeck` | 130 | Controller prompts |
| `Core/Icons_Input/Switch` | 136 | Controller prompts |
| `Core/Icons_Input/Xbox` | 90 | Controller prompts |
| `Core/Icons_Social` | 7 | Social icons |
| `Core/Branding` | 2 | Pack branding |
| `ModernMenus` | 33 | Example backgrounds, characters and screenshots |
| `Textures` | 1 | Model texture |

All main widget sprites, general sprites and cursors were visually inspected;
functional icon candidates were compared in both flat and rendered families.
Inspection-only contact sheets and the complete filename/dimension inventory are
under ignored `build/modern-menus-*`. They are not runtime dependencies.

## Coherent editor subset

The implemented subset is recorded in
[`assets/modern-menus/manifest.json`](assets/modern-menus/manifest.json).
After visual review, the active skin uses Small04 for restrained window/card
outlines, rectangular Button06 for compact toolbar controls, and Button08 for
primary text actions. Numeric fields and section headings remain plain. Medium02
and Slider04 below are inspected alternatives, not copied runtime dependencies.

Use the same silver bevel family throughout, with navy/charcoal body fills and
mint or gold selection accents. Dense editor controls should retain legible text
and compact spacing; decorative game-reward shields and example backgrounds are
not suitable for property rows. Keep the editor's own branding and title text.

All filenames in this table are inside `Sprites/ModernMenus/`.

| File stem, followed by `.png` | Pixels | Recommended role |
| --- | --- | --- |
| `SPR_ModernMenus_Frame_Box_Medium_02` | 512×512 | Optional ornate window alternative |
| `SPR_ModernMenus_Frame_Box_Medium_02_Background` | 512×512 | Optional matching body |
| `SPR_ModernMenus_Frame_Box_Medium_02_Selected` | 512×512 | Optional matching highlight |
| `SPR_ModernMenus_Frame_Box_Small_04_Front` | 256×256 | Active restrained panel/card frame |
| `SPR_ModernMenus_Frame_Box_Small_04_Background` | 256×256 | Matching card body |
| `SPR_ModernMenus_Button_06` | 512×128 | Active compact rectangular toolbar control |
| `SPR_ModernMenus_Button_08` | 512×128 | Buttons and tabs |
| `SPR_ModernMenus_Button_08_Selected` | 512×128 | Selected tab or active button |
| `SPR_ModernMenus_Button_08_Bar` | 512×128 | Optional rectangular strip |
| `SPR_ModernMenus_Slider_Horizontal_04` | 512×128 | Optional thin slider rim |
| `SPR_ModernMenus_Slider_Horizontal_04_Background` | 512×128 | Optional matching slider body |
| `SPR_ModernMenus_Slider_Horizontal_Handle_06` | 128×128 | Optional slider handle |
| `SPR_ModernMenus_Box_Selected_04_Front` | 512×512 | Optional asset selection corners |

Small04 has no corresponding named Selected sprite. Tint its existing frame or
add the optional selection corners. Hover and selected states must preserve the
control rectangle and text position. Use supplied Button08_Selected for active
states, a modest brightness change for hover, and readable muted text for disabled
states. Button sprites include their own fill; panel fronts have transparent
centers and require a background layer.

## Alpha bounds and nine-slicing

These bounds were measured from PNG alpha. Coordinates are
`[left, top, rightExclusive, bottomExclusive]` on the original source canvas.

| Sprite suffix | Alpha bounds |
| --- | --- |
| Frame_Box_Medium_02 | `[41,13,480,483]` |
| Frame_Box_Medium_02_Background | `[59,61,456,431]` |
| Frame_Box_Medium_02_Selected | `[24,13,488,503]` |
| Frame_Box_Small_04_Front | `[13,8,243,252]` |
| Frame_Box_Small_04_Background | `[34,27,223,224]` |
| Button_08 | `[11,7,497,128]` |
| Button_08_Selected | `[12,9,498,123]` |
| Button_08_Bar | `[10,9,497,125]` |
| Slider_Horizontal_04 | `[8,6,504,126]` |
| Slider_Horizontal_04_Background | `[29,29,484,93]` |

Suggested slice borders, in left/top/right/bottom order:

| Family | Source pixel borders | Destination logical-pixel borders |
| --- | --- | --- |
| Medium02 | `184 / 184 / 88 / 112` | `24 / 24 / 12 / 16` |
| Small04 | `56 / 56 / 56 / 56` | `10 / 10 / 10 / 10` |
| Button08 | `64 / 48 / 64 / 32` | `14 / 10 / 14 / 8` |
| Slider04 | `64 / 56 / 64 / 40` | `10 / 8 / 10 / 8` |

These cuts are recommendations inferred from the art, not publisher metadata.
Validate them at the actual compact and expanded widget sizes. Use identical
canvas UVs, cuts and destination rectangles for matching front/background/selected
layers: their different alpha bounds are intentional. Independently cropping
each layer to opaque pixels destroys their authored registration.

Honor source alpha. Some fully transparent pixels contain RGB triangles that
look like unwanted geometry when alpha is ignored. Main frame center alpha is
zero; matching background center alpha is opaque. Blend layers normally, tint
the grayscale backgrounds navy, and retain sufficient contrast on bevels.
Set text padding independently from source slice widths. Normal controls can be
30–34 logical pixels high without rendering source-sized ornaments.

## Icons, cursors and interaction prompts

Flat icons are 256×256:
`Sprites/Icons_ModernMenus_Flat/ICON_ModernMenus_{Name}_Stroke.png`.
Use Stroke variants for detailed toolbar pictograms. Clean is the filled
silhouette base and may be unreadable alone: Save01 Clean is effectively a solid
square. Underlay is an alternate backing layer. Do not assume these are three
interchangeable finished icons.

| Name | Meaning |
| --- | --- |
| `Play_01` | Play triangle |
| `Save_01` | Save, floppy disk |
| `Save_02` | Download/export arrow into tray; avoid as primary Save |
| `Arrow_Back_01` | Back/undo; optional horizontal flip for redo |
| `Cancel_02` | Close X; Cancel01 is a prohibition symbol |
| `Confirm_01` | Confirm checkmark |
| `Crate_01` | Asset library |
| `MainMenu_01` | Three-row list/hierarchy |
| `Settings_05` | Crossed tools/build mode |
| `Settings_02` | Wrench |
| `Settings_04` | Gears |
| `Info_01` | Information/help |
| `Star_01` | Favorite |
| `Controller_01` | Game controller |

Rendered icons also exist as
`Sprites/Icons_ModernMenus/SPR_ModernMenus_Icon_{Name}_Ortho.png`
and `_Persp.png`. Ortho variants can suit larger module controls; use one visual
family consistently in a toolbar. Flat detailed icons are clearer at 16–20
logical pixels. Transform-specific controls may retain existing purpose-built
icons when the source pack does not provide the required operation.

Cursors, all 64×64, live in `Sprites/Cursors/`:

- `SPR_ModernMenus_Cursor_Pointer_04.png`: conventional white arrow with dark
  shadow; appropriate for precise editor input at 24–32 logical pixels.
- `SPR_ModernMenus_Cursor_Crosshair_02.png`: segmented placement crosshair.
- `SPR_ModernMenus_Cursor_Bracket_02.png`: four placement/selection brackets.

Crosshair and bracket use a centered hotspot. Pointer hotspot metadata is not
supplied; align it with the arrow tip if implementing a custom pointer. Never
display the image pointer and the operating-system pointer simultaneously.

Input hints come from `Core/Icons_Input/MouseKeyboard/`:
`ICON_Input_PC_Mouse_Left_Clean.png`, `Mouse_Right_Clean.png` and
`Mouse_Middle_Clean.png` (each with the same `ICON_Input_PC_` prefix) are 256².
`ICON_Input_PC_Tab_Clean.png` and `ICON_Input_PC_Space_Clean.png` are 360×256.
The `Small` sprite is a keyboard pictogram, not an arbitrary letter keycap.
Use readable text for Q, Esc and other missing letter labels. Hints should match
the actual current editor/game controls, including the distinction between
captured gameplay input and overlay interaction.

Keep verbatim copied files and their source-relative paths in the skin's runtime
manifest. The implementation owns that manifest; this document is the inspected
source and rendering guide, not a second authoritative copy list.
