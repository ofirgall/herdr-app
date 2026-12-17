# Shared state in labels

Herdr clients (the desktop app, the phone app, a terminal UI) share a few
things through herdr-core terminal labels: which agents a person has seen,
which are pinned, which terminals have web links or are watched, and which
spaces are new. Look at an agent on one client and it stops being "done" on
all of them; pin it on one and it's pinned everywhere. Shared documents are in
[documents.md](documents.md).

Labels live on the terminal, so this state ends with it. Every client
already gets them: `events.subscribe` snapshots carry `labels` and `turn`,
and each `labels` event carries the whole map. Remote terminals
(`mac/t7`) work the same way.

Clients that don't know these labels keep working: everything here is
optional, and a missing label falls back to what the client did before.

## `herdr.seen=<turn>`: the last turn a person looked at

`turn` is core's counter: it goes up each time the terminal stops working.

Showing an agent:

1. `blocked` or `error`: needs you.
2. `working`: working.
3. Otherwise (`idle`, `done`, ...): **done** when `turn > herdr.seen`,
   else **idle**.

With no `herdr.seen` label, use your own seen rules for that terminal.
A missing label is not `0`.

Writing it:

- When a person is looking at an agent, write `herdr.seen=<turn>`. Write
  only to raise it, and also when it's missing (so terminals started
  elsewhere join).
- "Looking" means really in front of someone: the window or app in the
  foreground and that agent drawn on screen (a peek or a floating view
  counts; a pane covered by another terminal doesn't). A screen left on in an empty room
  shouldn't clear everyone's "done".
- Write once per turn while it stays on screen, not on every update: then
  a "mark unread" from another client isn't overruled by a screen nobody
  watches. Looking again later raises it again.
- A turn ends with a `status` event first, then a `turn` event. Decide on
  the `turn` event.
- Mark unread is the one lower write: `herdr.seen=<turn - 1>`. At turn 0
  nothing has finished yet, so there is nothing to mark.
- A terminal a client starts gets `herdr.seen=0`.

Last writer wins. Turn counts observed progress: an agent that goes from
blocked to idle without working again keeps its turn.

How long a done row stays in place while you look at it is up to each
client.

## `herdr.pinned=1`: pinned

Present and non-empty: pinned. Unpin by writing it empty
(`herdr.pinned=`), which removes it. Pinned agents go first, in the
client's usual order.

In the desktop app, `terminal.pin {terminal, pinned}` writes the label and
`agents()` `pinned` reads it. The Inbox and the Chats view don't: they pin
conversations in `herdr.conversations` (`docs/documents.md`), and the label is
only read once, to migrate old pins into that document.

## `herdr.link.<token>=<url>`: web links

A terminal's links to the web (its pull request, a ticket, a preview). The
token is `[A-Za-z0-9_-]+` and names the link; the value is an `http` or
`https` URL of at most 2048 characters. Readers show only those: any other
value (`javascript:...`, a path, too long) is no link.

- Readers also accept the legacy `ofir.link.<token>`; when both exist for the
  same token, `herdr.link.<token>` wins (`links.js` `agentLinks`).
- Writers write only `herdr.link.*`. An empty value removes the link
  (`herdr.link.pr=`). `herdr-link` (`bin/herdr-link`) does it for an agent.
- Links of a whole space are in the `links` field of `herdr.space-meta`; see
  [documents.md](documents.md).

## `herdr.watch=1`: watched terminal

Present and non-empty: the person asked to be told when the terminal's
command finishes. Unwatch by writing it empty. The completion arrives as
`notify.done=<seq>:<exit>` with `notify.cmd=<command>` (see the agent labels
below).

Written only by the desktop notify mod and by the phone host's watch action,
each together with the shell hook's sentinel file
(`<state>/herdr-notify/hc-<terminal>.watch`, which the hook checks). The phone
app never writes it directly: it asks its host. A client that sees the label
shows the terminal as watched (`notify.js` `isWatched`).

## `herdr.fresh=<who>`: new space nobody has viewed

A space that a client other than the desktop app made (the phone's host, for
example) carries `herdr.fresh=<who made it>` (`phone`) on the terminal(s) that
created it, until the person looks at it on a desktop.

- Non-empty: the space is new. Empty or missing: not new. A space is new while
  any of its terminals carries it (`adoption.js` `freshSpaces`; the key of a
  remote terminal's space is `<machine>/<id>`, as the app shows it).
- Set only by the host's actions, on the terminals that **make** a new space; a
  terminal added to an existing space (a fork into a new tab) never carries it.
- Cleared (written empty) only by the desktop mod that shows the mark, when the
  space becomes the active space in any desktop window
  (`adoption.js` `seenFresh` gives the addresses; `hc label <address> herdr.fresh=`,
  `<machine>/<t>` for a remote terminal). A failed clear is retried at the next
  render; two windows clearing at once is harmless. The phone app never writes it.
- Without a mod that clears it, the space is still adopted at once and the label
  just stays.

## Placing a terminal from another client

A client that starts a terminal on its own (the phone's host, a script, an
agent) can say where the desktop app should show it, with labels set at
creation. The app adopts any live terminal that has no pane and a non-empty
`herdr.space`, and writes its own layout document. Adopting never changes what
the person is looking at: the selected space, each space's selected tab and
keyboard focus stay, and it runs nothing (not `on_new_space`).

| Label | Meaning |
|---|---|
| `herdr.space=<id>` | The space it belongs to. An id the app doesn't know makes a new space with that exact id (its folder is where the terminal is); a known one joins it. |
| `herdr.tab=<id>` | The tab inside that space. An unknown id makes a new tab, added unselected; a known id splits that tab, beside its last pane; none makes a new tab. |
| `herdr.space.name=<name>` | Name for a space the app creates from this terminal. Read only on create, and only when non-empty. Without it the space stays unnamed and follows its repo or folder. |
| `herdr.tab.name=<name>` | The same, for a tab the app creates (a fork's `auth ⑂`). |
| `herdr.space.parent=<space id>` | Asks for the new space to hang under that space in the tree. Mods apply it, not the app: see below. |
| `herdr.fresh=<who>` | Marks a new space ([above](#herdrfreshwho-new-space-nobody-has-viewed)). |

Rules for the client:

- **Start the terminal kept** (`keep`), so it survives until a desktop adopts
  it, even when none is running or the machine's layout isn't available yet.
- **Ids are local** to the machine the terminal runs on: no `<machine>/`
  prefix. The app shows a remote one as `<machine>/<id>`.
- **Fresh ids for new things.** Mint a unique id for a new space
  (`adoption.js` `newAdoptionId(now, random)` makes `m<base36 ms><4 random>`)
  and for a new tab. Never start one with `adopt:`: the app derives its own ids
  that way. Reuse an id only on purpose: an existing space id to join it (a new
  tab for a fork or resume), an existing tab id only when a split is meant.
- **Never set `herdr.placed`.** It is the app's own marker for terminals it
  placed itself; a terminal carrying it that no window shows waits a few
  seconds before it is adopted.
- **Never write the `herdr-app` layout document, or `herdr.space-meta`.** The
  app and mods own them. Labels are the whole request.
- **A terminal that is not live, whose labels changed since it was listed, or
  that is on a temporary machine is never adopted.** Parking a terminal clears
  `herdr.space`, `herdr.tab`, `herdr.space.name` and `herdr.tab.name`, so it is
  not adopted again.
- **Names apply on create only.** A later terminal with another
  `herdr.space.name`, or one for a space the user renamed, changes nothing. Set
  `herdr.space.name` only when a person typed a name: a named space no longer
  follows its folder.
- **Every screen writes the same layout.** Ids and names come only from the
  address and labels, so several windows and app homes on one core end with one
  pane for the terminal.
- **`herdr.fresh` only on the terminal that makes a new space**, never one that
  joins an existing space.
- **Older desktops** ignore the optional labels (names, parent, fresh) and adopt
  unnamed and unnested. Every label here is additive.

Nesting. The app never reads `herdr.space.parent` or `herdr.space-meta`. The
mod that owns nesting records `spaces[<id>].parent` for a space whose first
terminal carries the label, only while `herdr.space-meta` has no entry for it,
so a user's drag out (`root: true`) or re-parent wins, and only when the parent
exists on the same machine. The pure `adoption.js` `adoptionNesting(meta,
spaces, terminals)` returns those entries; the mod writes them with `doc.update`.
A missing parent or no such mod leaves the space adopted at the top level.

Worktrees. When a client makes an ez worktree, it runs
`ez --on-create none session new ... --background` with no `EZ_HERDR_BACKEND`
(`new-space.js` `plan(choice, { onCreate: "none" })`), so ez's herdr plugin does
not also open the checkout as a second space, then starts the first terminal
with these labels.

Pending spaces. Until a desktop adopts it, a client may show a terminal whose
`herdr.space` is not in the layout as a pending space or tab. `adoption.js`
`pendingSpaces(layout, terminals)` applies the same rule as the app (names from
the labels, else the folder), so the guess matches what the app will write.

`adoptionLabels({ space, tab?, spaceName?, tabName?, parent?, fresh? })` builds
the map: empty optional values are left out, and it never includes
`herdr.placed`.

## The terminal's `session`

Not a label: herdr-core puts `session: {"agent": "claude", "id": "<session id>"}`
on the terminal record (`terminal.list`, `hc get`, snapshots) while it knows which
agent conversation the terminal runs, and no `session` key otherwise. It follows
the terminal's current resume record: a newer report (Claude `/clear`) replaces
it, and `hc resume clear` or the agent exiting removes it; a recovered terminal
keeps it until the resumed agent reports again. Changes arrive as a `session`
event, `{"session": {agent, id} | null}`. Hooks pass it with
`hc resume report --session <agent>:<id>`; the core also derives it from known
resume commands (`claude --resume <id>`, `codex resume <id>`, `pi --session <id>`).
The resume command itself stays private. Needs a core with this field; older
cores simply have no `session`.

## Agent labels other clients read

Reported by hooks and tools, not Herdr state, so their names stay as they are.
All optional; a missing label means the fact isn't known.

| Label | Written by | Value |
|---|---|---|
| `claude.transcript` | the Claude Code hook (`hooks/herdr-transcript.sh`) | Absolute path of the agent's session transcript (`.jsonl`). Where a client finds the last reply. Its file name is the session id. |
| `claude.cwd` | the same hook | The folder the session works in. |
| `claude.started` | the same hook, at session start, resume and `/clear` | Epoch milliseconds. |
| `claude.forked_from` | the same hook, in a forked session | The parent session id. |
| `notify.done` | the shell hook of a watched terminal | `<seq>:<exit code>` when the watched command ended (`notify.js` `parseDone`). |
| `notify.cmd` | the same hook | The command that ended. |
| `codediff.left`, `codediff.total` | the codediff review tool | Integers: files left to review and total, while a review is open (`status.js` `reviewProgress`). |

## Adding more

Labels suit small values that change at human speed. Use the `herdr.`
prefix. Bigger or app-wide state belongs in documents (`doc.get`,
`doc.set`), and state for one device stays on that device.
