# The board of tasks

`sgpu-player` (Windows) can show everybody in a game the same board: what is in progress, what waits for the players' word, what is done. A task
in review is answered with "Good" or "Needs changes", a text and a picture of that moment. `src/player/board.c` draws it over the game's window: a
game's texts are fixed when it is compiled, a board's aren't.

## The files

They lie in the feedback folder of the host's PC (`docs/player-feedback.md`; `SGPU_FEEDBACK_DIR` for tests). Each has one writer only.

`board.json`, by whoever keeps the tasks. It is read when the board opens and again whenever it changes while it is open:

    { "tasks": [ { "id": "t1", "title": "...", "text": "...", "who": "who asked", "chat": "who makes it",
                   "priority": "low|normal|high", "state": "progress|review|done", "round": 1, "note": "id in feedback.json, or null" } ] }

`time` ("2026-12-26 15:20:11") may say when it began. `note` brings the picture of that entry into the task ("Before"); `after`, the name of a picture in the same folder, shows how it looks now beside it ("Now"). A click makes either large, and there one changes places with the other. Unknown fields are ignored; a task without `id` or `title` is left out; at most 400.

**All look at one page.** Whoever opens a task, a question or a picture, goes back, scrolls or picks whose tasks are shown does it for everybody; the host puts the clicks in order, the last one counts, and
who comes later lands on the page the others are on. The others' pointers are over it with their names. One's own is only what one answers and writes; it can be read live by the others while it is written, and it is
still there when somebody else has turned the page in the meantime. In review, what nobody has answered in this round stands first, the rest paler below.

`"people"` in `board.json`, beside `"tasks"`, says who a `who` is: `{ "ada": { "name": "Ada", "players": ["Ada92"] } }`. Their tasks get their colour in the game, and a row over the columns shows only theirs. Without it
the names stand there as they are in `who`.

The talk with whoever keeps the tasks stands at the right of the columns, with how many nobody has seen yet:

    chat.json, by them:      { "messages": [ { "id": "m1", "from": "taskmaster", "text": "...", "time": "2026-12-26 15:20:11" } ] }
    said.json, by the game:  { "said": [ { "id", "player", "text", "time" } ], "seen": "id of their last message that was on a screen" }

Both go by `time` into one list, the newest at the bottom, at most 200 of each. The host looks for new ones once a second, also in the middle of the game: then their first sentence stands at the left edge for nine seconds.

**What's new**: whoever brings the updates writes them down, the newest first, at most 60:

    changelog.json:  { "changes": [ { "id": "r-16", "time": "2026-12-26 23:38:00", "version": "16", "how": "running|restart", "items": [ "...", "..." ] } ] }

A button over the columns opens the list for everybody, like any other page. Each player's own PC remembers the newest one they have seen
(`news.txt` beside the saves): what is newer has a mark, and the button a dot. When something comes in, or a player starts anew after it did, its first
line stands at the left edge of the game for nine seconds. A guest gets the list from the host when it joins. No file, or nothing in it: no button.

`answers.json`, by the game:

    { "answers": [ { "task": "t1", "round": 1, "player": "...", "verdict": "good|change", "text": "...", "picture": "file or null", "time": "..." } ] }

One answer for each player and round: whoever thinks again replaces their own. **When a task goes back into review after changes, raise `round`**: the
old answers stay and are shown as such, and everybody can answer anew. A file that can't be read is kept as `answers unreadable <time>.json`.

A task in review is finished when **everybody who is in the game** has found it good in this round and nobody wants it changed; alone one's own word is enough. Then it stands under "Finished" at once, without waiting for
`board.json`, and in `answers.json`: `"finished": [ { "task": "t1", "round": 1 } ]`. Who joins later turns nothing back, and until then everybody can change their word or take it back. (A file without that list is from the time when
one word was enough: what was finished then stays so.)

`questions.json`, by whoever keeps the tasks: what the players shall decide. They are the first column; a question is a task that waits for an answer, and its page is the same one:

    { "questions": [ { "id": "q1", "title": "...", "text": "...", "options": [ { "id": "a", "text": "...", "more": "a line about it" } ], "best": "a or null",
                       "picture": "file or null", "state": "open|closed", "decided": "what came of it, or null" } ] }

At most 60 questions of up to 6 options. `best` is marked "suggested". A closed one goes under "Decided" at the end of the column. `who` (as in a task) gives it its colour and puts it under that person's filter.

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
3. **Key 241**: this player closes it, or looks again. When everybody has closed it, go on. **Key 240**: the host closes it for all; go on at once. (Offered only to a host who has closed it and has waited for five seconds.)
   In 1117 `x` may hold a bit for every player who has closed it: then their names stand beside the button for everybody ("Ada wants to go on"), and it pulses for who hasn't pressed yet.

What lies under another player's pointer has an edge in that player's colour (1116), on everybody's board.

Guests need no files: the host sends the tasks, the answers and the pictures asked for (`sg_net_app_send`, first byte 0xD0).
The player's picture rate moved from F7 to F9.

## Who decides

`"review"` in a task (board.json) or a question (questions.json): a key of `people`, or `"both"` (also when it isn't there).

- One decides: their "good" alone finishes the task, their "needs changes" alone sends it back, whether the others agree or not, and it waits while they aren't in the game. What others say is shown.
- Both: everybody who is in the game has to say "good", as described above.
- The cards say "You decide", "Ada decides" or "Both decide"; "Waits for Ada 5" beside the names shows only what waits for that person's word. (It is part of the shared page, so it names them.)

## What each of them picks

It is seen by all at once, before it is sent: the name stands at the option in the player's colour, only its edge while it isn't sent, full when it is. Without pictures the right half shows everybody's word beside each
other, "You agree" or "You differ". (Message M_WRITES: slot, whether, where, the text, the option; again every two seconds while it isn't sent.)

## The feedback window over it

F6 on the board: the game opens the feedback window over it (`player-feedback.md`), whose picture shows the board as it stood, and the entry's `game.where` says what was open: "F7, question q2: ...". The game sends
1140 first and then 1117 with 0; afterwards 1117 comes with a new number and `y` = 1: the board goes on with the page it had.

## The search

One just types while no field is open: every column, and the talk, shows only what fits, for everybody (it is part of the page they share). Every word has to be found somewhere in a thing: in its title, its text, the
answers, the options, whose it is, who made it. Parts of words and typing errors are found too, the best first (`src/player/find.c`). Esc or the cross empties it. "Remove all" isn't there meanwhile.

## How it looks

Measured in 1/1080 of the view's height, the same on every screen (16 to 9, as large as fits). Fonts come from the project: `"sgpu": { "feedback": { "font", "face", "boldFont", "boldFace", "headFont", "headFace" } }`; without them everything
is in the system's font. A picture of it without a game: a small program that includes `board.c` and calls `paint()`.
