# basedefense-responsive (mobile team)

Task: make ~/workspace/basedefense fully responsive across desktop, tablet and phone, with touch play, working in the
web build's device mode too. All the work is committed in that repo's own local git (878f4d7, 9b146e5, c775e17).
The only file in agpu is this note.

## Done
- **`Code/Fit.gs`:**
  - Measures the screen in points: 1080 units tall on a desktop, at most 1.6 units a point, at least 1560 units wide.
  - Mounts every screen in the safe area: `Gsx.Mount( root, Fit.Rect() )`.
  - Three layouts: Regular, Short (phone sideways) and Narrow (phone upright).
  - 44 pt hit targets, the HUD places (`Plate`, `Dock`, `Sheet`) and the world projection.
  - Every screen uses it.
- **Layouts:**
  - cover and pause;
  - settings, medals and ledger, as pages that scroll;
  - the HUD;
  - the phone sheet, with tabs for the cell card, squad and orders;
  - the research and prestige trees, one layout for all modes;
  - cards, banners, the lost screen and the effects panel.
- **Touch:**
  - pinch zoom;
  - two-finger pan, and one-finger pan in build mode;
  - long press opens a cell's card;
  - SWAP and pause buttons;
  - drag along a volume belt to set it, and drag a page to scroll it;
  - project.json `sgpu.touch` is `{ "mouse": true }`.
- **Camera:** the lens widens on narrow screens.
- **Tools in the project:** `tools/mac-shot.mjs`, `tools/web-shot.mjs`, `tools/contact-sheet.py`, plus `RESPONSIVE.md`.

## Checked
- **macOS player:** shots at desktop, ultrawide, tablet both ways, phone both ways and small phone. 76 of the 84 screen
  x size combinations are in scratchpad/bdr/mac-contact-sheet.png. The lost screen was checked earlier on both phone
  orientations.
- **Web export in headless Chrome device mode:** devices switched live, with taps on the menu, BACK and pause, and a
  pinch. It works on phones, tablets and desktop.
- **Research tree on the web:** input's spvweb fix (hoistConstInits) makes it open. It didn't open on the web before
  my changes either.

## Finished after the developer's go (29 Nov evening)
- All 84 macOS shots: scratchpad/bdr/mac-contact-sheet.png (12 screens x 7 sizes).
- Tablet held upright: the trees show the phone-upright layout zoomed to the width (bigger text, no empty page).
- Web, current export (0 shader failures, trees open): scratchpad/bdr/web-contact-sheet.png. Navigation in the
  sheet is by keys plus taps, so some cells show the state the previous step left behind. A finger tap on RESEARCH
  opening the tree was confirmed on the macOS player.
- Android emulator (emulator-5570, my own, -no-window -read-only -gpu host -no-audio, stopped afterwards):
  scratchpad/bdr/android-shots/ shows the cover, a finger tap on MAN THE GUN, the pause button, a rotation to
  landscape (it reflows) and the research tree. It also showed the gun plate drawing over the cover (mount order);
  fixed with Menu.Showing.
- Editor device preview: scratchpad/bdr/editor/pictures/sheet.png (iPhone SE, 16 Pro, Pixel 8, iPad mini,
  iPad Pro 13, both ways round). It ran with SGPU_AUDIO_BACKEND=null SGPU_AUDIO_SILENT=1 after the first run played
  music out loud. The lead stopped that run. Chrome runs now pass --mute-audio.
- Commits in ~/workspace/basedefense: 878f4d7, 9b146e5, c775e17, 4616581, c68876b.
