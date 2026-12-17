# Tasks

## 0. Agreement

- [x] 0.1 Ask Can (design D12) whether herdr-app can hold the `shared/agent-model/` JavaScript package (including the GitHub poller modules `pr-poller`, `github` and `pr-budget`, which the phone's host runs as a fallback poller under the `herdr.pull-requests` lease when no desktop holds it), name the `herdr.space-meta` / `herdr.pull-requests` documents and the `herdr.link.*` / `herdr.watch` / `herdr.fresh` labels in its docs, and list ez and fr in `defaults/AGENTS.md`. Done when his answer is recorded in this change's proposal.md under Impact; if he says no, record that the change lands on the fork (`ofirgall/herdr-app`) only and go on with the same paths and names.

## 1. Package scaffolding (spec: agent-model/shared-package)

- [x] 1.1 Create `shared/agent-model/` with `package.json` (`@herdr/agent-model`, 1.0.0, `type: module`, private, `exports` for `./*.js` with `types/*.d.ts`), `README.md` (purity rules, module map, vendoring) and an empty `test/`. Verify `bun test shared/agent-model` runs (no tests yet) and the files are present.
- [x] 1.2 Add `typescript` as the package's dev dependency, a `jsconfig`/`tsconfig` with `allowJs`, `checkJs`, `declaration`, `emitDeclarationOnly`, `outDir: types`, and scripts `types` and `types:check` (regenerate to a temp dir and diff). Verify both scripts run on a one-function placeholder module, and `types:check` fails after editing its JSDoc without regenerating; pin TypeScript 5.x here if TS 7 can't emit from JS (design risk).
- [x] 1.3 Add `just model-test` (bun tests + `types:check` + `checkJs`) and call it from `just test` and CI. Verify `just test` runs the package suite and a deliberately failing test fails CI locally (`just test` exit code).

## 2. Move the modules with their tests (spec: agent-model/shared-package)

Each task copies the dotfiles master files (record the commit in the README), keeps names and behavior, moves the tests with them (bun tests, imports rewritten to the package path), adds JSDoc on exports and regenerates `types/`. Verify each with `just model-test` passing and the moved tests unchanged apart from import paths.

- [x] 2.1 `hc-doc.js` from `tree-sidebar/doc.js` with `test/doc.test.js`. Verify as above.
- [x] 2.2 `space-meta.js` from `worktree-spaces.js` (meta functions), `groups.js`, `links.js` `spaceLinks`, plus new `skipSet`, `minimizedSet`, `withSpaceFlag` (taken from tree-sidebar main.js behavior), and `status.js` with `statusSummary`, `URGENCY`, `mostUrgent` (needed by `withGroupHeaders`). Verify as above, plus new tests for `skipSet`/`minimizedSet`/`withSpaceFlag` and for keeping unknown fields on every `with*` writer.
- [x] 2.3 `space-tree.js` (`nestSpaces` from `tree.js`) with the `nestSpaces` cases from `tree.test.js`. Verify as above.
- [x] 2.4 `lineage.js`, `timing.js`, `peek.js` with their tests, plus the new pure `relocatedTranscript(path, siblings)` in `peek.js` (design D5). Verify as above, plus tests for the newest same-named sibling winning and no sibling → null.
- [x] 2.5 `subagents.js` (from `claude.js`), `shells.js`, `reader.js` with their tests and the `test/fixtures` they read (including `real-transcripts.test.js` fixtures). Verify as above.
- [x] 2.6 `pull-requests.js` (`pr-tokens.js` without the color functions, `lease.js`, poller `fit`/`MAX_DOC_BYTES`) and `pr-peek.js` with tests. Verify as above.
- [x] 2.6b `pr-poller.js` (`poller.js` `makePoller`, `pollIntervalMs` and constants, plus `repos.js`), `github.js` and `pr-budget.js` (`budget.js`) with their tests; the poller writes `DOCS.pullRequests.name` instead of its own `DOC_NAME` (the rename lands with 3.1). Verify as above, plus a test that `makePoller` with a fake `exec`, `doc` and `now` runs one cycle and touches nothing else.
- [x] 2.7 `ez.js` (ez args and parsers from `new-space/model.js`, pure part of `ez-jobs.js`) and `new-space.js` (the rest of `new-space/model.js`) with tests, then add the `onCreate` option to `sessionNewArgs` and `plan` (design D5). Verify as above, plus tests: the default output is unchanged, and `onCreate: "none"` gives `--on-create none` and no `EZ_HERDR_BACKEND` env.
- [x] 2.7b `worktrees.js` from the pure parts of `ez-worktree/main.js` (`git worktree list --porcelain` parsing, last-commit args, `place`, `spaceOf`) with new bun tests: main checkout first, detached head, locked, and `spaceOf` matching a space by its first terminal's folder and by its own folder. Verify as above.
- [x] 2.8 `fr.js` and `resume.js` (from `resume/model.js`; one `parseModes` replacing the fork copy) and `fork.js` (from `fork/model.js`, importing `parseModes` from `resume.js`) with tests. Verify as above, with both old `parseModes` test sets passing against the single function.
- [x] 2.8b Make fr and resume machine-aware (design D10b): `fr.mergeMachines` and `fr.sessionKey`, and the optional `machine` argument of `resume.runningTerminal`/`plan`. Verify with bun tests: merged sessions carry `machine`; with a query, results interleave by per-machine rank; without one, newest first; a machine that has not answered is left out and merging again adds it; the same id on two machines gives two keys; `runningTerminal` ignores a terminal on another machine with the same transcript name; calls without `machine` behave as before (the moved tests still pass).
- [x] 2.9 Check every module against the purity rule: a test that scans the package's `*.js` imports and fails on anything but `./<module>.js` (no `herdr`, `gpui-kit`, `fs`, `node:`), and a test that imports every module with no globals beyond ES2022. Verify the scan fails when a module imports `"herdr"`.

## 3. Conventions: documents and labels (spec: agent-model/data-conventions)

- [x] 3.1 `docs.js`: `DOCS` (names and legacy names), `pick(current, legacy)`, `canWrite(value, knownV)`, `migrate(doc, key)` with create-only set and conflict-as-done. Verify with bun tests using a fake doc: herdr written → herdr; never written + legacy → legacy; neither → none; migrate copies once, a concurrent create yields `"exists"`, a `v: 2` doc refuses writes.
- [x] 3.2 `links.js`: `isWebUrl`, `agentLinks` reading `herdr.link.*` and `ofir.link.*` (herdr wins), with the existing links tests plus new legacy/precedence/`javascript:` cases. Verify as in 2.x.
- [x] 3.3 `notify.js` (`WATCH_LABEL`, `isWatched`, `DONE`, `CMD`, `stateDir`, `sentinel`, `parseDone`, `titleFor`, `body`) and `status.js` `inboxGroup`/`isPinned`/`reviewProgress` following `docs/labels.md`. Verify with bun tests for each labels.md rule (blocked → needs you, `turn > herdr.seen` → done, missing `herdr.seen` → caller's fallback) and the watch label.
- [x] 3.4 Write `docs/documents.md`: shared-doc rules (`v`, keep unknown fields, size, compare-and-set), `herdr.space-meta` and `herdr.pull-requests` (schema, writers, readers, missing data, legacy names; PR field table moved from the dotfiles pull-requests README), and "State files" (`claude-forks.tsv`, `claude-sessions.tsv`, `fork-requests/`). Verify every field in the spec scenarios appears in the doc and the examples parse with `space-meta.js`/`pull-requests.js` (a bun test that loads the JSON examples from the doc).
- [x] 3.5 Extend `docs/labels.md` with `herdr.link.<token>`, `herdr.watch`, `herdr.fresh` (pointing to the adoption section `desktop-adopt-phone-spaces` writes), and the agent labels section (`claude.*`, `notify.*`, `codediff.*`). Verify by review against the data-conventions spec and that `scripts/docs.test.ts` still passes.

- [x] 3.6 `adoption.js`: `LABELS` (including `fresh`), `newAdoptionId(now, random)`, `adoptionLabels(...)` (with the optional `fresh`), `isFresh`, `freshSpaces` and `seenFresh` (design D5), the contract of `desktop-adopt-phone-spaces` (its D7 for the fresh mark); that change's task 4.1 adds `adoptionNesting` and `pendingSpaces` to this module. Verify with bun tests: ids never start with `adopt:`, two ids minted in one millisecond differ, empty optional names are left out, `herdr.placed` is never in the map, `fresh: "phone"` gives `herdr.fresh=phone`, an empty `herdr.fresh` is not fresh, `freshSpaces` keys a remote terminal's space as `<machine>/<id>`, and `seenFresh` returns that space's addresses only when it is the active one.

## 4. ez and fr (spec: agent-model/external-tools)

- [x] 4.1 `tools.js`: `TOOLS` (ez 1.0.0, fr 2.17.0, features), `parseVersion`, `compareVersions`, `detect` (PATH, then `~/.cargo/bin`, `{ on }` for a machine; states available/missing/too-old/broken with `hint`). Verify with bun tests on a fake exec: cargo-only install, exit 127 everywhere, `fr 2.9.0`, garbage version, remote machine passed through as `on`.
- [x] 4.2 `makeTools`: per-machine cache, 5-minute re-probe of non-available results, `invalidate`. Verify with bun tests using a fake clock: no re-probe before 5 minutes, re-probe after, invalidate forces it, two machines cached apart.
- [x] 4.2b Remote homes (design D10): `machineEnvArgs`/`parseMachineEnv`, `home` as a string or `(on) => home`, and `detect` resolving `~/.cargo/bin/<tool>` against the remote machine's home (learned once per machine through `exec` with `{ on }`). Verify with bun tests on a fake exec: the cargo candidate on `vps` is `/home/me/.cargo/bin/fr` from that machine's `$HOME`, never this computer's; an unset `XDG_STATE_HOME` gives `<home>/.local/state`; the env probe runs once per machine.
- [x] 4.3 Make the ez and fr parsers (`parseRepos`, `parseWorkspace`, `parseBranches`, `parseJobs`, `parseSessions`, `parseTotal`) return an empty result plus error text instead of throwing. Verify with bun tests feeding unknown fields and non-JSON lines.
- [x] 4.4 Add "Tools Herdr's agent features use" to `defaults/AGENTS.md` (ez, fr, minimum versions, what each enables, install hint, the package and `docs/documents.md`), and ez/fr to the host requirements in `mobile-web/README.md`. Verify `cargo test` (the AGENTS.md test) passes and the minimums match `TOOLS` (a bun test that reads both).

## 5. Consumers can use it (spec: agent-model/shared-package)

- [x] 5.1 `scripts/agent-model.ts` `vendor <mod-dir>`: replace `<mod-dir>/agent-model/` with the package `*.js`, `agent-model.json` (version, source commit, sha256 per file) and `manifest.test.js`. Verify with a bun test in `scripts/` on a temp mod folder: files and manifest written, other mod files untouched, a stale extra file removed.
- [x] 5.2 `check <mod-dir>...` and the vendored `manifest.test.js`. Verify an edited vendored file makes both fail naming the file, and a fresh copy passes `bun test <mod-dir>/agent-model`.
- [x] 5.3 Load a vendored copy in the real mod runtime: a scratch mod in `HERDR_APP_HOME`-isolated home whose `main.js` imports every vendored module. Verify `herdr-app check` on it reports no resolution errors (never run a bare app on the real home).
- [x] 5.4 Add `"@herdr/agent-model": "file:../../shared/agent-model"` to `mobile-web/app` and `mobile-web/host`, update lockfiles, add `server.fs.allow` for `../../shared` in the app's Vite config. Verify `npm ci`, `npm test`, `npm run build` (app) and `npm run typecheck` (host) pass with a one-line import of `space-meta.js` in a test of each, and that a wrong argument type is reported by `tsc`.

## 6. Switch the user's dotfiles mods (in ~/dotfiles, design D11)

- [x] 6.1 Vendor the package into tree-sidebar, pull-requests, notify, resume, fork, new-space, ez-worktree and tab-status; replace imports of moved files; delete the moved local files, their tests and the `doc-sync`-style copy tests. No name changes yet. Verify `bun test` in every mod passes and, in the sandbox or an isolated home, the sidebar, PR panel, resume, fork and new-space popups behave as before.
- [x] 6.2 Switch names: writers call `docs.migrate` before their first space-meta write and use `herdr.space-meta`; the poller writes `herdr.pull-requests`; readers use `docs.pick`; links read through `agentLinks`. Verify on an isolated core seeded with `ofir.space-meta`: the first start creates `herdr.space-meta` with the same value, two windows starting together write it once, and groups/nesting/links show unchanged.
- [x] 6.3 Rename `bin/ofir-link` to `bin/herdr-link` writing `herdr.link.*` and `herdr.space-meta`, keep `ofir-link` as a wrapper; the notify mod writes `herdr.watch` (migrating its `notify.watched` shared value once) and reads watches from labels. Verify a link set with `ofir-link` shows in the sidebar as before, and watching a terminal sets `herdr.watch=1` (`hc get` shows the label).
- [x] 6.4 Add ez/fr detection through `tools.js` to new-space, ez-worktree, the ez-jobs part of tree-sidebar and resume, replacing their local PATH-then-cargo lookups. Verify with `PATH` lacking ez in an isolated home: the new-space popup shows the "needs ez" hint once and spaces/agents still work; restoring ez brings the features back within 5 minutes.
- [x] 6.5 Add a note to the open dotfiles OpenSpec changes (`herdr-app-new-space-popup`, `herdr-app-fork-chats`, `herdr-app-sidebar-groups`) that their model code now lives in `@herdr/agent-model` and is changed in herdr-app then re-vendored. Verify `openspec validate` passes in ~/dotfiles for those changes.

## 7. Integration check

- [ ] 7.1 End to end on one isolated core: desktop mods running the vendored package and a vitest in `mobile-web/app` reading the same `herdr.space-meta`, `herdr.pull-requests` and labels through the package produce the same groups, nesting, PR-per-branch and links. Verify by a scripted comparison of both outputs on the same snapshot.

## Workflow follow-up

- Raise the app-served `@herdr/agent-model` specifier (design D3) with Can after the vendored setup has been used for a while.
- Archive the change once the sibling changes no longer need edits to its specs.
