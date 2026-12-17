# Design

## Context

See proposal.md for why. Facts that shape the approach:

- **Mods can import only their own folder.** herdr-shell's module resolver
  (`crates/herdr-shell/src/engine/quickjs/mod.rs`, `AppModules::candidate`
  and `resolve`) canonicalizes every path and rejects one outside the mod's
  root ("resolves outside the application directory"), so a symlink to a
  shared folder fails too. The only other sources are the built-in modules
  (`herdr`, `gpui-kit`, `fs/promises`, `net`) and Git dependencies declared
  in a `gpui-shell.json` manifest, which clone a whole repo into a cache.
- **Copies are already the practice.** The dotfiles mods keep byte-identical
  copies (`doc.js`, `glyphs.js`, `hover.js`, `pr-card.js`, `motion.js`,
  `status-mark.js`) and a bun test per copy (`pull-requests/test/doc-sync.test.js`).
- **The pure code already exists and is tested** in
  `~/dotfiles/packages/herdr/herdr-app/mods/` (dotfiles master `3844a08d`,
  which already contains the sidebar-groups work; new-space and fork code is
  on master too, their dotfiles OpenSpec changes are still open). Tests run
  with `bun test`; herdr-app's `just test` already runs bun tests for shipped
  mods (`scripts/*.test.ts`).
- **The web side is npm + TypeScript 7.** `mobile-web/app` (Vite, Preact,
  vitest, `moduleResolution: bundler`) and `mobile-web/host` (tsx, vitest),
  each with its own lockfile, installed by `npm ci` from the clone.
- **Labels and documents are the shared layer**, no core changes
  (`docs/labels.md`: "bigger or app-wide state belongs in documents").
- **AGENTS.md**: ask Can before growing the app's core; keep
  `defaults/AGENTS.md` current.

## Goals / Non-Goals

**Goals:**
- One source for the model logic that the desktop mods, the PWA and the host
  run unchanged.
- Stable, documented names and schemas for the shared data, with a
  migration from `ofir.*` that loses nothing.
- A defined, testable "tool missing" behavior for ez and fr.
- Interfaces the three sibling changes can code against now.

**Non-Goals:**
- No change to the mod runtime, Rust code or herdr-core.
- No view code in the package (colors, glyph maps, row tokens, hover timing,
  gpui elements).
- Not moving auto-rename `naming.js`, `numbering.js`, `cards-model.js`
  (apart from `reviewProgress`), `tree.js` `buildTree`/`flattenRows`:
  desktop-only today. They can move later without changing this design.
  The GitHub poller (`poller.js`, `github.js`, `budget.js`, `repos.js`) does
  move (confirmed by the user; part of Can's approval, D12), because the host
  runs it as a fallback poller whenever no desktop holds the lease
  (`mobile-host-data` D6); it is already pure (`makePoller({ exec, doc, now })`).
- Shipped default mods (`defaults/mods/*`) don't adopt the package in this
  change; they can vendor it the same way later.

## Decisions

### D1. Package: `@herdr/agent-model` at `shared/agent-model/`

```
shared/agent-model/
  package.json        name @herdr/agent-model, version 1.0.0, type module, private,
                      exports "./*.js" -> { types: ./types/*.d.ts, default: ./*.js }
  README.md           module map, purity rules, how to vendor
  *.js                the modules (flat: no subfolders, so a vendored copy keeps
                      the same relative imports)
  types/*.d.ts        generated from JSDoc, committed
  test/*.test.js      bun tests, moved from the dotfiles mods
```

A top-level `shared/` rather than `mobile-web/shared` or `defaults/lib`:
the code is not phone-only, and `defaults/` means "installed into the user's
home and replaced on start", which this is not. Version 1.0.0 from the first
release so semver rules (spec: Compatible changes) apply at once.

### D2. JavaScript with JSDoc, declarations generated

Modules are plain ESM JavaScript because QuickJS runs mod files as they are,
with no build step. JSDoc on every export; `tsc --allowJs --declaration
--emitDeclarationOnly` writes `types/`, and `--checkJs --noEmit` type-checks
the source. The package has its own `package.json` with `typescript` as a
dev dependency (`npm run types`, `npm run types:check` which regenerates
into a temp dir and diffs).

Alternatives: TypeScript source compiled to JS (mods would need committed
build output, two sources of truth in a vendored copy); hand-written `.d.ts`
(drifts silently).

### D3. Desktop mods: vendored copies (no runtime change)

`bun scripts/agent-model.ts vendor <mod-dir>` copies every package `*.js`
into `<mod-dir>/agent-model/`, plus:

- `agent-model.json`: `{ "package": "@herdr/agent-model", "version", "source":
  "<herdr-app commit>", "files": { "<name>.js": "<sha256>" } }`
- `manifest.test.js`: a bun test that hashes its siblings against
  `agent-model.json` and fails naming the file that differs. A mod repo gets
  the check by running its usual `bun test`, with no herdr-app checkout.

`bun scripts/agent-model.ts check <mod-dir>...` does the same from herdr-app.
Mods import `./agent-model/space-meta.js` etc. Vendoring replaces the whole
`agent-model/` folder (stale files removed). The mod runtime only loads
what `main.js` imports, so the test file is inert there.

Alternatives considered:
- **App-served specifier** (`import … from "@herdr/agent-model"` in mods):
  herdr-shell already supports named dependencies with a root
  (`register_with_dependencies`); the app could embed the package and
  register it for every mod. Cleanest for users, but it grows the app's core.
  On the AGENTS.md three questions it answers no, no, no (the app doesn't
  act on it, nothing only the app sees, mods can do it with copies), so it
  belongs in mods. Recorded as a follow-up to raise with Can, not part of
  this change.
- **`gpui-shell.json` Git dependency**: clones all of herdr-app per user,
  needs network on first load and pins by tag. Rejected.
- **Symlink into the mod**: rejected by the resolver's boundary check.

### D4. Web clients: `file:` dependency

`mobile-web/app/package.json` and `mobile-web/host/package.json` add
`"@herdr/agent-model": "file:../../shared/agent-model"`. npm links it into
`node_modules`, so Vite, vitest, tsx and `tsc` all resolve
`@herdr/agent-model/<module>.js` with the generated types. Vite's dev server
needs `server.fs.allow` to include `../../shared`; the production build
needs nothing. No alias config, and `npm ci` in the dotfiles install step
keeps working because the link target is inside the same clone.

### D5. Module map (what moves now)

Moved from the dotfiles mods with their tests; names and signatures stay as
they are unless noted. "→" marks a change.

| Module | From (dotfiles mods) | Main exports |
|---|---|---|
| `docs.js` | new | `DOCS` (`spaceMeta`, `pullRequests`: `{ name, legacy }`), `pick(current, legacy)` → `{ value, source: "herdr"\|"legacy"\|"none" }`, `migrate(doc, key)` → `"copied"\|"exists"\|"nothing"`, `canWrite(value, knownV)` |
| `hc-doc.js` | tree-sidebar/doc.js (= pull-requests/doc.js) | `makeDoc({ exec })` → `{ get, set, update, follow }` |
| `space-meta.js` | tree-sidebar/worktree-spaces.js (meta part), groups.js, links.js `spaceLinks`, main.js skip/minimized reading | `metaSpaces`, `parentsOf`, `foldersOf`, `skipSet`, `minimizedSet`, `spaceLinks`, `withWorktreeSpace`, `withNesting`, `withSpaceFlag`, `groupsOf`, `groupOf`, `rootOf`, `familyOf`, `newGroupId`, `withGroup`, `withFamilyGroup`, `withNewGroup`, `withRenamedGroup`, `withoutGroup`, `withGroupMinimized`, `orderByGroups`, `withGroupHeaders` |
| `space-tree.js` | tree-sidebar/tree.js `nestSpaces` | `nestSpaces(items, { idOf, gitOf, parentOf })` |
| `links.js` | tree-sidebar/links.js (minus click modes) | `isWebUrl`, `agentLinks(labels)` → reads `herdr.link.*` and legacy `ofir.link.*`, `LINK_PREFIX`, `LEGACY_LINK_PREFIX` |
| `status.js` | cards-model.js `statusSummary`/`reviewProgress`, glyphs.js `URGENCY`/`mostUrgent`, docs/labels.md rule | `URGENCY`, `mostUrgent`, `statusSummary`, `reviewProgress(labels)` (`codediff.left`/`codediff.total` → `{ left, total }` or null), `inboxGroup({ status, turn, labels })`, `isPinned(labels)`, `DONE_COLOR` (`#3fb97f`) |
| `notify.js` | notify/model.js (all but `poll`) | `WATCH_LABEL` (`herdr.watch`), `DONE`, `CMD`, `isWatched(labels)`, `stateDir(home)`, `sentinel(home, terminal)` (the file the shell hook checks), `parseDone`, `titleFor(terminal, panes, spaces)` (`<space>\|<tab>`), `body` |
| `lineage.js` | tree-sidebar/lineage.js | `parseForks`, `lineageOf`, `linkLabel`, `isRunning`, `MAX_FORKS`, → `forksFile(stateDir)` |
| `peek.js` | tree-sidebar/peek.js | `tailCommand`, `parsePeek`, `tokens`, `modelName`, `plain`, `tilde`, `PEEK_BYTES`, → `relocatedTranscript(path, siblings)` (the newest same-named file among `[{ path, mtimeMs }]` in sibling project folders: `tailCommand`'s fallback as a pure function, for callers that read files themselves) |
| `subagents.js` | tree-sidebar/claude.js | as today (`subagentDir`, `parseMeta`, `reconcile`, `history`, `prune`, …) |
| `shells.js` | tree-sidebar/shells.js | `ShellLog`, `reconcileShells`, `reconcileShellHistory`, `pruneDoneShells` |
| `reader.js` | tree-sidebar/reader.js | `makeReader({ exec, readFile, platform, … })`, `chunkCommand`, `takeLines` |
| `timing.js` | tree-sidebar/timing.js | `formatElapsed`, `formatAgo`, `rowTiming` |
| `pull-requests.js` | tree-sidebar/pr-tokens.js (minus colors), pull-requests/lease.js, poller.js `fit` | `prsByBranch`, `prTokens`, `agentPrBranch`, `branchAgents`, `shouldPoll`, `nextLease`, `fit`, `MAX_DOC_BYTES` |
| `pr-poller.js` | pull-requests/poller.js (minus `fit`), repos.js | `makePoller({ exec, doc, now })`, `pollIntervalMs`, `FULL_REFRESH_MS`, `REMOTE_TTL_MS`, `slugFromRemote`, `dedupe`; → writes `DOCS.pullRequests.name` (no own `DOC_NAME`) |
| `github.js` | pull-requests/github.js | as today (`buildSearches`, `ghArgs`, `parse`, `parseDetails`, `detailRequests`, `applyDetail`, `isRateLimit`, `rateFrom`, limits) |
| `pr-budget.js` | pull-requests/budget.js | `nextDelay`, `LOW_BUDGET`, `REFILL_GRACE_MS`, `BACKOFF_BASE_MS`, `BACKOFF_MAX_MS` |
| `pr-peek.js` | tree-sidebar/pr-peek.js | as today; → `TICKET_BASE` becomes a `ticketBase` argument (it is a personal setting) |
| `ez.js` | new-space/model.js (ez args/parsers), tree-sidebar/ez-jobs.js (pure part) | `repoArgs`, `workspaceArgs`, `branchArgs`, `addArgs`, `touchArgs`, `sessionNewArgs(branch, repo, { background, onCreate })` (→ `onCreate` option: default `"herdr"` when `background`, as today; `"none"` writes `--on-create none`, which also overrides an `on_create` in ez's config), `parseRepos`, `parseWorkspace`, `parseBranches`, `madePath`, `ezError`, → `jobListArgs`, `parseJobs`, `newFailures`, `newDone`, `running` |
| `new-space.js` | new-space/model.js (rest) | `typedPath`, `mergeProjects`, `workspaceCards`, `fuzzy`, `rank`, `branchError`, `validBranch`, `suggestBranch`, `spaceAt`, `tiles`, `plan(choice, { connected, ez, onCreate })` (→ `onCreate: "none"`: the `ez` step gets `--on-create none` and no `EZ_HERDR_BACKEND` env, for callers that place the space themselves), path helpers |
| `worktrees.js` | ez-worktree/main.js (pure parts: `checkouts` parsing, `spaceOf`, `place`) | `worktreeListArgs()` (`git worktree list --porcelain`), `parseWorktrees(stdout)` → `[{ path, branch\|null, main, locked }]`, `lastCommitArgs()`, `parseLastCommit`, `place(space, panes)`, `spaceOf(path, checkouts, on, spaces, panes)` (the space that shows a checkout) |
| `adoption.js` | new (contract of `desktop-adopt-phone-spaces`) | `LABELS` (`space` `herdr.space`, `tab` `herdr.tab`, `spaceName` `herdr.space.name`, `tabName` `herdr.tab.name`, `parent` `herdr.space.parent`, `fresh` `herdr.fresh`), `newAdoptionId(now, random)` → `m<base36 ms><4 random>` (never `adopt:`), `adoptionLabels({ space, tab?, spaceName?, tabName?, parent?, fresh? })` → label map (never `herdr.placed`; `fresh` = who made it, e.g. `"phone"`, written as `herdr.fresh`), `isFresh(labels)` (non-empty `herdr.fresh`), `freshSpaces(terminals)` → `{ [space key]: address[] }` (space key = `herdr.space`, prefixed `<machine>/` for a terminal whose `machine` is set, as the app shows ids), `seenFresh(fresh, activeSpace)` → the addresses whose mark to clear once that space is shown, or `[]`; added by `desktop-adopt-phone-spaces` task 4.1: `adoptionNesting(meta, spaces, terminals)`, `pendingSpaces(layout, terminals)` |
| `fr.js` | resume/model.js (search) | `searchArgs`, `refreshArgs`, `allArgs`, `parseSessions`, `parseTotal`, `facets`, `accountLabel`, `shortDirectories`, `turns`, `terms`, `hits`, `ago`, → `mergeMachines([{ machine, sessions, total }], { query })` → `{ sessions, total }`, each session tagged `machine` (D10b), → `sessionKey(machine, id)` |
| `resume.js` | resume/model.js (plan), fork/model.js `parseModes` | `sessionsFile(stateDir)`, `parseModes`, `runningTerminal(id, terminals, { machine })` (→ `machine` option: only terminals of that machine match; absent = this computer), `plan(session, { terminals, modes, folderExists, home, machine })` (→ `machine` passed through to `runningTerminal`; `home` and `modes` are that machine's; `folderExists` stays synchronous, so callers check a remote folder first) |
| `fork.js` | fork/model.js | `sessionId`, `configDir`, `accountEnv`, `sessionFolder`, `forkArgv`, `resumeArgv`, `forkName`, `parseRequest`, `parseCommand`, `inheritedEnv` |
| `tools.js` | new (ez lookup in new-space, ez-worktree, ez-jobs) | `TOOLS`, `detect({ exec, home, on }, tool)`, `makeTools({ exec, home, now })` → `{ get(tool, on), invalidate(tool, on) }`, `parseVersion`, `compareVersions`, → `machineEnvArgs()` / `parseMachineEnv(stdout)` → `{ home, stateDir }` (a machine's `$HOME` and `<state>` folder, D10) |

Duplicates disappear: `parseModes` (fork, resume), `tilde`/`ago`
(peek, resume, new-space keep one each where the semantics differ, named
apart), `doc.js` copies.

### D6. `herdr.*` documents and their schemas

Defined in the new `docs/documents.md`, written like `docs/labels.md`:
what it's for, schema, writers, readers, missing data. Spec
`agent-model/data-conventions` has the normative shapes.

- `herdr.space-meta`: the schema already used by `ofir.space-meta`
  (`v`, `spaces[id].{parent, root, folder, skip, minimized, group, links}`,
  `groups[]`). Writers: desktop mods and `herdr-link --space` only.
- `herdr.pull-requests`: the current poller output (`v`, `lease`,
  `polled_at`, `rate`, `error`, `repos[slug].{open, merged, error}`); the PR
  field table moves from `mods/pull-requests/README.md` into the doc. Writer:
  the lease holder. Who polls (desktop or host) is `mobile-host-data`'s call;
  the lease makes either safe.

Rules for every shared doc: `v` integer; writers keep unknown fields;
writers refuse a higher `v`; readers drop malformed entries, not the doc;
values stay under 900000 bytes; compare-and-set with 3 tries
(`hc-doc.update`).

### D7. Labels

`docs/labels.md` gains: `herdr.link.<token>` (replaces `ofir.link.*`),
`herdr.watch` (replaces the desktop-only shared value `notify.watched`, so the
phone and host can see which terminals are watched), `herdr.fresh` (the
"new, not viewed yet" mark on a space's first terminal that another client
made; contract and clearing rule in `desktop-adopt-phone-spaces` D7), and a section listing the
agent labels other clients read (`claude.transcript`, `claude.cwd`,
`claude.started`, `claude.forked_from`, `notify.done`, `notify.cmd`,
`codediff.left`, `codediff.total`), which keep their names: they're facts
reported by hooks and tools, not Herdr state.

### D8. Fork lineage stays a file

`claude-forks.tsv` is appended by `hooks/herdr-transcript.sh` at session
start. A doc was considered and rejected: the hook would need JSON
compare-and-set from shell at every SessionStart (core may be unreachable
there), the history grows without bound against the 1 MiB doc limit, and
`claude.forked_from` already carries the live parent on the terminal. The
file is documented in `docs/documents.md` ("State files") with its columns,
and `lineage.js` is the one parser. Readers on another machine (the phone)
go through the host (`mobile-host-data`).

### D9. Migration from `ofir.*`

- **Space meta**: `docs.migrate(doc, "spaceMeta")` runs once in each writer
  mod before its first write: `get(herdr)`; if version 0 and `get(legacy)`
  has a value, `set(herdr, legacyValue, 0)`; a conflict means another window
  made it ("exists"). Read-only clients use `docs.pick` and never migrate.
- **Pull requests**: no copy (it's a cache). The poller writes only
  `herdr.pull-requests`; readers `pick` and fall back to `ofir.pull-requests`
  until the first poll lands. The old lease in the legacy doc is ignored.
- **Links**: readers merge `ofir.link.*` and `herdr.link.*` (herdr wins);
  `bin/ofir-link` becomes `bin/herdr-link`, with `ofir-link` a one-line
  wrapper kept for scripts that call it.
- **Watched**: on first start, the notify mod writes `herdr.watch=1` for each
  terminal in its old `notify.watched` shared value, then reads only labels.
- **Nothing is deleted.** `ofir.*` docs stay frozen. A mod still on the old
  code after the switch would write `ofir.space-meta` changes that nobody reads
  any more; switching all writer mods in one dotfiles commit avoids it. Legacy
  reading is removed in a later change once no `ofir.*` doc is live.

### D10. ez and fr

`TOOLS = { ez: { min: "1.0.0", features: [...] }, fr: { min: "2.17.0", features: [...] } }`.
`detect` runs `<tool> --version` (via `exec`, with `{ on }` for another
machine), then `~/.cargo/bin/<tool> --version`, and parses `<name> X.Y.Z`.
Exit 127 or a throw from `exec` → next candidate; none → `missing`;
unparsable version → `broken`; below min → `too-old`. `makeTools` caches per
`(machine, tool)`, re-probes a non-available result after 5 minutes, and
`invalidate` is called by a caller whose tool call failed to start.
Result: `{ tool, state, path, version, minimum, hint }`; `hint` is the
user-facing one-liner ("Install ez to create spaces from projects: …").
Callers then pass `path` to `exec`, never a bare name. Who runs detection
for the phone (host, at pairing and on demand) is `mobile-host-data`'s call.

**Remote machines.** `~/.cargo/bin` means that machine's home, and `exec`
with `{ on }` passes argv without a shell, so `~` never expands there. For a
machine other than this computer, `detect` first learns its home: `home` may
be a string (this computer) or a function `(on) => home | undefined`; when it
gives nothing, `detect` runs `machineEnvArgs()` (`sh -c 'printf "%s\n%s"
"$HOME" "$XDG_STATE_HOME"'`, a fixed argv) on that machine and reads it with
`parseMachineEnv`, which also gives the machine's `<state>` folder
(`$XDG_STATE_HOME`, else `<home>/.local/state`). `makeTools` caches that per
machine with the tool results. The same pair tells callers where that
machine's `claude-sessions.tsv` and `claude-forks.tsv` are.

### D10b. fr and resume across machines

fr and its session data (`~/.claude/projects`, other agents' stores,
`claude-sessions.tsv`) exist per machine. The package stays pure: it never
fans out itself. Callers run `searchArgs` on each machine (through their
exec with `{ on }`), parse each answer with `parseSessions`/`parseTotal`, and
combine them with `mergeMachines`:
- every session gets `machine` (the caller's machine name; this computer's
  own name for local results), and `sessionKey(machine, id)` is the key for
  caches and routes, because two machines can hold the same id after a copy;
- with query text, results keep each machine's fr rank and are interleaved
  by rank position (first of each machine, then second, …), ties broken by
  time; with no query text, newest first;
- `total` is the sum; a machine that has not answered is simply absent, so a
  caller can merge partial results and merge again when it answers.

`resume.plan` is planned for the machine the chat lives on: its terminals
(`machine` option), its `claude-sessions.tsv` modes, its home. A chat never
resumes on another machine, because its transcript and resume command belong
there.

ez and fr are "declared" by: `TOOLS`, a section in `defaults/AGENTS.md`
("Tools Herdr's agent features use"), and `mobile-web/README.md` host
requirements. The app binary doesn't check them.

### D11. Switching the dotfiles mods and open work

1. The package is seeded from dotfiles master at a recorded commit; each
   module's tests move with it and must pass unchanged before any rename.
2. In dotfiles, one commit vendors the package into tree-sidebar,
   pull-requests, notify, resume, fork, new-space, ez-worktree, tab-status
   and replaces imports of the moved local files; the local files and their
   tests are deleted, the byte-identity tests for `doc.js` go away.
3. A second commit switches names (`herdr.*` docs, `herdr.link.*`,
   `herdr.watch`) and runs the migrations.
4. The open dotfiles OpenSpec changes (`herdr-app-new-space-popup`,
   `herdr-app-fork-chats`, `herdr-app-sidebar-groups`) get a note that their
   model code now lives in `@herdr/agent-model`; later model edits are made in
   herdr-app and re-vendored. Their code is already on master, so no worktree
   rebase is needed; the `test-for-ez` worktree rebases if it touches a
   moved file.

### D12. Approval gate

Task 0.1 asks Can about:
- the `shared/` JavaScript package in herdr-app, including the GitHub poller
  modules (`pr-poller`, `github`, `pr-budget`) so the phone's host can run the
  same poll cycle as a fallback poller under the `herdr.pull-requests` lease
  while no desktop holds it (decided by the user; this is no longer open);
- the `herdr.*` document and label names in herdr-app docs (`herdr.space-meta`,
  `herdr.pull-requests`, `herdr.link.*`, `herdr.watch`, `herdr.fresh`);
- listing ez and fr in `defaults/AGENTS.md`. Done when his answer is recorded in proposal.md under
Impact. If he declines, the same paths and names land on the fork
(`ofirgall/herdr-app`) only; the sibling changes are unaffected because they
depend on paths in this checkout, not on upstream.

## Interfaces for the sibling changes

- **Import**: `@herdr/agent-model/<module>.js` (PWA, host); module names in D5.
- **Docs**: `herdr.space-meta`, `herdr.pull-requests`, with `ofir.*` read
  fallback through `docs.pick`; schemas in `docs/documents.md`.
- **Labels**: `herdr.link.<token>`, `herdr.watch`, `herdr.fresh`, plus the
  documented agent labels; `herdr.seen`/`herdr.pinned` unchanged.
- **Files**: `claude-forks.tsv`, `claude-sessions.tsv` under
  `<state>/herdr-app/` of each machine, parsed by `lineage.js` and
  `resume.js`; a machine's `<state>` from `tools.parseMachineEnv` (D10).
- **Tools**: `tools.makeTools(...).get(tool, machine)` result shape (D10),
  per machine, remote homes included.
- **fr across machines**: `fr.mergeMachines`, `fr.sessionKey`, and
  `resume.plan(..., { machine })` (D10b).
- **Phone writes**: never `herdr.space-meta`; the phone app writes only the
  `herdr.seen` and `herdr.pinned` labels. `herdr.fresh` is set only by the
  host's actions and cleared only by the desktop mod that shows the mark
  (`desktop-adopt-phone-spaces` D7). `herdr.watch` is written by the
  desktop notify mod and by the host's watch route (`mobile-host-data`),
  which also writes the shell hook's sentinel file (`notify.sentinel`).
- **Adoption labels**: names and id rule in `adoption.js`; the contract is
  `desktop-adopt-phone-spaces` (written into `docs/labels.md` there).
- **Who consumes what**: `mobile-host-data` (#2) imports `peek`, `reader`,
  `subagents`, `shells`, `lineage`, `ez`, `new-space`, `fr`, `resume`, `fork`,
  `notify`, `tools`, `worktrees`, `adoption`, `pr-poller`, `github`,
  `pr-budget`, `pull-requests`, `docs`;
  `desktop-adopt-phone-spaces` (#3) adds to `adoption.js`, uses
  `worktrees.spaceOf`, and its tree-sidebar wiring uses `adoption.freshSpaces`
  / `seenFresh`; `mobile-feature-parity` (#4) imports `docs`,
  `space-meta`, `space-tree`, `links`, `status`, `timing`, `pull-requests`,
  `pr-peek`, `lineage`, `new-space`, `fr`, `fork`, `notify`, `adoption`.

## Risks / Trade-offs

- [Vendored copies drift] → per-copy manifest test in the mod repo, `check`
  command in herdr-app; vendoring is one command.
- [A stale mod writes `ofir.space-meta` after migration] → switch all writer
  mods in one commit; legacy doc is never deleted, so changes can be copied
  over by hand if it happens.
- [TypeScript 7 can't emit declarations from JSDoc] → pin a TypeScript 5.x in
  the package's own devDependencies for `types` only.
- [Moving code changes behavior] → tests move first and pass unchanged;
  renames and new parameters come in later tasks.
- [bun vs vitest] → package tests run under bun like today's mod tests;
  the web suites only import the package, they don't run its tests.
- [Interface churn while siblings build on it] → module names and the D5
  exports are the contract; additions only, per semver.

## Migration Plan

1. Land the package and docs in herdr-app (no user-visible change).
2. Vendor into the dotfiles mods (no behavior change), then switch names
   (migration runs on first start, creates `herdr.space-meta`).
3. Siblings consume the package.
Rollback: revert the dotfiles switch commit; old mods read `ofir.*`, which
was never touched. Space-meta edits made after the switch would need copying
back by hand (`hc` doc get/set).

## Open Questions

- Whether to raise the app-served `@herdr/agent-model` specifier (D3) with Can
  once the vendored setup has been used for a while.
- When to drop legacy `ofir.*` reading (after no `ofir.*` doc changes for a
  release cycle).
