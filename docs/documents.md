# Shared documents and state files

Herdr clients (the desktop mods, the phone app and its host, scripts) share
more than [labels](labels.md): three herdr-core **documents** and a few state
files. This page says what each holds, who writes it, who reads it, and what
a missing or odd value means, so a new client reads and writes them the same
way. The package `@herdr/agent-model` (`shared/agent-model/`) has the code for
all of it (`space-meta.js`, `pull-requests.js`, `docs.js`, `lineage.js`,
`resume.js`, `conversations-doc.js`, `conversations.js`); use it instead of parsing by hand.

Documents are read and written with `doc.get` / `doc.set` (herdr-core), or
`hc doc ...`. A value is JSON, at most 1 MiB; a write names the version it
read (compare-and-set), so two writers never silently overwrite each other.

## Rules for every shared document

- `v` is an integer schema version. This page describes `v: 1`.
- **Keep what you don't know.** A writer changes only what it means to change
  and keeps every other field and entry, including ones a newer client added.
- **Refuse a higher `v`.** A writer that knows version 1 does not write a
  document whose `v` is 2 or more (`docs.canWrite(value, 1)`). It leaves it
  alone and may tell the person to update.
- **Readers ignore unknown fields and drop malformed entries**, not the whole
  document. A group with no `name` is skipped and the others show.
- **Size.** Keep the value under 900000 bytes of JSON (the limit is 1 MiB).
  Writers that can grow (the PR poller) trim themselves to fit (`fit`).
- **Compare-and-set, 3 tries.** Read the value and its version, change it,
  write with that version. On a conflict read again and reapply your change
  (`makeDoc().update(name, fn)` in `hc-doc.js` does this, 3 tries). Never
  write a value you computed from an older read.
- **Legacy names.** `herdr.space-meta` and `herdr.pull-requests` had personal
  `ofir.*` names. Readers use the `herdr.*` document once it has ever been
  written (version above 0), else the `ofir.*` one, else treat the data as
  absent (`docs.pick`). Nobody writes or deletes an `ofir.*` document; they stay
  frozen. `herdr.conversations` never had one (`legacy: null` in `docs.js`):
  never `doc.get` a null name; core rejects it.
- **One document per machine.** Documents live in a machine's own core, so a
  client that shows several machines reads (and writes) each machine's copy
  through that machine's core. Only `herdr.conversations` is defined that way;
  the other two live on the computer that runs the app.

| Document | Legacy name | What it holds |
|---|---|---|
| `herdr.space-meta` | `ofir.space-meta` | nesting, folders, per-space flags, links, groups |
| `herdr.pull-requests` | `ofir.pull-requests` | GitHub pull requests of the repos in use, and the poller's lease |
| `herdr.conversations` | none | how a person organised a machine's conversations: groups, nesting, pins, archive, titles, order |

Who writes what (the phone writes only the last row; see each section):

| Document | Desktop mods | Phone app | Phone host |
|---|---|---|---|
| `herdr.space-meta` | yes | never (its arrangement stays on the phone) | never |
| `herdr.pull-requests` | the lease holder | never | the poller, while no desktop holds the lease |
| `herdr.conversations` | yes | yes, compare-and-set | never |

## `herdr.space-meta`: how spaces are arranged

What the sidebar shows beyond what the app knows: which space hangs under
which, the folder a worktree space stands for, flags, links and groups.

```json space-meta
{
  "v": 1,
  "spaces": {
    "s2": { "group": "g-a1b2c3", "links": { "pr": "https://github.com/acme/app/pull/41" } },
    "s7": { "parent": "s2", "folder": "/repo/.worktrees/fix-login", "group": "g-d4e5f6" },
    "s9": { "root": true, "skip": true },
    "s11": { "minimized": true, "color": "teal" }
  },
  "groups": [
    { "id": "g-a1b2c3", "name": "Work" },
    { "id": "g-9z8y7x", "name": "On vps", "machine": "vps", "minimized": true }
  ]
}
```

Per space, under `spaces.<space id>` (all fields optional; an entry with
nothing left is deleted):

| Field | Meaning |
|---|---|
| `parent` | Space id this one hangs under. Every client shows it nested there, for `folder`. |
| `root` | `true`: dragged out of its nesting. It stays at the top even when git says it is a linked worktree. Wins over `parent`. |
| `folder` | The worktree folder this space stands for. |
| `skip` | `true`: left out of the jump numbers. |
| `minimized` | `true`: folded into the list's "+N more". |
| `group` | Id of the group the space is in. Only a **root** space's `group` counts: a space nested under another is shown in its root's group, whatever its own entry says. |
| `links` | Token to web URL (`http` or `https`). Entries that aren't web URLs are dropped. Same links as the `herdr.link.*` [labels](labels.md), kept per space instead of per terminal. |

`groups` is an array in **drawn order**. Each entry is `{ id, name, machine?,
minimized? }`. `machine` absent or `null` means the computer that holds the
core; a name is a remote machine's section. `minimized: true` folds the group.

Reading:

- A space that names a group id not in `groups` (deleted in another window) is
  **ungrouped**.
- A group with no `name`, no `id`, or a repeated `id` is skipped.
- An id in `spaces` for a space that no longer exists is ignored.
- Missing document (neither name exists), no `spaces`, or `spaces` that isn't an
  object: no groups, no explicit nesting; nesting from git only; no error.

Writers: **only desktop mods**, and tools acting for the person on the
computer (`herdr-link --space`). The phone app and its host never write this
document; what a person arranges in the phone's Spaces stays on the phone.
(The phone does write `herdr.conversations`, below: that one is new and was
designed for two writers.) Always through
compare-and-set (`space-meta.js` has pure `with*` functions that return the new
value for `doc.update`), so two windows that change different flags at once
both keep their change.

Before its first write, a writer copies `ofir.space-meta` into
`herdr.space-meta` once, when the new one has never been written: a
create-only write (`docs.migrate(doc, "spaceMeta")`). If that write conflicts,
another window made the copy; that counts as done.

Readers: the desktop sidebar mods, the phone app (`space-meta.js`:
`metaSpaces`, `parentsOf`, `foldersOf`, `groupsOf`, `groupOf`, `spaceLinks`,
`skipSet`, `minimizedSet`, ...).

## `herdr.pull-requests`: GitHub pull requests

A cache of the person's open and recently merged pull requests per repo, so
every window and the phone show them without each calling GitHub.

```json pull-requests
{
  "v": 1,
  "lease": { "owner": "win-3f2a", "expires": 1750000360000 },
  "polled_at": 1750000240000,
  "rate": { "remaining": 4712, "reset_at": 1750003600000 },
  "error": null,
  "repos": {
    "acme/app": {
      "open": [
        {
          "number": 41,
          "title": "Fix login redirect",
          "url": "https://github.com/acme/app/pull/41",
          "branch": "fix-login",
          "author": "me",
          "created_at": "2025-06-15T09:00:00Z",
          "draft": false,
          "conflict": false,
          "queued": null,
          "review": "approved",
          "ci": "pass",
          "ci_counts": { "pass": 7, "fail": 0, "pending": 0, "skipped": 1 },
          "checks": [],
          "threads": { "human": 0, "bot": 1 },
          "merged_at": null,
          "body": "Redirects to the page you came from.",
          "additions": 12,
          "deletions": 3,
          "files": 2,
          "reviewers": [{ "login": "sam", "state": "approved" }],
          "requested": ["platform-team"],
          "unresolved": []
        }
      ],
      "merged": [
        {
          "number": 38,
          "title": "Add retry",
          "url": "https://github.com/acme/app/pull/38",
          "branch": "retry",
          "author": "me",
          "draft": false,
          "review": null,
          "ci": "none",
          "ci_counts": { "pass": 0, "fail": 0, "pending": 0, "skipped": 0 },
          "checks": [],
          "threads": { "human": 0, "bot": 0 },
          "conflict": false,
          "queued": null,
          "merged_at": "2025-06-14T18:30:00Z"
        }
      ],
      "error": null
    },
    "acme/docs": { "open": [], "merged": [], "error": "rate limited" }
  }
}
```

Top level:

| Field | Meaning |
|---|---|
| `v` | `1`. |
| `lease` | `{ owner, expires }`: who polls and until when (epoch ms). Only the holder polls and writes; everyone else reads. No lease, an expired one, or your own means you may take it (`pull-requests.js`: `shouldPoll`, `nextLease`). The lease is renewed by each poll. |
| `polled_at` | Epoch ms of the last completed poll. |
| `rate` | GitHub's GraphQL budget: `{ remaining, reset_at }` (epoch ms), or `null`. Pollers wait out a low budget. |
| `error` | Text of the last failure (all repos failed, `gh` missing, rate limit), or `null`. |
| `repos` | `<owner>/<repo>` to `{ open: [PR], merged: [PR], error? }`. A repo whose poll failed keeps its previous PRs and carries its own `error`. |

A branch maps to a PR by the PR's `branch` (`pull-requests.js`
`prsByBranch`): an open PR wins, else the newest recently merged one; `main`
and `master` are left out. A space's PR is the one on its branch. Merged PRs are
kept in the doc for as long as the poller is set to (a number of days).

### Per-PR fields

Every PR has `number`, `title`, `url`, `branch` (head ref), `author`, `draft`,
`review` (`approved`, `changes`, `required` or `null`), `ci` (`pass`, `fail`,
`pending`, `none`), `ci_counts`, `checks` (`[{ name, state, url }]` of failing
and running checks), `threads` (`{ human, bot }` unresolved counts), `conflict`,
`queued` (merge queue state or `null`) and `merged_at` (ISO time, `null` while
open). Open PRs carry, besides these, the fields from the details request. They
are absent until the PR's details arrive (and on merged PRs, or when cached
before they existed):

| Field | |
|---|---|
| `created_at` | ISO time the PR was opened (also set on merged PRs by the listing). |
| `body` | Description, trimmed, cut at 800 chars (`""` when empty). |
| `additions`, `deletions`, `files` | Line and changed-file counts (numbers). |
| `reviewers` | `[{ login, state }]`, each reviewer's latest review; `state` is `approved`, `changes`, `commented`, `dismissed` or `pending`. |
| `requested` | `[name]`: pending review requests (user login or team name). |
| `unresolved` | `[{ author, bot, at, body (cut at 400), path, url, replies }]`: unresolved review threads opened by someone other than you, by their first comment. |
| `detail_fp` | Fingerprint of the listing the details were built from; the poller uses it to refetch only what changed. |

Writer: the lease holder, one window at a time. On the desktop that is the
pull-requests mod; the phone's host polls the same way (`pr-poller.js`) only
while no desktop holds the lease. Nobody else writes it. There is no copy from
`ofir.pull-requests` (it is a cache): readers use `docs.pick` and fall back to
the legacy doc until the first poll of `herdr.pull-requests` lands; its old lease
is ignored. Unknown fields are kept by the poller's own merge and ignored by
readers. A client that cannot read a PR entry skips it.

Missing document or no `repos`: no PRs, no error.

## `herdr.conversations`: how conversations are organised

A conversation is an agent session on a machine. What is running comes from the
terminals' `session` field (see [labels](labels.md)), what is closed from `fr`.
This document holds only what a person decided: which group a conversation is in,
what it hangs under, whether it is pinned or archived, its title, its order. The
Chats views on the desktop and the phone build the same list from it
(`conversations.js` `build()`).

```json conversations
{
  "v": 1,
  "chats": {
    "claude:5a7d6a1e-8c2b-4d0e-9f31-2b6a77c0e1d4": { "pinned": 1750000000000, "title": "Sidebar rewrite" },
    "claude:c1f0b7e2-3a45-4c3d-8e9a-0d4f5b6a7c81": { "group": "g-a1b2c3", "order": 2 },
    "claude:0e9d8c7b-6a54-4321-b0a9-8f7e6d5c4b3a": { "parent": "claude:5a7d6a1e-8c2b-4d0e-9f31-2b6a77c0e1d4" },
    "codex:019a-77e2": { "root": true, "archived": 1750000100000 }
  },
  "groups": [
    { "id": "g-a1b2c3", "name": "Auth work" },
    { "id": "repo:/Users/me/workspace/drift", "name": "drift", "minimized": true }
  ],
  "migrated": { "pins": 1750000000000 }
}
```

Placement: **one document per machine**, in that machine's own core. A
conversation belongs to the machine it ran on; a group holds only conversations
of its machine and never spans machines. A client that shows `build-box`'s
conversations reads and writes `build-box`'s `herdr.conversations` through that
core: pinning a chat that runs on `build-box` changes `build-box`'s document and
no other. There is no copy on the computer that runs the app, and no legacy name.

Top level: `v` (`1`), `chats`, `groups`, and `migrated`.

`chats` is keyed `<agent>:<session id>` (the agent name is the `session.agent` of
the core and `fr`'s `agent`; the id is the session id, which may contain `:`).
Every field is optional; an entry with nothing left is deleted:

| Field | Meaning |
|---|---|
| `group` | Id of the group in `groups` the conversation is in. Only a **root** stores it: a conversation nested under another is shown in its root's group. An id that is not in `groups` (deleted elsewhere) means the conversation's automatic group. |
| `parent` | Key of the conversation this one hangs under. Wins over the fork lineage (`claude-forks.tsv`, `claude.forked_from`). Ignored when that conversation is unknown, or when following it would make a cycle. |
| `root` | `true`: detached; it is listed at the top level even though it is a fork. Wins over `parent`. |
| `pinned` | Epoch ms of the pin. Pinned conversations are listed first, in pin order (oldest pin first). |
| `archived` | Epoch ms of the archive mark. An archived conversation is listed only under Archived, unless it is running: running beats archived. Resuming clears the mark. |
| `title` | The person's own name for it; wins over `fr`'s title. |
| `order` | Manual position among its siblings (1, 2, ...), within a group or under a parent. Ordered siblings come before unordered ones, which sort by most recent turn. Moving a conversation to another group or parent clears it. |

`groups` is an array in **drawn order**: `{ id, name, minimized? }`. User groups
have ids `g-…`. Automatic groups, one per repo (worktrees share their main
repo's), are **not stored**; one has an entry (`repo:<repo folder>`, with its
name at the time) only while it is minimized, placed by hand, or something was
moved into it. Renaming an automatic group creates a user group with that name,
holding the conversations it showed as roots at that moment (they get `group`),
and removes the automatic entry: later chats of that repo get a fresh automatic
group (`withRenamedAutoGroup`).

`migrated.pins` (epoch ms): the one-time move of pins into this document. Pins
used to be the `herdr.pinned` label on the terminal. The first Chats render on
each machine copies the label of every running terminal that has a `session`
into `chats.<key>.pinned` (the label holds no time: all get the migration
time), then sets the mark. The labels stay and are no longer read; the Inbox
reads pins from this document (`withPinsMigrated`, `pinsFromTerminals`).

Reading: unknown fields are ignored and kept; malformed entries are dropped; a
missing document is no organisation (everything automatic, nothing pinned).
A document with a `v` higher than the client knows is still shown.

Writers: **the desktop mods and the phone app**, equally. This is a change from
"the phone never writes shared documents": the phone app now writes
`herdr.conversations` under the same rules as the desktop, and only this document
(the host still never writes). Every write is compare-and-set on the version read,
**retried up to 3 times with the change re-applied** to the new value
(`makeDoc().update`), and keeps fields it does not know. A client does not write a
document whose `v` is higher than it understands (`conversations-doc.js`
`writable`; every `with*` writer returns its input unchanged then, and `updater`
turns that into "write nothing"); it tells the person to update Herdr. Ids (a new
group's `g-…`) are made once, outside the update function, so a retry does not
create a second group.

Both clients call the same pure writers in `conversations-doc.js`:

| Writer | Does |
|---|---|
| `withPin` / `withUnpin` | `pinned` |
| `withArchived` / `withUnarchived` | `archived` |
| `withTitle` | `title` (empty: back to the session's own) |
| `withParent` / `withRoot` | `parent` (a key), `false` (detach: `root`), `null` (clear: lineage applies) |
| `withMoveToGroup` | `group` (null: automatic); `detach: true` for a nested chat |
| `withOrder` | `order` of a list of keys, top to bottom |
| `withNewChatGroup`, `withRenamedChatGroup`, `withoutChatGroup`, `withChatGroupMinimized`, `withChatGroupOrder` | the `groups` list |
| `withRenamedAutoGroup` | rename of an automatic group (freezes its members into a user group) |
| `withPinsMigrated` | the one-time pins migration and `migrated.pins` |

Wrap a write in `updater(write, now)` for `doc.update` so the document stays bounded.

Pruning: an **archive-only** entry (its only field is `archived`) is dropped
once it is older than 90 days, and, oldest first, while the document would exceed
the size limit (`fit`, applied by `updater` on every write). An entry with
`group`, `parent`, `root`, `pinned`, `title` or `order` is never dropped.

Readers: both Chats views (`conversations-doc.js` `chatsOf`, `chatGroupsOf`,
`pinsMigratedAt`; `conversations.js` `build`) and the Inbox, for pins.

## State files

Some state is files, not documents, because a shell hook writes it and core
might not be reachable there. They live under `<state>/herdr-app/`, where
`<state>` is `$XDG_STATE_HOME`, else `~/.local/state`, **on the machine the
agent runs on**. Each machine has its own copy. A client reading another
machine's files finds that machine's `<state>` from that machine's environment
(`tools.parseMachineEnv`) and reads them through that machine's core, never from
this computer's copy.

| File | Written by | Columns (tab-separated) | Reader |
|---|---|---|---|
| `claude-forks.tsv` | `hooks/herdr-transcript.sh`, once, when a fork's session starts | child session id, parent session id, epoch ms, child transcript path, parent transcript path | `lineage.js` `parseForks` |
| `claude-sessions.tsv` | the same hook, at a session's first start | session id, `bare` or `sidekick` | `resume.js` `parseModes` |
| `fork-requests/<terminal>.json` | the `herdr-fork` skill, then taken once | JSON `{ message, session, transcript }` | the fork mod (`fork.js` `parseRequest`) |

- `claude-forks.tsv` is append-only, one row per fork. **The first row for a
  child wins** (a hook and a retry can both append). The parent of `B` is the
  row's parent id; the forks of `A` are the rows naming `A`, newest first.
  Lines that are malformed are skipped. History is never rewritten and is not a
  document: it grows without bound and the hook has no compare-and-set. The live
  parent of a running terminal is also on its `claude.forked_from` label.
- `claude-sessions.tsv`: the first launch of a session decides its mode, and a
  later resume does not change it. A missing id means `bare`. The mode of a chat on
  machine `vps` is what `vps`'s file says, whatever this computer's file says.
- `fork-requests/<terminal>.json`: a one-shot hand-off from the agent's skill to
  the mod that forks it; deleted when used. `<terminal>` is the terminal's address.
  Not for other clients to read or write.

A missing file is empty. The files stay on the machine; a client without access
to a machine shows no lineage and no recorded mode for it.
