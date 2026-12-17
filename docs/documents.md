# Shared documents and state files

Herdr clients (the desktop mods, the phone app and its host, scripts) share
more than [labels](labels.md): two herdr-core **documents** and a few state
files. This page says what each holds, who writes it, who reads it, and what
a missing or odd value means, so a new client reads and writes them the same
way. The package `@herdr/agent-model` (`shared/agent-model/`) has the code for
all of it (`space-meta.js`, `pull-requests.js`, `docs.js`, `lineage.js`,
`resume.js`); use it instead of parsing by hand.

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
- **Legacy names.** Both documents had personal `ofir.*` names. Readers use the
  `herdr.*` document once it has ever been written (version above 0), else the
  `ofir.*` one, else treat the data as absent (`docs.pick`). Nobody writes or
  deletes an `ofir.*` document; they stay frozen.

| Document | Legacy name | What it holds |
|---|---|---|
| `herdr.space-meta` | `ofir.space-meta` | nesting, folders, per-space flags, links, groups |
| `herdr.pull-requests` | `ofir.pull-requests` | GitHub pull requests of the repos in use, and the poller's lease |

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
computer (`herdr-link --space`). The phone app and its host never write it;
what a person arranges on the phone stays on the phone. Always through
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
