# Proposal

## Why

The phone app is about to show what the desktop mods show (groups, worktree
nesting, links, PRs, fork lineage, subagents, ez projects, past chats), but
the logic that turns raw data into that information lives as pure, tested
JavaScript inside the user's dotfiles mods, under personal `ofir.*` names
that only those mods know. Porting it to TypeScript in the PWA would fork it
on day one; the data names would stay private. This change makes that logic
and those names part of herdr-app, so the desktop mods, the phone app and
its host read the same data the same way.

## What Changes

- New package `@herdr/agent-model` at `shared/agent-model/` in herdr-app:
  plain JavaScript ES modules with JSDoc and generated `.d.ts`, no imports
  from the app, every side effect (exec, files, clock) injected. Moved from
  the dotfiles mods with their tests: space meta and groups, worktree nesting,
  links, status grouping, fork lineage, transcript peeks, subagents and
  background shells, PR doc helpers, the GitHub poller (`pr-poller`,
  `github`, `pr-budget`), ez and fr argument builders and parsers
  (machine-aware: fr results merged across machines, resume planned for the
  machine the chat lives on), worktree listing, new-space, fork and resume
  planning, the adoption label names and the "new space" mark helpers, and a
  `hc connect` doc client.
- The GitHub poller lives in the package so the phone's host
  (`mobile-host-data`, #2) can run the same poll cycle as a fallback poller of
  `herdr.pull-requests` whenever no desktop window holds the doc's lease. The
  desktop pull-requests mod keeps polling with the same code. This is part of
  what Can is asked to approve (task 0.1).
- Desktop mods use it as a vendored copy (`<mod>/agent-model/`) written by
  `scripts/agent-model vendor`; a check keeps copies byte-identical. No mod
  runtime change: mods can still import only their own files.
- `mobile-web/app` and `mobile-web/host` depend on it as
  `"@herdr/agent-model": "file:../../shared/agent-model"`.
- New conventions doc `docs/documents.md` (beside `docs/labels.md`) defines the
  shared documents `herdr.space-meta` (nesting, folders, skip, minimized,
  links, groups) and `herdr.pull-requests` (PR poll, lease), their schemas,
  who writes them and how readers treat unknown or missing data.
  `docs/labels.md` gains `herdr.link.<token>`, `herdr.watch`, `herdr.fresh`
  (a space another client made, not viewed on the desktop yet; defined by
  `desktop-adopt-phone-spaces`, #3), and the agent labels (`claude.*`,
  `notify.*`, `codediff.*`) other clients read.
- Fork lineage stays in `~/.local/state/herdr-app/claude-forks.tsv`
  (append-only, written by a shell hook), now documented as a convention with
  one parser in the package. It does not move into a doc. Like
  `claude-sessions.tsv`, it exists once per machine; readers of another
  machine's files go through that machine's core (`machine.exec` /
  `file.read` with `on`), never assume this computer's copy.
- Migration from `ofir.*`: desktop mods copy `ofir.space-meta` into
  `herdr.space-meta` once (create-only compare-and-set); read-only clients fall
  back to the `ofir.*` doc while the `herdr.*` one has never been written; links
  are read from both `herdr.link.*` and `ofir.link.*` labels and written as
  `herdr.link.*`. `ofir.*` data is left in place, never deleted.
- ez and fr become declared dependencies of Herdr's agent features, desktop
  and phone: one table of minimum versions and lookup paths, detection per
  machine (a remote machine's `~/.cargo/bin` is resolved against that
  machine's home), and a defined "missing" state in which those features hide
  with a hint instead of failing, per machine.
- `defaults/AGENTS.md` tells users' agents about the shared documents, labels,
  the package and the two tools.

Not in this change: herdr-core changes (none); app commands or a mod import
path outside the mod folder; the host endpoints and phone screens that use
the package (`mobile-host-data`, `mobile-feature-parity`); desktop adoption of
phone-made spaces (`desktop-adopt-phone-spaces`, which only adds two functions
to `adoption.js`); moving auto-rename, numbering, row tokens or other view
code.

## Depends on / Consumed by

- **Depends on:** nothing among the sibling changes. Can's approval (task 0.1).
- **Consumed by:** `desktop-adopt-phone-spaces` (#3: `adoption.js`,
  `worktrees.spaceOf`), `mobile-host-data` (#2: most modules, `tools.js`,
  `pr-poller.js`, `github.js`, `pr-budget.js` for the fallback poller, the
  machine-aware `fr`/`resume` helpers, `adoption.fresh`), `mobile-feature-parity`
  (#4: the read-side modules, `fr.mergeMachines`, `adoption.isFresh`). The
  full export list is design.md D5; who imports what is under "Interfaces for
  the sibling changes".
- **Implementation order across the four changes:** #1 → #3 and #2 (in
  parallel) → #4. This change's groups 1–5 (package, conventions, tools, web dependency) land before #2 and
  #3 start coding; group 6 (switching the dotfiles mods) can run alongside them.

## Capabilities

### New Capabilities
- `agent-model/shared-package`: the `@herdr/agent-model` package: where it
  lives, its module list and purity rules, how desktop mods, the PWA and the
  host consume it, types, tests and copy checks.
- `agent-model/data-conventions`: the `herdr.*` shared documents and labels
  and the shared state files: names, schemas, writers and readers, and the
  migration and compatibility rules from `ofir.*`.
- `agent-model/external-tools`: ez and fr as declared dependencies:
  minimum versions, detection per machine, and graceful absence.

### Modified Capabilities
(none: `mobile-web/web-panes` and `mobile-web/web-proxy` are unaffected)

## Impact

- Approval: a second JavaScript package in herdr-app and `herdr.*` names for
  data that only personal mods write today grow the app's surface. Can must
  agree before implementation (tasks 0.x), as with `add-mobile-web-mvp`. What
  Can is asked to approve, in one question (design D12):
  - the `shared/agent-model/` JavaScript package, including the GitHub poller
    modules (`pr-poller`, `github`, `pr-budget`), so the phone's host runs the
    same poll cycle as a fallback poller under the `herdr.pull-requests` lease
    when no desktop holds it;
  - the `herdr.space-meta` / `herdr.pull-requests` documents and the
    `herdr.link.*` / `herdr.watch` / `herdr.fresh` labels in herdr-app's docs;
  - listing ez and fr in `defaults/AGENTS.md`.
- herdr-app: new `shared/agent-model/` (package.json, modules, tests,
  `.d.ts`), `scripts/agent-model`, `just` recipes and CI, `docs/documents.md`,
  `docs/labels.md`, `defaults/AGENTS.md`, `mobile-web/{app,host}/package.json`
  and lockfiles, `mobile-web/README.md` (ez and fr on the host machine).
- User's dotfiles (`~/dotfiles/packages/herdr/herdr-app`): mods tree-sidebar,
  pull-requests, notify, resume, fork, new-space, ez-worktree, tab-status
  replace their local pure modules with the vendored package; `bin/ofir-link`
  becomes `herdr-link` (old name kept as a wrapper); the open dotfiles
  OpenSpec changes (new-space popup, fork chats, sidebar groups) point at the
  package for their model code.
- Sibling changes depend on: the package path and module names, the doc and
  label names and schemas in `docs/documents.md` and `docs/labels.md`, and
  `tools.js` detection results.
- No herdr-core change, no Rust change, no change to installed user data
  beyond one new `herdr.space-meta` document per core.

- **Approval (task 0.1), 2026-12-17:** the change lands on the fork (`ofirgall/herdr-app`) only, with the same paths and names. Upstream approval was not sought.
