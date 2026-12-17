# Tasks

All tests run from `mobile-web/host` with `npm test` (vitest). Use the host test helpers:
- `tmpHome`, a `FakeCore` connection, and a scripted `CommandRunner`;
- a fake fs or a temp folder for transcripts and state files.

Never use a real `ez`, `fr`, `gh`, `git` or `hc`.

## 0. Agreement and inputs

- [x] 0.1 Record in proposal.md under Impact that this change waits on Can's approval of shared-agent-model (#1, the shared package and `herdr.*` names) and on desktop-adopt-phone-spaces (#3, the adoption label). Done when both approvals, or the decision to wait, are written there.
- [x] 0.2 Reconcile assumptions A1–A5 in design.md with the planned #1, #3 and #4 artifacts: #1 D5 export names (module split, `pr-poller`, `worktrees`, `adoption`, `notify.sentinel`/`titleFor`), the `herdr.watch` label, `<state>` folder, `tools.makeTools` result shape, #3's plain-label adoption contract (no request label, fresh ids, `--on-create none`), and #4's missing routes (chat preview, worktrees, `snapshot.actions`). Done 2026-12-17; `openspec validate mobile-host-data --strict` passes.
- [x] 0.3 Before group 1, re-check A1–A5 against the merged #1 package (`shared/agent-model/types/*.d.ts`) and #3's `docs/labels.md` section. Update design.md and the specs where they differ. Verify with `openspec validate mobile-host-data --strict` and the 1.1 export test.

## 1. Seams and conventions

- [x] 1.1 Add `data/conventions.ts`, which re-exports from the shared package every name the host uses (design A1): doc names and `docs.pick`, `notify.WATCH_LABEL`/`DONE`/`CMD`, `lineage.forksFile`, `resume.sessionsFile`, `adoption.LABELS`/`newAdoptionId`/`adoptionLabels`, and `tools.makeTools`. Add a vitest that imports the shared package from the host and fails when an expected export of A1 is missing.
- [x] 1.2 Add `data/exec.ts`, the exec seam (design D2): local through `host.runner`, remote through `core.call("machine.exec", {argv, on, cwd, env, timeout})`, plus the mods' `exec(cmd, args, opts)` adapter. Vitest: a local call reaches the runner; `machine: "devbox"` sends `machine.exec` with `on: "devbox"` to a scripted core; an unknown machine is rejected before any call.
- [x] 1.3 Add `data/tools.ts`: ez and fr through #1's `makeTools(...).get(tool, machine)`, gh and git through the host's own check, all mapped to the snapshot's `{ok, state, reason, version, minimum}` (design D3), cached for 5 minutes; plus `machineTools` (design D3/D3b): fr per machine of `machine.list` through the exec seam's remote form, with `reachable` and that machine's home and `<state>` from `machineEnvArgs`/`parseMachineEnv`. Vitest with a scripted runner and core covers missing ez (code 127), ez found in `~/.cargo/bin`, fr too old, `gh auth status` failing, fr found under a remote machine's own `~/.cargo/bin`, fr missing on one remote machine only, and an unreachable machine (`reachable: false`, `fr: null`).

## 2. Stream transport (spec: host-data-api)

- [x] 2.1 Add the streaming route kind to `router.ts` and `http.ts` (`addStream`). It uses the same device auth and sends `text/event-stream` headers with a 25 s heartbeat comment. Streams of a revoked device close through `onDeviceRevoked`. Vitest against a listening `Http`: no token gets 401, a stream receives events, the heartbeat arrives under fake timers, and revoke closes the stream.
- [x] 2.2 Add `data/hub.ts` (`DataHub`): facts keyed by kind and key, a growing `seq`, publish only on change, `snapshot()`, a `snapshot` event first for each subscriber, and a slow-consumer close above 1 MiB buffered. Vitest: publishing the same value twice sends one event; a new subscriber gets the snapshot first; a stalled sink is closed.
- [x] 2.3 Add `data/index.ts` (`dataModule`): `GET /api/data/snapshot` and `GET /api/data/events`, the `tools` fact, the `actions` list (design D3: the action routes this host registers, nothing more), a `status` provider, and one line in `modules/index.ts`. Document the module in `host/src/README.md`, in the "Wiring a feature in" style. Vitest: the snapshot includes `tools`, and the response stays under 1 MiB with 500 fake agents.
- [x] 2.4 Add tracker activation: agent and git trackers start when the first stream opens and stop 60 s after the last one closes. Vitest with fake timers.

## 3. Agent insight (spec: agent-insight)

- [x] 3.1 Add `data/peek.ts`: the transcript path comes from the terminal's label only, with the relocated-transcript fallback (`peek.relocatedTranscript` over the sibling folders listed with fs). Read the 512 KiB tail with fs, parse it with the shared `parsePeek`, cut text to 8,000 characters with a `truncated` flag, cache by `(path, size, mtimeMs)`, and share in-flight reads. Add the route `GET /api/agents/:machine/:address/peek`. Vitest with fixture transcripts covers:
  - the full field set;
  - the stale recap left out;
  - the relocated file;
  - no label (`no-transcript`) and a remote address (`remote`);
  - two concurrent requests making one read.
- [x] 3.2 Add `data/lineage.ts`: read `claude-forks.tsv` again when its mtime changes, then apply `lineageOf` and `linkLabel`, with running terminals taken from core records. Vitest covers a parent link with its terminal, a parent link without one, 10 forks giving 8 plus `more: 2`, and an unchanged mtime causing no re-read.
- [x] 3.3 Add `data/agents.ts` (AgentTracker):
  - incremental `makeReader` per agent;
  - `ShellLog` and subagent metas;
  - re-read on turn, status or label change, and every 5 s while working, throttled to once a second;
  - `agent` and `agent-gone` events with no prompt, reply or recap text.

  Vitest with a FakeCore and a temp transcript that grows covers a subagent meta appearing, a shell start then its notification, the file shrinking (reset), and the terminal ending (`agent-gone`).

## 4. Project data (spec: project-data)

- [x] 4.1 Add `data/git.ts` (GitTracker):
  - places come from the layout space folders of each machine and from live terminal cwds;
  - facts come from the four ref-only git reads through the exec seam;
  - the unsure rule keeps the last facts;
  - local repos are watched with a 1 s debounce, all places refresh every 60 s, and places nobody uses are dropped;
  - add the route `GET /api/places`.

  Vitest with a scripted runner and core covers a linked worktree with ahead/behind, a detached head, "not a git repository" giving `git: null`, a timeout keeping the last value, and a remote place going through `machine.exec`.
- [x] 4.2 Add `data/ez.ts` with `GET /api/projects` and `GET /api/projects/branches`, using the shared parsers and branch marks (open, checkout, origin). Vitest with canned `ez` JSON, plus 503 `unavailable: "ez"` when ez is missing.
- [x] 4.3 Add `data/ez-jobs.ts`: run `ez job list --json`, watch its folder, poll every 60 s, and emit `jobs`, `job-done` and `job-failed`. `data-jobs.json` is seeded on the first run so older jobs are never reported. Vitest covers a first run with old done jobs (no events), a running create shown with its stage, then done (one `job-done`), a failed job carrying its error and log, and a host restart that does not report the job again.
- [x] 4.4 Add `data/new-space-options.ts` (`GET /api/new-space/options`):
  - read `on_new_space` from the desktop's `settings.json`;
  - build the installed-agent tiles with the shared `tiles()`;
  - build the cards with `mergeProjects`;
  - add `suggestedBranch`;
  - for remote machines, give open spaces only, with `ez: false`.

  Vitest covers the default tile first and taking a task, the Terminal tile taking no task, and a remote machine.
- [x] 4.5 Add `data/chats.ts` (`GET /api/chats?machine=`, design D3b): build fr args with `searchArgs`, pass the query as one argv item, run fr on the named machine (this computer through the runner when `machine` is absent or this computer's name; a remote one through `machine.exec` with that machine's fr path and a 20 s timeout), refresh each machine's index at most once a minute, tag every session with `machine`, set `terminal` from that machine's core records only, and keep an LRU of 500 sessions keyed by `fr.sessionKey(machine, id)` for resume and preview. Vitest covers keyword text passed through unchanged, the `terminal` match, the refresh rate limit per machine, a remote search going through `machine.exec` with `on`, a terminal on another machine with the same transcript name not matching, 503 `unavailable: "fr"` with the machine's hint when fr is missing or too old there (other machines still answering), 503 `unavailable: "machine"` for an unreachable machine, and 404 for an unknown machine.
- [x] 4.6 Add `GET /api/chats/:machine/:id` (spec: project-data, Past-chat preview): the same search on that machine with `limit: 1, snippet: true` at the row's `offset`, the id checked, turns from `fr.turns`, header fields from the LRU (keyed by machine and id), text cut to the response limits with `truncated`. Vitest covers a preview with user and agent turns, a cut snippet, a remote machine's preview going through `machine.exec`, an id found on another machine only (404), an id not in the LRU (404), a different id at that offset (404), and 503 without fr on that machine.
- [x] 4.7 Add `data/worktrees.ts` (`GET /api/worktrees`, spec: project-data, Checkouts of a repository): `worktrees.worktreeListArgs`/`parseWorktrees` and `lastCommitArgs` through the exec seam (local or remote), `space` from `worktrees.spaceOf` over that machine's layout, capped at 50. Vitest with a scripted runner covers the main checkout first, a detached and a locked checkout, a checkout shown by a space, a remote machine going through `machine.exec`, and a folder outside git.

## 5. Actions (spec: host-actions)

- [x] 5.1 Add `data/actions/common.ts` with:
  - strict body validation (400 on unknown fields);
  - `requestId` dedupe per device for 10 minutes;
  - the label choice of design D5 over `adoption.adoptionLabels` (new space: `worktrees.spaceOf` reuse else `newAdoptionId` plus `fresh: "phone"`; new tab: the target's space, no fresh mark; always a new tab id; names only when typed; `parent`; plus `herdr.seen=0`);
  - `runTerminal(argv, cwd, labels, env, machine)` over `core.call("terminal.run")` with `keep: true`.

  Vitest: an unknown field is rejected; the same `requestId` returns the first result and runs once; a new space gets a fresh `herdr.space` and `herdr.tab` with no `adopt:` prefix and `herdr.fresh=phone`; a folder some space already shows reuses that space id with a fresh tab id and no `herdr.fresh`; agent and fork tabs carry no `herdr.fresh`; `herdr.placed` is never set; no focus or selection call is ever made; no `doc.set` call is ever made (FakeCore spy).
- [x] 5.2 Add `POST /api/actions/new-space`, which runs the shared `plan()`:
  - `space` → `terminal.run` labeled as a new space, answer `{terminal, space}`;
  - `select` → `{focus}`;
  - `ez` → background create built with `plan(choice, {onCreate: "none"})` (`--on-create none`, no `EZ_HERDR_BACKEND`), with its space id minted and recorded in `data-creates.json` with `parent`;
  - `add` → `ez add`, then next;
  - a branch on a remote machine → 400.

  Vitest covers each plan kind, an invalid branch with the shared error text, a folder that does not exist, the ez argv containing `--on-create none` even when the runner's env has an ez config with `on_create = "herdr"`, and `parent` becoming `herdr.space.parent` on the ready terminal.
- [x] 5.3 Add create completion: when `job-done` names a recorded create, start its tile's terminal with the task in `madePath`, labeled as a new space with `herdr.fresh=phone`, and emit `create` `ready` with the terminal. `job-failed` emits `failed` with `ezError`. Pending creates survive a restart and are dropped after 24 h. Vitest covers ready, failed, a restart mid-create, and expiry.
- [x] 5.4 Add `POST /api/actions/agent`: the target terminal's space folder, the tile's argv with the task, labeled with the target's space id and a fresh tab id (design D5), answering `{terminal, space}`. Vitest covers the default tile with a task, the space id taken from the target's `herdr.space` label and, without it, from the layout pane, and an unknown address (404).
- [x] 5.5 Add `POST /api/actions/fork`:
  - `forkArgv` with a new uuid and modes from `claude-sessions.tsv`;
  - labels: the parent's space id, a fresh tab id, and `herdr.tab.name` = `forkName(<parent tab>)`;
  - a 30 s wait for the `<child>.jsonl` label, with `terminal.input` of the message for sidekick forks;
  - errors 409 "No Claude chat to fork here" and 504 on timeout.

  Vitest with a FakeCore that labels the new terminal after a delay, and fake timers for the timeout.
- [x] 5.6 Add `POST /api/actions/resume` (`{requestId, machine, id, folder?}`, design D5): look `sessionKey(machine, id)` up in the chats LRU (404 when absent), then apply the shared resume `plan(..., {machine})` with that machine's terminals, its `claude-sessions.tsv` modes (fs locally, `file.read {on}` remotely) and its home. A chat running there gives `{machine, focus}`; otherwise check the folder on that machine (the request's `folder` when given, which must exist under that machine's home, else the chat's, else that home when it is gone; `machine.exec ["test", "-d", …]` remotely) and run `terminal.run` with `on` for a remote machine, labeled as a new space per design D5 (with `herdr.fresh=phone` when the space id is new), answering `{machine, terminal, space}`; with no resume command, answer 409. Vitest covers each branch on this computer and on a remote machine, including kv sidekick wrapping from the remote machine's own `claude-sessions.tsv`, a missing remote `claude-sessions.tsv` (no modes), a chat running on the remote machine (`focus`), a `folder` outside that machine's home (400), and the terminal started with `on: <machine>`.
- [x] 5.7 Add `POST /api/notify/watch` and `DELETE /api/notify/watch/:machine/:address`: write or remove `notify.sentinel(home, terminal)` (mode 600), set `herdr.watch=1` or write it empty, and emit `watches` (every terminal with `herdr.watch=1`, including ones the desktop watched). Refuse remote terminals with 400. Vitest with a temp home covers the sentinel path and mode, the label set on a FakeCore, unwatch, and the remote refusal.
- [x] 5.8 Add the typed client methods for every route and event above to `mobile-web/app/src/host/api.ts` (no screens), mapping 404, 401 and 503 to an `unavailable` result. Vitest in the app package with a fake fetch, including stream parsing of `fetch` SSE chunks split at arbitrary byte boundaries.

## 6. PR fallback poller (spec: pull-request-polling)

- [x] 6.1 Add `data/pr-poller.ts` over #1's `pr-poller.makePoller` (moved into the package by #1 task 2.6b; the host never copies it):
  - a doc adapter over `doc.get`/`doc.set` with compare-and-set;
  - `me = host-<machine>`;
  - `props.repos` taken from the doc's keys, other props the desktop poller's defaults;
  - the deferral rule: lease free, mine, or expired by one more ttl;
  - no lease while gh is unavailable;
  - the `prPoller` status and snapshot fact.

  Vitest with a FakeCore doc store and a scripted `gh` covers:
  - a desktop lease that is live (no poll);
  - a lease expired by less than one ttl (no poll);
  - a lease expired by more than one ttl (poll and renew);
  - a missing doc ("no repos yet");
  - gh not logged in (no lease taken);
  - a low budget delaying the next cycle.

## 7. Push extensions (spec: push-notifications)

- [x] 7.1 Extend `push/store.ts` prefs with `commandDone` and `ezJobs` (default on; missing keys read as on) and accept them in `PUT /api/push/prefs`. Extend `routes.test.ts`, including a stored record from before this change.
- [x] 7.2 Extract a shared `deliver(kind, …)` from `Notifier` (prefs filter, hide-text, `atComputer`). Add `CommandWatcher`:
  - track the `notify.done` seq per terminal;
  - persist it in `data-commands.json`, seeded on the first snapshot;
  - title from `notify.titleFor`, body from `notify.body`, tag `cmd/<machine>/<address>/<seq>`;
  - URL `#/t/<machine>/<address>`.

  Vitest: a label set then cleared in the next event batch pushes once; a restart does not re-push; hide-text gives "A command finished"; the away wait applies. All existing notifier tests still pass.
- [x] 7.3 Add job pushes from EzJobs: "<name> is ready" / "Its space is open on <machine>.", with the URL `#/space/<machine>/<space>` for a host create, else `#/spaces`; "Couldn't create <name>" / the error or "The ez job failed.", URL `#/`; tag `ez/<id>`. Vitest covers both kinds, the `ezJobs` pref off, and old jobs at start (no push).
- [x] 7.4 Update `mobile-web/README.md` (host section) with the new push kinds, the data API summary, and the note that ez, fr and gh are optional with what each enables. Verify that the README's route list matches the routes registered in `dataModule` (a vitest that compares them).

## 8. Integration

- [x] 8.1 Add an end-to-end vitest in `test/e2e/`: a full `Host` with FakeCore, a scripted runner and a paired device. Open the event stream, start a fake Claude agent with a transcript, see `agent` and `place` events, fork it (a FakeCore terminal appears with the adoption label), search past chats on this computer and on a remote FakeCore machine and resume the remote one (its terminal starts with `on` and `herdr.fresh=phone`), finish a fake ez job (`create` ready, plus a push to a stub sender), and revoke the device (the stream closes and the next request gets 401).
- [ ] 8.2 Run the host against a scratch `HERDR_MOBILE_HOME` and a scratch core session on the real computer, never the user's running app or core. With `curl` and a device token, check the snapshot (including `machineTools`), a peek, `/api/projects`, and `/api/chats` for this computer and for a remote machine with fr installed and one without. Record the results in this change's design.md under Migration Plan.

## Workflow follow-up

- After #4 consumes the API and both are reviewed, sync the specs (`openspec sync`) and archive this change together with or after add-mobile-onboarding-and-push, which introduces `mobile-web/push-notifications`.
