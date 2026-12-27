# A game writes down numbers of its own

For statistics, tests, or whoever wants to know afterwards how a game went. `src/player/diary.c`.

    "sgpu": { "diary": { "folder": "runs", "first": 1960, "last": 1979 } }

What the game emits with these event types (`sgEmit( type, a, b, c, data )`) goes into a file beside the player's saves, one line an event, in the order in which it comes:

    type a b c x y z w

The first of the types begins a new file, named by this PC's clock (`runs\2026-12-27_09-13-51.log`); before it nothing is written. A float holds whole numbers up to 16,777,215 exactly, the three `uint` all 32 bits. What was written is in the file after at most two seconds. A file ends at 32 MB, a folder at 400 files: the oldest go.

Without a window it is written only with `--save-dir`, into that folder. Without the entry in `project.json` nothing is. The files stay on the PC: the program sends them nowhere and reads none of them.
