# Design

## Context

See proposal.md for why. Today's PWA (`mobile-web/app`, Preact + signals, hash routes, vitest + jsdom):

- `core/machines.ts` `MachineSession` keeps per machine: status, terminal records (`EventLines`), the `herdr-app` layout (`readLayout`, re-read on doc events, remotes read with `on` and qualified as `mb-air/<id>`), and inbox rows (`agentRows` + `SeenWriter`). `MachineManager` holds the sessions.
- `core/labels.ts` `groupOf` / `agentRows` / `compareRows` define the inbox; `core/layout.ts` parses spaces → tabs → terminals and web panes; `core/agents.ts` `startAgent` already labels `herdr.space`/`herdr.tab` for desktop adoption.
- `ui/`: `App.tsx` switches screens on `route.ts`'s `Route`; `components.tsx` has `Icon`, `StatusMark`, `TabBar` (4 items), a minimal `Sheet`; `hooks.ts` has `longPress`, `useNow`, `useSubscription`; `screens/Spaces.tsx` is a flat card list with a find box; `screens/Agents.tsx` is the inbox; `styles.css` (338 lines) holds GitHub-dark tokens.
- `host/api.ts` `HostApi` talks to the host (pairing, push prefs, web panes). `demo/fake-core.ts` and `demo/host.ts` drive demo mode (`VITE_DEMO=1`).

Sibling changes are being planned in parallel; their current proposals/designs were read and the assumptions below follow them. Where they differ later, D2–D4 are the reconciliation points.

## Goals / Non-Goals

**Goals:**
- One pure, tested function builds the Spaces tree from all inputs, so the UI is thin and Sonnet-sized tasks can test logic without a DOM.
- Everything read from the core works without the host; host data only adds.
- The phone never writes the layout doc, space-meta or the PR doc (enforced by a test that fails on any `doc.set` call).
- Each phase ships a usable app; the tab bar and routes are stable from phase 1.

**Non-Goals:**
- Persisting the last seen state across a cold start while offline (the in-memory last state, already kept while reconnecting, is shown with its age; a cold offline start shows today's connecting state).
- Computer-layout actions (rename/close space or tab, move a tab, send back, auto-rename reset, remove worktree): no sibling provides them. The UI is built only as a capability check that hides them (D3).
- Diff/Changes view, PR pushes, ez session notes, fork as a split, editing the PC's groups or minimized state (brief decisions).
- Host code. Push sending for new kinds and all `/api/*` routes are `mobile-host-data`.

## Decisions

### D1. Amendments to ux-spec.md (the brief wins)
- Group New/Rename/Delete, Move to group, Minimize/Restore of spaces and groups: **phone-only** overrides (D7). The UX spec's "on the computer" labels are dropped; open questions 1 and 2 are closed that way.
- Fork: **tab only**; the fork sheet has no "Split beside it" (open question 7).
- Diff view (q4), PR pushes (q5), ez notes (q6): out.
- Done is green `#3fb97f` everywhere; cyan `#58cbe1` only for the Inbox "Done" heading (q3).
- Hide agent text blanks sheet and search text too (q8).
- Space `+`: prefilled New agent form with one confirm tap (q9).
- Pull to refresh on PRs re-reads the doc only; the host is a fallback poller (#2), not on demand.
- No "Open on the computer in the background" switch, and no other background/foreground choice anywhere (New space step 3, New worktree, Resume): adoption never changes the desktop's selected space, tab or keyboard focus, and the desktop marks a phone-made space new until it is viewed there (#3 D7).
- Past chats cover every machine (D16); "Resume on…" picks another folder on the machine where the chat lives, because its transcript and resume command are there (#2 D3b).
- Rename, close, move a tab, send back, auto-rename reset and remove worktree stay hidden until a change adds them to the host (proposal: Out of scope / follow-ups).
- "Not polling" threshold: the doc's last check older than 15 min.

### D2. Interfaces from shared-agent-model (#1)
Reconciled on 2026-12-17 with #1 design D5, which is authoritative for module and export names.
- Package `@herdr/agent-model` at `shared/agent-model/`, added to `mobile-web/app/package.json` as `"file:../../shared/agent-model"` (by #1 task 5.4). Imports by module path: `@herdr/agent-model/<module>.js`, typed via generated `.d.ts`.
- What this change calls, by module (dotfiles name → #1 export where they differ):
  - `docs`: `DOCS.spaceMeta` / `DOCS.pullRequests` (`{name, legacy}`), `pick(current, legacy)` → `{value, source}` (read `herdr.*`, else `ofir.*` while `herdr.*` was never written).
  - `space-meta`: `metaSpaces`, `parentsOf`, `minimizedSet`, `skipSet`, `spaceLinks`, `groupsOf`, `groupOf` (imported as `metaGroupOf`, since `core/labels.ts` has its own `groupOf`), `orderByGroups`, `withGroupHeaders`, `rootOf`, `familyOf`.
  - `space-tree`: `nestSpaces(items, {idOf, gitOf, parentOf})`.
  - `links`: `agentLinks(labels)` (`herdr.link.*` + `ofir.link.*`), `isWebUrl`.
  - `status`: `statusSummary`, `mostUrgent`, `URGENCY`, `inboxGroup`, `isPinned`, `DONE_COLOR`; review progress is `reviewProgress(labels)` (cards-model.js `reviewProgress`, added to #1 for this change).
  - `timing`: `formatElapsed`, `formatAgo`, `rowTiming`.
  - `pull-requests`: `prsByBranch`, `prTokens` (glyph order), `agentPrBranch`, `branchAgents`. `pr-peek`: card fields as today, with `ticketBase` passed in.
  - `lineage`: `linkLabel`, `isRunning` (the lineage itself arrives from the host).
  - `new-space`: `branchError`, `validBranch`, `suggestBranch`, `typedPath`, `rank`, `fuzzy`; tile rules arrive as the host's `tiles` (built by `tiles`).
  - `fr`: `facets`, `accountLabel`, `shortDirectories`, `terms`, `hits`, `ago`, `mergeMachines` (merges per-machine answers as they arrive, D16), `sessionKey`. Dotfiles `frQuery` is not needed: the host builds fr's argv (`searchArgs`), and the hint line's keywords are UI text. Dotfiles `AGENT_COLOR`/`AGENT_ICON` are view code that #1 leaves out; `src/ui/theme.ts` holds the ux-spec 8.1 values.
  - `fork`: `forkName` (fork sheet's name preview).
  - `notify`: `WATCH_LABEL`, `isWatched`, `parseDone`, `titleFor`, `body` (Inbox rows for watched commands; `titleFor` and the `herdr.watch` rules added to #1 for this and #2).
  - `adoption`: `LABELS`, `newAdoptionId`, `adoptionLabels` (the phone's own `startAgent`, D4), `isFresh` (the "new" mark, D4) and `pendingSpaces` (added by #3 task 4.1).
  - `tools`: not called by the phone. Missing-tool reasons come from the host snapshot's `tools[tool].reason` (= #1's `hint`).
- Watched mark: label `herdr.watch=1`, read by the phone; written only by the host's watch route (D3) and the desktop notify mod, never by the phone.
- If a needed function is still missing when a task starts, the task adds a phone-local helper under `src/model/` with a `// TODO(agent-model)` and a test, never a copy of a whole module, and records it here.

### D3. Interfaces from mobile-host-data (#2)
Reconciled on 2026-12-17 with #2 design D3/D7, which is authoritative for routes, events and shapes.
- Stream and snapshot: `GET /api/data/snapshot`, `GET /api/data/events` (SSE framing over `fetch` with Bearer; first event `snapshot`; events `agent`, `agent-gone`, `place`, `jobs`, `job-done`, `job-failed`, `create`, `watches`, `tools`, `pr-poller`; every reconnect begins with a snapshot). Snapshot fields: `seq`, `machine`, `actions`, `tools`, `machineTools` (`{"<machine>": {reachable, fr}}`: which machines Past chats can search, D16), `agents`, `places`, `jobs`, `creates` (with `space`), `watches`, `prPoller`.
- Reads: `GET /api/agents/:machine/:address/peek`, `GET /api/places`, `GET /api/projects`, `GET /api/projects/branches`, `GET /api/worktrees?machine=&folder=` (Open worktree: `{repo, worktrees: [{path, branch, main, locked, lastCommitAt, space}], more}`), `GET /api/new-space/options`, `GET /api/chats?machine=&q=&agent=&account=&offset=` (one machine per request: `{machine, sessions, total, facets}`, each session with `machine`; 503 `unavailable: "fr"` or `"machine"` for that machine), `GET /api/chats/:machine/:id?q=&agent=&account=&offset=` (chat preview: `{machine, id, title, agent, account, directory, at, turns: [{role: "user" | "agent" | "other", text}], truncated}`).
- Actions (each with `requestId`): `POST /api/actions/new-space` (`{machine, folder, tile, task?, branch?, name?, tab?, parent?}` → `{terminal, space}` | `{focus}` | `{creating}`), `POST /api/actions/agent` (→ `{terminal, space}`), `POST /api/actions/fork` (→ `{terminal, session, space}`), `POST /api/actions/resume` (`{machine, id, folder?}` → `{machine, terminal, space}` | `{machine, focus}`), `POST /api/notify/watch` / `DELETE /api/notify/watch/:machine/:address`; push prefs `commandDone` and `ezJobs`.
- Capabilities: `snapshot.actions` lists the action routes the host serves (`new-space`, `agent`, `fork`, `resume`, `watch`). `useFeature("actions.<name>")` is available only when the name is listed and its tool is `ok`. Names nobody serves yet (`rename`, `close`, `move-tab`, `worktree-remove`) are never listed, so those items stay hidden (proposal: Out of scope).
- Tools: `snapshot.tools[ez|fr|gh|git]` = `{ok, state, reason, version?, minimum?}`; D11 reason strings use `state` (`missing` → "fr is not installed on <m>", `too-old` → the host's `reason`).
- Push tap URLs: command finished `#/t/<m>/<address>`, worktree ready `#/space/<m>/<space>` (pending until adopted; Spaces when unknown), worktree failed `#/` (Inbox).
- #2 adds the typed `HostApi` methods in `app/src/host/api.ts` (#2 task 5.8). This change adds the stream consumer and store (`src/host/data.ts`) and the UI. If #2 lands without the methods, task 2.4 adds them matching the routes above.
- 404 / 401 / unreachable on any route = that feature is unavailable (absent with a reason), never an error page.
- Host machine names are the names the phone knows (`machine` field = stored machine name or `on` name); keys `"<machine>/<address>"` and `"<machine>|<folder>"` are joined with the phone's rows by that rule.

**Check (task 0.3, 2026-12-17):** the routes and events are verified by mobile-host-data's end-to-end walkthrough (`mobile-web/host/test/e2e/data-walkthrough.test.ts`) and typed in `mobile-web/app/src/host/api.ts` (task 5.8 of #2). The `create` fact is `{id, branch, repo, space, state: creating|ready|failed, name, terminal?, error?, log?}`, and its removal is `{key, gone: true}`. Answers that start a terminal carry `space`.

**As built (batch C, 2026-12-17):** reconnect backoff is `openEvents`' own (only `documentVisibility` is reused); `useFeature("actions.resume")` also requires fr on the machine, other actions have no tool dependency; ez jobs with no matching create also show as creating rows; the store stamps `failedAt` when it first sees a failed create; host facts drop after 60 s via a `stale` signal; tests default to `hostData: false`; the default demo is pre-paired.

### D4. Interfaces from desktop-adopt-phone-spaces (#3)
- Host actions label terminals for adoption (`herdr.space`, `herdr.tab`, `keep: true`, optional `herdr.space.name`, `herdr.tab.name`, `herdr.space.parent`; fresh ids from `adoption.newAdoptionId`, never `adopt:`, never `herdr.placed`). Adoption never changes the desktop's selected space, tab or keyboard focus, so the phone offers no background/foreground choice.
- The phone's own `startAgent` (New agent without a host, New tab here) follows the same contract: `keep: true`, the space's id as `herdr.space`, a fresh `herdr.tab` from `newAdoptionId` (a reused tab id would split that tab), `herdr.seen=0`, never `herdr.placed`.
- New agent with a host that lists `agent` in `snapshot.actions` calls `POST /api/actions/agent` (the computer's tile argv and `on_new_space` live there); otherwise it uses `startAgent`.
- New worktree from a space sends `parent: <that space id>`, which the host turns into `herdr.space.parent`.
- A terminal that makes a new space for the phone carries `herdr.fresh=phone` (set by the host, cleared by the desktop sidebar mod when the space is first selected there). The phone shows a space as **new** (green border, "new" tag) while `adoption.isFresh` holds for one of its terminals and the space has not been opened on this phone (opened ids kept in the override store's scope, never written to the computer). The phone never writes `herdr.fresh`.
- The phone shows a live terminal whose `herdr.space` id is not in the layout as a **pending space** (name from `herdr.space.name`, nested under `herdr.space.parent`), and a missing `herdr.tab` id as a pending tab, replaced in place once the layout has the id, using #3's `adoption.pendingSpaces`. Ids are local to the terminal's machine; for forwarded terminals they are qualified like layout ids (`qualify`).
- A phone-made space that should join a phone group: the phone records a `group` override for the `space` id the action returns, right after it succeeds.

### D5. Data sources and how they merge
| Input | Source | Refresh |
|---|---|---|
| layout | `doc.get herdr-app` (existing) | doc events, `missed` |
| space-meta | `doc.get herdr.space-meta`, else `ofir.space-meta`, per machine incl. remotes (`on`) | same doc events |
| PR doc | `doc.get herdr.pull-requests`, else `ofir.pull-requests`, paired computer's core | doc events |
| terminals, labels | event stream (existing) | live |
| summaries, places, jobs, creates, watches, tools | host SSE store | live while visible |
| peek | `GET …/peek` when a sheet opens; cached per address + turn | on open, on `agent` event for that address |
| projects, options, chats | host GET on demand | per screen open |

`MachineSession` gains `meta` and `prs` in `SessionState`, read in `establish()` and on doc events for those names (same code path as the layout; reads are `doc.get` only). A pure function `buildTree(inputs, overrides, folds)` in `src/model/tree.ts` returns typed nodes (`machine`, `group`, `space` with `depth`, `agent`, `line`, `review`, `creating`, `pending`, `more`, `deeper`). Missing inputs yield fewer fields, never a throw. Screens read it through a memo keyed by the inputs' identities.

The host store (`HostData`) is one per paired host: signals for `state` (`unpaired | connecting | live | down | unsupported`), `snapshot` maps, updated by events in `seq` order; it opens the stream on `visibilitychange` visible and closes it when hidden, reconnecting with the existing `Backoff`.

**Finding (implementation, 2026-12-17):** the desktop's `herdr-app` document (`src/mirror.rs`) carries no active space and no active tab; only each tab's `focused` pane id. The phone resolves that block to a terminal address (`TabInfo.focusedTerminal`). A stack's `active` only picks the shown child; the other children are `behind`, not hidden.

### D6. Tree depth cap
Worktree nesting comes from space-meta parents (`space-tree`). `buildTree` emits spaces with `depth`; depth ≥ 3 spaces are not emitted under the depth-2 card, which instead gets a `deeper` node (count + status summary). Route `#/spaces/<machineId>/<spaceId>` renders the same tree rooted at that space with depth reset to 0. Indent = 12 px × depth, max 24 px.

### D7. Phone override store
- **Storage:** `localStorage` through the existing `KeyValueStorage` interface, key `herdr.phone-layout.v1`, value `{[scope]: {ops: Op[], folds: Record<string, true>}}`, scope = `targetKey(machineId, on)`. Chosen over IndexedDB: the tree must render synchronously on first paint (IndexedDB is async and would flash the PC order), the data is a few KB, `MachineStore` already uses this pattern, and tests use a Map fake. Forgetting a machine deletes its scopes (hook in `MachineStore.remove`/`replace`).
- **Ops** (ids are layout space ids and space-meta group ids; phone groups get `p:<uuid>`): `move {space, after|null}`, `moveGroup {group, after|null}`, `setGroup {space, group|null}`, `newGroup {id, name, after}`, `renameGroup {group, name}`, `deleteGroup {group}`, `minimize {target}`, `restore {target}` (restores a PC-minimized item on the phone), `pin {space}`, `unpin`.
- **Apply:** pure `applyOverrides(base, ops) → {base', live: Op[], dropped: Op[]}` run inside `buildTree` after the PC order/groups/minimized are computed. Ops run in order; later ops on the same target replace earlier ones when written (the store compacts: one op per (kind,target)). Worktrees move with their root (`familyOf`).
- **Pruning:** dropped ops are removed from storage only when the session is `connected` and both layout and space-meta reads succeeded for that scope; otherwise kept.
- **Describe:** `describeOp(op, names) → "dotfiles: back to Ungrouped"` powers the Reset sheet and per-op Undo (remove that op).

### D8. Theme tokens
`styles.css` `:root` gets the ux-spec 8.1 table. Old names stay as aliases so existing rules keep working (`--orange: var(--working)`, `--green: var(--done)`, `--red: var(--blocked)`), then rules are migrated screen by screen. `src/ui/theme.ts` exports the xterm theme (ofirkai ANSI, background `#000`, selection `#1c4a6c`) and the agent brand colors, used by `xterm-view.ts`. Status marks become one `StatusMark` with SVG/glyph per group; the sand/snake animations share one `requestAnimationFrame`-free `setInterval` (80 ms) started only under `prefers-reduced-motion: no-preference`, each mark offset by a hash of its address.

### D9. Sheets and toasts
`Sheet` is rebuilt in place (same name and `label` prop): fixed scrim, grabber, max-height 92 dvh with inner scroll, swipe-down to dismiss (pointer events on the grabber/header, threshold 80 px), Escape, focus moved into the sheet and restored on close. A `sheets` signal stack (`openSheet(node)`, `closeSheet()`) lets a sheet open another (PR → reviewer threads, space → Move to group) and lets the back gesture pop it. `toast(text, {action?, error?})` writes a `toasts` signal rendered by one `<Toasts aria-live>` in `App`. Copy rows use one `<Copyable value>` component that writes the clipboard service and toasts "Copied".

### D10. Routes
Kept: all existing. Added: `#/spaces/<m>/<space>` (rooted tree), `#/space/<m>/<space>` (Space screen), `#/arrange`, `#/prs`, `#/search`, `#/chat/<m>/<id>` (`#/chat/<id>` also parses, as this computer), `#/new-space`. `agents` keeps the `#/` hash (title Inbox). `isTopLevel` = agents, spaces, prs, search. Machines becomes a pushed screen (back button), reached by the machine chip. The `+` is a button, not a route.

### D11. Degradation matrix
| Condition | Behavior |
|---|---|
| Not paired / hand-added machine | No host store for it; tree from core only; host-only features absent with "Needs your computer's Herdr host" |
| Host down / old host (404) | Store `down`/`unsupported`; last snapshot kept dimmed for 60 s then dropped; features absent with reason |
| `tools.ez` missing | New space step 2 falls back to open/recent spaces |
| fr missing / too old on a machine (`machineTools[m].fr`) | That machine's results are left out of Past chats with a hint line "fr is not installed on <m>" (or the host's too-old reason); the other machines' results still show. Past chats is disabled only when no machine has fr |
| A machine slow or unreachable during a search | Its chip in the machine filter shows "searching…" or "not connected"; the other machines' results show meanwhile |
| Machine reconnecting | Rows from last state dimmed with age; write actions disabled (existing `connected` check) |
| No space-meta / PR doc | No groups/nesting / no PR tokens; no error |

### D12. Privacy
"Hide agent text" (`PushPrefs.hideText`) is read with the other prefs when paired and kept in a `privacy` signal (cached in the pairing record so it applies before the host answers). Components that render transcript-derived text take it from a single `useAgentText()` hook that returns blanks when on.

### D13. Actions
Every host action call carries a `requestId` (UUID) so a retry runs once (#2). Buttons show the busy text and disable; results navigate (`terminal` → Terminal screen, `creating` → Spaces scrolled to the creating row, `focus` → that space/terminal). Errors are shown with the host's wording. Phone-only actions (seen, pin, kill, input) keep using the core directly.

### D14. Demo mode
`demo/index.ts` scenario gains: `herdr.space-meta` (two groups, one nested worktree chain 3 deep, one minimized space, links), `herdr.pull-requests` (3 repos: failing CI, approved, draft, merged, one rate-limit error repo), labels (`codediff.*`, `herdr.link.*`, `herdr.watch`, `notify.done`, `claude.transcript`), a pending space terminal. `demo/host.ts` serves the #2 routes from fixtures and a scripted SSE stream (summaries with subagents/shells ticking, an ez job that progresses then completes, one that fails). Demo must exercise every new screen.

### D15. Tests
Pure logic in `src/model/*` and `src/layout-overrides/*` gets unit tests (no DOM). UI tests use `test/ui/render.tsx` and fake services. One guard test wraps the fake core and fails if any `doc.set` is called during a walkthrough. The e2e walkthrough (`test/e2e/walkthrough.test.ts`) is extended per phase.

### D16. Past chats across machines
- **Which machines:** every entry of `snapshot.machineTools` (this computer and its remote machines). The machine filter is a chip row: "all machines" (default) plus one chip per machine, each with its state (results count, "searching…", "not connected", "no fr").
- **Fan-out:** one `GET /api/chats?machine=<m>` per machine in the filter, in parallel, each with its own `offset`; results are merged with `fr.mergeMachines` every time one answers, so the list fills in as machines answer and a slow machine never blocks the rest. A new query cancels the requests in flight (`AbortController`). "Show more" asks only the machines that have more.
- **Rows:** every result shows a machine chip (machine name, same style as the header machine chip), also with one machine (so the place is always clear); a running chat's "● open" is matched on that machine only.
- **Missing fr:** a machine whose `machineTools[m].fr.ok` is false is not asked; one hint line per such machine sits above the results ("fr is not installed on vps", or the host's reason). A 503 for one machine turns into the same line.
- **Preview and resume:** keyed by `(machine, id)`; the preview route is `#/chat/<m>/<id>`, and Resume sends `machine`. "Resume on…" lists folders of that machine only (its open spaces and recent folders from `GET /api/new-space/options?machine=<m>`, or a typed path checked by the host).

## Risks / Trade-offs

- [Sibling interfaces shift while planned in parallel] → All host calls go through `HostApi` + `HostData`; all package calls through thin imports listed in D2. Reconciliation = edit D2/D3 and those two files.
- [Tree rebuild cost on every event with many agents] → `buildTree` is O(n) and memoized on input identity; SSE `agent` events update one map entry; budget: < 8 ms for 200 terminals (test with a synthetic fixture).
- [Phone overrides confuse because the PC differs] → only the pill and phone marks show it; Reset with per-op Undo; ops are pruned when targets vanish.
- [Hidden actions make parity look incomplete] → the parity checklist marks computer-layout actions as "blocked on provider", not as missing information.
- [Sand animation drains battery] → one shared timer, paused when hidden or under reduced motion.
- [Old notification URLs] → route parsing keeps every old form; tested.
- [Cross-change archive order] → this change's MODIFIED deltas need `add-mobile-web-mvp` and `add-mobile-onboarding-and-push` archived first.

## Migration Plan

No data migration on the phone. Tab bar and routes change in phase 1; old hashes still parse. Each phase merges behind no flag: features with missing providers are absent by the D11 rules, so a phase can ship before its host routes exist. Rollback is a revert of that phase's commits; the override store key is versioned (`v1`) and ignored by older builds.

## Open Questions

- Resolved: function names (D2 now uses #1 D5's names) and the three gap routes (chat preview, worktrees, served actions), which #2 now defines (D3).
