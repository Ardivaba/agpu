# The player's feedback window

`sgpu-player` (Windows) can collect what people notice while they play: a text each, a picture of that moment, and how the game stood.
Everything ends in one folder on the host's Desktop, `<Game> feedback`, in `feedback.json` and pictures beside it. The game opens the window
itself and draws it; `src/player/feedback.c` has the text fields, the network and the file.

## What the game does

1. Hold still, on every machine (in rollback mode: a command in the input, a state field that stops the simulation).
2. `sgEmit( 1140, number, slot, picture )` in the first frame of the pause, without drawing a window yet. `number` has to be the same on every
   machine. The picture is taken from the view, then **key 240** is pressed: from then on the window may be drawn.
3. `sgEmit( 1141, line << 16 | offset, 4 letters, 4 letters, 3 letters in each float )`: a report, 20 letters an event, lines of up to 140
   letters, `"key: value"`. `"p2.key: value"` is about player 2 and goes into that player's entry only. Lines with one key are joined.
   `sgEmit( 1142, lines )` when it is complete. The host's counts.
4. While the window is up, for every player `sgEmit( 1143, slot, flags, 0, rectangle )`: where the text field goes, in parts of the view from the
   top left. Flags: 1 this player's own, 2 locked. An empty rectangle hides it. Once every few frames is enough.
5. `sgEmit( 1144, 1 or 0, others )` when the player wants a picture or not; others = 1: the other players' of the same moment go along too (`"others"` in the file).
6. **Key 241** is pressed when F6 or Escape is pressed in the text field.
7. `sgEmit( 1145 )` when the pause is over.
8. `sgEmit( 1146, 0 )` throws away what this player wrote in this pause and their picture (a Cancel button), `sgEmit( 1146, 1 )` what everybody did: on every machine, before the 1145.
9. `sgEmit( 1148, 0, 0, 0, rectangle )`: where the picture itself is shown, in parts of the view (its height is the view's shape): a small one beside the switch, a large one while
   the pointer is on it. It lies over the text fields, and the pointer goes through it to the game. An empty rectangle hides it.
    `sgEmit( 1149, slot, 0, 0, rectangle )`: the same for another player's picture of that moment. Every machine sends its own to all when the window opens, a small one first; until it is there
   the rectangle says so.
10. `sgEmit( 1147, player, priority )`: 0 low, 1 normal, 2 high; the host's game tells it for everybody. In the file `"priority"`: `"low"`, `"normal"` or `"high"`.

A player who writes the same words once more within a quarter of an hour (forty letters or more) means the same note: the file has it once, under the
first one's `id`, with the picture of the later one and `"again"`, the time of it.

Whoever wrote something reads for four seconds at the left edge of the game that it is in the file: "Saved: " and its first words. A guest is told by the
host, once the file is written.

**Key 242** is down while there is something in this player's own field: a game can tell who has begun to write.

`Cinderdeep/Code/Note.gs` is an example.

## The file

One entry a player and pause, written when the window closes (1145), not before: what nobody has finished never gets there. An empty text makes no entry. The
file is replaced as a whole (temporary file, flushed, renamed), so it is never half written; entries of earlier sessions, and what somebody changed
in them meanwhile, stay. A file that is no list of entries is put aside, not overwritten.

```json
[
  {
    "id": "20261225-234012-1a2c-1-1",
    "time": "2026-12-25 23:40:12",
    "player": "Ada",
    "feedback": "the wheel is too far away",
    "picture": "2026-12-25 23-40-12 1 Ada.jpg",
    "players": 2,
    "version": "Cinderdeep, its files of 2026-12-25 23:10",
    "game": { "room": "4 of 25, merchant" },
    "me": { "life": "74 of 74, shield 30, for this room 0" }
  }
]
```

project.json `sgpu.feedback`: `dir` (instead of the Desktop, `%VARIABLES%` allowed), `font` (a file of the project) and its `face`, `color`, `back`.
Tests: `SGPU_FEEDBACK_DIR` writes there, never to the Desktop, and turns it on for a headless player; `SGPU_FEEDBACK_SCRIPT` is what that player
types: `"40:first\nline|90:first\nline, more|200:DONE"`, counted in frames from the moment the window opened (`DONE` presses F6 in it).

Applications of their own can use the same way: `sg_net_app_send` / `sg_net_app_recv` (sgpu.h) carry up to 1 MB between the host and a client,
reliable and in order, beside the game's own messages.
