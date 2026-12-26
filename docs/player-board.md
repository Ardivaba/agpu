# The board of tasks

`sgpu-player` (Windows) can show everybody in a game the same board: what is in progress, what waits for the players' word, what is done. A task
in review is answered with "Good" or "Needs changes", a text and a picture of that moment. `src/player/board.c` draws it over the game's window: a
game's texts are fixed when it is compiled, a board's aren't.

## The files

They lie in the feedback folder of the host's PC (`docs/player-feedback.md`; `SGPU_FEEDBACK_DIR` for tests). Each has one writer only.

`board.json`, by whoever keeps the tasks. It is read when the board opens and again whenever it changes while it is open:

    { "tasks": [ { "id": "t1", "title": "...", "text": "...", "who": "who asked", "chat": "who makes it",
                   "priority": "low|normal|high", "state": "progress|review|done", "round": 1, "note": "id in feedback.json, or null" } ] }

`note` brings the picture of that entry into the task ("Before"); `after`, the name of a picture in the same folder, shows how it looks now beside it ("Now"). A click makes either large, and there one changes places with the other. Unknown fields are ignored; a task without `id` or `title` is left out; at most 400.

**All look at one page.** Whoever opens a task, a question or a picture, goes back, scrolls or picks whose tasks are shown does it for everybody; the host puts the clicks in order, the last one counts, and
who comes later lands on the page the others are on. The others' pointers are over it with their names. One's own is only what one answers and writes; it can be read live by the others while it is written, and it is
still there when somebody else has turned the page in the meantime. In review, what nobody has answered in this round stands first, the rest paler below.

`"people"` in `board.json`, beside `"tasks"`, says who a `who` is: `{ "ada": { "name": "Ada", "players": ["Ada92"] } }`. Their tasks get their colour in the game, and a row over the columns shows only theirs. Without it
the names stand there as they are in `who`.

The talk with whoever keeps the tasks is a page of its own (the button "Taskmaster", with how many nobody has seen yet):

    chat.json, by them:      { "messages": [ { "id": "m1", "from": "taskmaster", "text": "...", "time": "2026-12-26 15:20:11" } ] }
    said.json, by the game:  { "said": [ { "id", "player", "text", "time" } ], "seen": "id of their last message that was on a screen" }

Both go by `time` into one list, the newest at the bottom, at most 200 of each. The host looks for new ones once a second, also in the middle of the game: then their first sentence stands at the left edge for nine seconds.

`answers.json`, by the game:

    { "answers": [ { "task": "t1", "round": 1, "player": "...", "verdict": "good|change", "text": "...", "picture": "file or null", "time": "..." } ] }

One answer for each player and round: whoever thinks again replaces their own. **When a task goes back into review after changes, raise `round`**: the
old answers stay and are shown as such, and everybody can answer anew. A file that can't be read is kept as `answers unreadable <time>.json`.

A task in review that somebody found good in this round, and nobody wants changed, stands under "Finished" at once, without waiting for `board.json`.

`questions.json`, by whoever keeps the tasks: what the players shall decide. While any is open, a row over the columns shows the first three (those one hasn't answered first) and a way to all of them:

    { "questions": [ { "id": "q1", "title": "...", "text": "...", "options": [ { "id": "a", "text": "...", "more": "a line about it" } ], "best": "a or null",
                       "picture": "file or null", "state": "open|closed", "decided": "what came of it, or null" } ] }

At most 60 questions of up to 6 options. `best` is marked "suggested". A closed one goes under "Decided" on the page with all of them.

`replies.json`, by the game:

    { "replies": [ { "question": "q1", "player": "...", "option": "a or null", "text": "...", "time": "..." } ] }

One reply a player and question, an option, words, or both; a later one takes its place, and picking the same option once more takes it back. Everybody sees everybody's. A file that can't be read is kept as
`replies unreadable <time>.json`.

`removed.json`, by the game too:

    { "removed": [ "t1", "t7" ] }

Finished tasks somebody took off the board ("Remove" on the task, "Remove all" at the head of the column, with a second click): gone for everybody, at
once and for good, whatever `board.json` says. Whoever keeps the tasks may leave them out; nothing else is deleted anywhere. It is a file of its own, for
an older program writes `answers.json` anew and would lose a list in there. What else stands in `answers.json` beside `answers` stays there.

## What the game does

1. Hold still on every machine, as for the feedback window.
2. `sgEmit( 1117, number, closed, open )` at least once a second (six times is good): the number of the pause (another number: opened anew, and a
   picture of the view is taken), 1 when this player has closed it, a bit for every seat that still has it open. 0 closes it for good, 8 s of silence too.
3. **Key 241**: this player closes it, or looks again. When everybody has closed it, go on.

Guests need no files: the host sends the tasks, the answers and the pictures asked for (`sg_net_app_send`, first byte 0xD0).
The player's picture rate moved from F7 to F9.
