# A game's own mouse pointers

They are true system cursors: Windows draws them where the mouse is, so they are never a frame behind, however slow the picture is. Only *which* one is on
comes from the game, and may be a frame or two late.

```json
"sgpu": { "cursors": [
    { "file": "art/cursors/aim.png", "x": 64, "y": 64, "size": 32 },
    { "file": "art/cursors/hand.png", "x": 20, "y": 8, "size": 36 } ] }
```

* `file`: a PNG with transparency, beside the project. Paint it larger than it is shown (128 pixels do for every screen).
* `x`, `y`: the point that counts, in the picture's own pixels.
* `size`: how wide it is on a view of 1080 rows, 8 to 128. On a higher one it is made larger from the same picture, on a lower one smaller, but never less than
  0.6 of it.

In GPU#: `Ui.Cursor( n )`, n its place in the list, -1 the arrow. The last call of a frame counts; without a call for 0.15 seconds it is the arrow. At most 32.

A file that is missing or can't be read: the arrow, and one line in the log. While the mouse is captured there is no pointer, as before; over the title bar, and over
the windows of F6 and F7, it is the arrow. A program that doesn't know `cursors` goes on with the arrow. Headless, `SGPU_RESULT` says in `"cursor"` which one is on.

`src/player/cursors.c`; the test is `node tests/player/run.mjs`.
