# agent-model/data-conventions Specification

## Purpose

Names and shapes for the data that Herdr clients share through herdr-core documents, terminal labels and a few state files, so the desktop, the phone and the host read and write it the same way and older data keeps working.

## ADDED Requirements

### Requirement: Conventions are documented
herdr-app SHALL document every shared document in `docs/documents.md` and every shared label in `docs/labels.md`: name, schema, who writes it, who reads it, and what a missing or malformed value means. `defaults/AGENTS.md` SHALL point users' agents to both.

#### Scenario: A client author looks up a doc
- **WHEN** someone writes a client that shows groups
- **THEN** `docs/documents.md` gives the `herdr.space-meta` schema, its writers, and how to treat an unknown group id

### Requirement: Space meta document
The document `herdr.space-meta` SHALL hold `{ v: 1, spaces: { <space id>: { parent?, root?, folder?, skip?, minimized?, group?, links? } }, groups?: [{ id, name, machine?, minimized? }] }`. `groups` order is drawn order; `machine` absent or null means the computer holding the core; only a root space's `group` counts; `links` maps a token to an http(s) URL.

#### Scenario: Nested worktree space
- **WHEN** `spaces.s7` is `{ parent: "s2", folder: "/repo/.worktrees/fix" }`
- **THEN** every client shows `s7` under `s2`, for that folder

#### Scenario: Group of a nested space
- **WHEN** `s2` has `group: "g-a1"` and `s7` (nested under `s2`) has `group: "g-b2"`
- **THEN** every client shows `s7` in group `g-a1`

#### Scenario: Deleted group
- **WHEN** a space names a group id that is not in `groups`
- **THEN** clients show that space as ungrouped

### Requirement: Only the desktop writes space meta
`herdr.space-meta` SHALL be written only by desktop mods (and tools acting for the person on the computer, such as `herdr-link --space`), with compare-and-set and a retry on conflict. The phone app and its host SHALL never write it; phone-side arrangement is stored on the phone.

#### Scenario: Two windows edit at once
- **WHEN** two desktop windows set different flags on the same space at the same time
- **THEN** one write conflicts, re-reads and reapplies its change, and both flags are kept

#### Scenario: Phone regroups
- **WHEN** the person moves a space to another group on the phone
- **THEN** `herdr.space-meta` is unchanged

### Requirement: Writers keep what they don't know
A writer of a shared document SHALL keep fields and entries it does not understand, and SHALL NOT write a document whose `v` is higher than the version it knows. Readers SHALL ignore unknown fields and drop malformed entries without failing the whole document.

#### Scenario: Newer field
- **WHEN** a newer client added `spaces.s2.color` and an older mod toggles `skip` on `s2`
- **THEN** `color` is still there after the write

#### Scenario: Malformed group
- **WHEN** `groups` has an entry with no `name`
- **THEN** readers skip that entry and show the others

### Requirement: Pull request document
The document `herdr.pull-requests` SHALL hold `{ v: 1, lease: { owner, expires }, polled_at, rate, error, repos: { <owner/repo>: { open: [PR], merged: [PR], error? } } }` and SHALL stay under 900000 bytes of JSON. One client at a time polls, holding the lease; every other client only reads.

#### Scenario: Branch to PR
- **WHEN** a space's branch is `fix-login` and the doc lists an open PR #41 and a merged PR #38 with branch `fix-login`
- **THEN** every client shows #41 for that space

#### Scenario: Lease held
- **WHEN** the lease belongs to another window and has not expired
- **THEN** a second poller does not call GitHub and keeps reading the doc

### Requirement: Legacy documents are read while new ones are missing
Each `herdr.*` document SHALL have its legacy `ofir.*` name (`ofir.space-meta`, `ofir.pull-requests`). A reader SHALL use the `herdr.*` document when it has ever been written, else the `ofir.*` one, else treat the data as absent. Clients SHALL never write or delete an `ofir.*` document.

#### Scenario: Phone before migration
- **WHEN** only `ofir.space-meta` exists
- **THEN** the phone shows groups and nesting from it

#### Scenario: No data at all
- **WHEN** neither document exists
- **THEN** clients show spaces without groups, nesting from git only, and no error

### Requirement: Space meta migrates once
A desktop mod that writes space meta SHALL, before its first write, copy `ofir.space-meta` into `herdr.space-meta` when the latter has never been written, using a create-only write that fails if another client created it first. A failed create SHALL be treated as done.

#### Scenario: First start after the switch
- **WHEN** the sidebar mod starts, `herdr.space-meta` has never been written and `ofir.space-meta` holds groups
- **THEN** `herdr.space-meta` holds the same value and later writes go only to it

#### Scenario: Two windows migrate
- **WHEN** two windows start together
- **THEN** exactly one copy is written and neither window overwrites the other's later edits

### Requirement: Link labels
A terminal's web links SHALL be labels `herdr.link.<token>=<url>` (token `[A-Za-z0-9_-]+`, url http or https, at most 2048 characters). Readers SHALL also accept legacy `ofir.link.<token>`, with `herdr.link.<token>` winning for the same token. Writers SHALL write only `herdr.link.*`; an empty value removes the link.

#### Scenario: Legacy label
- **WHEN** a terminal has `ofir.link.pr=https://github.com/o/r/pull/4`
- **THEN** clients show a `pr` link to that URL

#### Scenario: Unsafe URL
- **WHEN** a terminal has `herdr.link.x=javascript:alert(1)`
- **THEN** clients show no link for `x`

### Requirement: Watched terminals
A terminal watched for "notify me when this command finishes" SHALL carry the label `herdr.watch=1` while watched; unwatching SHALL write it empty. The label SHALL be written only by the desktop notify mod and by the phone host's watch action, each together with the shell hook's sentinel file; the phone app SHALL NOT write it directly. The completion SHALL be reported by `notify.done=<seq>:<exit>` and `notify.cmd=<command>` labels.

#### Scenario: Watch from the phone
- **WHEN** the person watches a terminal from the phone
- **THEN** the phone asks its host, the host writes the sentinel and `herdr.watch=1`, and the desktop shows the terminal as watched

#### Scenario: Watch from the desktop
- **WHEN** the person watches a terminal on the desktop
- **THEN** the terminal gets `herdr.watch=1` and a phone shows it as watched

### Requirement: New-space mark label
A space that a client other than the desktop app made (the phone's host) SHALL be marked by the label `herdr.fresh=<who made it>` (for example `phone`) on the terminals that created it, until the person views the space on a desktop. An empty or missing value means not fresh. The full rule is the adoption contract of desktop-adopt-phone-spaces.

#### Scenario: Space made on the phone
- **WHEN** the host starts the first terminal of a new space for the phone
- **THEN** that terminal carries `herdr.fresh=phone`, and every client can tell the space is new

### Requirement: Who sets and clears the new-space mark
`herdr.fresh` SHALL be set only by the host's actions, on terminals that make a new space, and cleared (written empty) only by the desktop mod that shows the mark. The phone app SHALL NOT write it.

#### Scenario: Tab added to an existing space
- **WHEN** the host forks a chat into a new tab of an existing space
- **THEN** the fork's terminal carries no `herdr.fresh`

#### Scenario: Viewed on the desktop
- **WHEN** the person selects that space on a desktop
- **THEN** its terminals' `herdr.fresh` is written empty and no client marks it new any more

### Requirement: Agent labels are documented
`docs/labels.md` SHALL document the labels written for agents that other clients read: `claude.transcript`, `claude.cwd`, `claude.started`, `claude.forked_from`, `codediff.left`, `codediff.total`. These keep their names.

#### Scenario: Host reads a transcript
- **WHEN** the host needs an agent's last reply
- **THEN** it finds the transcript path in the terminal's `claude.transcript` label

### Requirement: Fork lineage file
Fork lineage SHALL be the append-only file `<state>/herdr-app/claude-forks.tsv` (`<state>` is `$XDG_STATE_HOME`, else `~/.local/state`), one row per fork: child id, parent id, epoch ms, child transcript, parent transcript, tab-separated. The first row for a child wins. Session launch modes SHALL be `<state>/herdr-app/claude-sessions.tsv` (id, `bare` or `sidekick`).

#### Scenario: Lineage on any client
- **WHEN** the file has rows `B⇥A⇥…` and `C⇥A⇥…`
- **THEN** every client shows A as B's parent and B and C as A's forks, newest first

#### Scenario: Duplicate row
- **WHEN** the hook and a retry both append a row for child B
- **THEN** clients use the first row

### Requirement: State files belong to their machine
Each machine SHALL have its own `claude-forks.tsv` and `claude-sessions.tsv`, under that machine's `<state>` folder. A client reading another machine's state files SHALL find that machine's `<state>` folder from that machine's environment and read them through that machine's core, never use this computer's copy for it.

#### Scenario: Sidekick mode of a remote chat
- **WHEN** a chat on machine `vps` is resumed and `vps`'s `claude-sessions.tsv` records it as `bare`
- **THEN** it resumes bare, whatever this computer's file says about that id
