# ai/

What AI agents working in this repository use. `AGENTS.md` at the root is read first, by every agent; this folder holds
what is only needed for some tasks.

| Folder | What | Who reads it |
|---|---|---|
| `skills/<name>/SKILL.md` | How to do one kind of task here, with what we learned doing it | Claude Code (through `.claude/skills`, a link to this folder), and any agent told to read it |
| `hooks/` | Scripts an agent's harness runs on events (before a command, after an edit). None yet | `.claude/settings.json` would name them |

## Skills

| Skill | Use it for |
|---|---|
| [make-game](skills/make-game/SKILL.md) | Making a whole new game: design, assets, level tool, gameplay, animation, UI, sound, and proving that it plays. Comes with `play.py`, which plays a project without a window |
| [editor-tool](skills/editor-tool/SKILL.md) | Making or changing a tool for the A&GPU editor: a panel, an importer, a generator, in any of the seven languages |

## Adding one

- **A skill**: `skills/<name>/SKILL.md`, starting with `---`, `name:`, `description:` (what it does and when to use it:
  that line is all an agent sees before deciding to read the rest), `---`. Keep it to what can't be read from the code,
  point at files instead of copying them, and add it to the table above. Scripts and templates it needs go beside it.
- **A hook**: a script in `hooks/`, named in `.claude/settings.json` under `hooks`, with a line in this file on what it
  stops or does. A hook runs on everybody's machine: keep it fast, and don't let it change files on its own.
- Change a skill when it turns out wrong. What was learned the hard way belongs in it, with the reason.

Nothing personal goes in here: no names, paths of one machine, keys or tokens. The repository is public.

On Windows, git needs `core.symlinks=true` (and Developer Mode) for the `.claude/skills` link; without it, read the
skills from here.
