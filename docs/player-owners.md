# Who the game belongs to

`"sgpu": { "owners": ["7656119...", ...] }` in `project.json`: the Steam numbers, as strings, of the people who make the game. The pages for making it (the board, the feedback window, what was just heard with the sound room behind it) are for them alone. Without the list everybody is an owner, as before.

* Steam says who somebody is, never a name and never what a player's program says. The host decides it for every guest; a guest knows it only of itself and of the host.
* Nothing of those pages is sent to anybody else, and what comes from anybody else is thrown away.
* Without Steam: on one's own PC where the game's folder is git's, and in runs without a window. `SGPU_OWNER=1` or `0` says it outright, for one's own PC only (0: what everybody else sees). A guest without Steam is an owner only on the host's own PC.

The game hears it as keys: 251 is down while whoever plays here is an owner; 252 to 255, on the host's machine and alone, while whoever sits on seat 0 to 3 is. A game with rollback has its host tell the others by an input or a command, and lets its rules take an owner's command from nobody else: a locked key alone is no lock.

The rooms: `"sgpu": { "net": { "steamRooms": "friends" } }` makes a host's room on Steam one for friends and for who is invited. Its code works for friends; to anybody else it isn't there.
