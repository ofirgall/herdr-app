# Design

## Context

Facts the plan builds on (see proposal.md for the why):

- **Host.** `mobile-web/host` is one Node process.
  - It has a plug-in list (`modules/index.ts`), a JSON `/api` router with fail-closed device auth (`router.ts`, `http.ts`), typed state files (`state.ts`), and an injected `CommandRunner`.
  - It keeps its own persistent `hc connect` (`core-link.ts`), with `call`, `onEvents` and the live `EventLines`.
  - The push notifier (`push/notifier.ts`) already follows terminal events, waits a grace period, checks whether someone is at the computer (`idle.ts`), and keeps one-push-per-episode state in `notifier.json`.
  - `web/` already reaches remote machines through the core's `machine.list` and `doc.get {on}`.
- **The phone.** It talks to the core over in-page SSH, through the host's relay at `/ssh`, and runs `hc connect`.
  - Its `USES` (`app/src/core/hello.ts`) has no `machine.exec` or `file.read`. Adding them would make the phone refuse any core that lacks them.
  - It already reads docs (`doc.get`) and writes only `herdr.seen`/`herdr.pinned` labels and `terminal.*`.
  - In host mode the app, the relay and the API are all served by the host. When the host is down, the phone can reach nothing on that computer.
- **The paired key.** The phone's SSH key in `authorized_keys` is not restricted (`command=` is not set). Any paired phone can already run a shell. The allow-list below therefore keeps the API surface small, consistent and testable. It is not a cryptographic boundary beyond what pairing already grants.
- **Desktop mods.** They do this work with `exec` (ez, fr, gh, git, tail, sh), shared state, and app commands (`space.new`, `fork.tab`). Their pure parts move to the shared-agent-model package (#1).
- **herdr-core.** It stays unchanged. `terminal.run` takes `argv`, `cwd`, `env`, `labels` and `on`; `machine.exec` takes `argv`, `on`, `cwd`, `env` and a timeout of at most 600 s; `file.read` takes `path` and `on`.
- **fr is per machine.** fr indexes the agent sessions stored on the machine it runs on, and `claude-sessions.tsv` / `claude-forks.tsv` are that machine's. A chat found on a remote machine can only be previewed and resumed there.

### Interfaces taken from sibling changes (reconciled with their plans)

Checked on 2026-12-17 against the planned artifacts of #1, #3 and #4 (task
0.2); task 0.3 re-checks them against the merged code before coding starts.

- **Re-check against merged #1 (task 0.3, 2026-12-17).** Every A1 name exists in `shared/agent-model/types/*.d.ts`. `subagents.history` / `subagents.prune` exist as aliases of `reconcileHistory` / `pruneDone`. `makeTools(...)` also returns `machine(on)` (a machine's home and state folder, `MachineEnv`); D3b uses it instead of calling `machineEnvArgs` directly. `herdr.fresh` is documented in `docs/labels.md`.
- **A1 (#1 design D5).** The host imports `@herdr/agent-model/<module>.js`:
  - `peek` (`parsePeek`, `modelName`, `tokens`, `plain`, `PEEK_BYTES`, `relocatedTranscript`) and `reader` (`makeReader`);
  - `subagents` (subagent metas: `subagentDir`, `parseMeta`, `reconcile`, `history`, `prune`) and `shells` (`ShellLog`, `reconcileShells`);
  - `lineage` (`parseForks`, `lineageOf`, `linkLabel`, `isRunning`, `forksFile`);
  - `ez` (`jobListArgs`, `parseJobs`, `newDone`, `newFailures`, `running`, `repoArgs`, `workspaceArgs`, `branchArgs`, `addArgs`, `sessionNewArgs`, `parseRepos`, `parseWorkspace`, `parseBranches`, `madePath`, `ezError`);
  - `new-space` (`plan`, `tiles`, `branchError`, `mergeProjects`, `suggestBranch`, `spaceAt`);
  - `worktrees` (`worktreeListArgs`, `parseWorktrees`, `lastCommitArgs`, `parseLastCommit`, `spaceOf`);
  - `fr` (`searchArgs`, `refreshArgs`, `parseSessions`, `parseTotal`, `facets`, `turns`, `sessionKey`) and `resume` (`sessionsFile`, `parseModes`, `runningTerminal` and `plan` with their `machine` option, #1 D10b);
  - `fork` (`forkArgv`, `sessionId`, `forkName`);
  - `notify` (`WATCH_LABEL`, `DONE`, `CMD`, `sentinel`, `parseDone`, `titleFor`, `body`);
  - `pr-poller` (`makePoller`), with `pull-requests` (`shouldPoll`, `nextLease`, `fit`) and `pr-budget`;
  - `pr-poller`, `github` and `pr-budget` live in #1 by decision (the host never copies them);
  - `docs` (`DOCS`, `pick`), `adoption` (`LABELS` incl. `fresh`, `newAdoptionId`, `adoptionLabels` with `fresh`), `tools` (`makeTools`, `machineEnvArgs`, `parseMachineEnv`).
- **A2 (#1 data-conventions).** Docs `herdr.pull-requests` and
  `herdr.space-meta`, read through `docs.pick` with the `ofir.*` fallback.
  Labels `claude.transcript`, `notify.done` (`<seq>:<exit>`) and
  `notify.cmd`. The watched mark is the label `herdr.watch=1` (empty when not
  watched), written together with the notify sentinel file; the phone never
  writes it. State files `<state>/herdr-app/claude-sessions.tsv` and
  `claude-forks.tsv`, `<state>` = `$XDG_STATE_HOME`, else `~/.local/state`
  (`resume.sessionsFile`, `lineage.forksFile`).
- **A3 (#1 D10).** `tools.makeTools({ exec, home, now }).get(tool, on)`
  for ez and fr: `{ tool, state: "available" | "missing" | "too-old" | "broken",
  path, version, minimum, hint }`, PATH then `~/.cargo/bin`, re-probed after
  5 minutes, `invalidate` after a failed start. Callers run `path`, never a
  bare name. Detection is per machine: for a remote machine the host passes
  the exec seam's remote form and #1 resolves `~/.cargo/bin` against that
  machine's home (`parseMachineEnv`). gh and git are not in #1's table; the
  host checks them itself (`data/tools.ts`), on this computer only.
- **A4 (#3).** Adoption is plain labels, no request label or document:
  `herdr.space=<id>` and, for a tab, `herdr.tab=<id>`, with optional
  `herdr.space.name`, `herdr.tab.name` and `herdr.space.parent`. Ids are
  machine-local; new ones are minted with `adoption.newAdoptionId`
  (`m<base36 ms><4 random>`, never `adopt:`); a fresh tab id makes a new
  unselected tab, an existing one a split, so the host never reuses one.
  Terminals run with `keep: true`, never with `herdr.placed`, and also carry
  `herdr.seen=0` as the phone's `startAgent` does. Adoption never takes focus
  (selected space, tab or keyboard focus) or runs `on_new_space`, so the host
  sends no focus hint. A terminal that makes a new space (a freshly minted
  `herdr.space`) also carries `herdr.fresh=phone` (#3 D7): the desktop marks
  that space new until the person selects it, then clears the label. When a space of the
  machine's layout already shows the folder (`worktrees.spaceOf`), a "new
  space" request reuses that space id with a fresh tab id. Names are set only
  when the person typed one (an ez worktree stays unnamed and follows its
  checkout). ez's herdr on-create plugin is off for host creates (D5).
- **A5 (#4).** It consumes the routes and events below, including the chat
  preview, the worktree list and `snapshot.actions`, and treats 404, 401 or an
  unreachable host as "feature unavailable".

## Goals / Non-Goals

**Goals:**
- One host module (`data/`) with seams for tests: runner, core, fs, clock, and shared-model injection. Every behavior in specs/ has a vitest using a `FakeCore` and a scripted runner, with no real `ez`, `fr`, `gh` or `git`.
- Zero cost when nobody looks: the agent and git trackers run only while at least one event stream is open, plus a 60 s linger. The ez-jobs watcher, command-done watcher and PR fallback always run, because they feed pushes and the doc.

**Non-Goals:**
- Desktop-app commands: rename, close, minimize, move tab, and group edits.
- Worktree removal.
- The diff view.
- Agent insight for remote machines.
- An offline cache on the phone (#4's concern).

## Decisions

### D1. Split by where the data lives: docs and labels direct, files and tools through the host

| Data | Path |
|---|---|
| Layout, `herdr.space-meta`, `herdr.pull-requests`, labels (seen, pinned, review, links, `herdr.watch`, `notify.done`, adoption labels) | Phone, directly over its own core connection (`doc.get` + doc events, terminal records) |
| Transcript peek and activity, lineage, git per place, ez repos/branches/jobs, fr (per machine), new-space options, `on_new_space` | Host API + event stream |
| new space, agent, fork, resume, watch | Host action endpoints |

**Why not have the phone call `machine.exec`/`file.read`?**
- It would add both to `USES` and gate the phone on newer cores.
- Every phone would re-read multi-MB transcripts over the same SSH channel that carries its terminal streams.
- Nothing would run while the phone sleeps, so there could be no ez-done or command-done pushes.
- The PWA would have to build command lines. A generic exec path is exactly what we keep out of app code.
- Folder watches (git, ez jobs) are impossible from the phone.

**Why not route the docs through the host as well?** The phone already gets them, live, from the core. Proxying them would duplicate the doc event machinery and add a second source of truth.

**Host down.** In host mode the phone has no relay either, so there is nothing to degrade. With manually added machines (no host), the PWA shows only the core-direct features.

**Core down but host up.** Tool endpoints on this computer (fr, ez lists) keep answering. Terminal-based ones, and everything on a remote machine (fr there included), answer 503.

### D2. One exec seam: local runner here, core `machine.exec` for remote

`Exec = (argv, {machine?, cwd?, env?, timeoutMs}) => {code, stdout, stderr}`.
- **This computer:** `host.runner`. It needs no core round trip, works with the core down, and has no 600 s limit.
- **Remote:** `host.core.call("machine.exec", {argv, on, cwd, env, timeout})`.

The adapter also presents the mods' `exec(cmd, args, opts)` shape, so shared functions take it unchanged. Local files (transcripts, metas, tsv) are read with `fs` directly, which avoids `sh -c tail` and is easier to test. A remote machine's files go through `host.core.call("file.read", {path, on})`; the only ones read are that machine's `claude-sessions.tsv`, at the `<state>` folder #1's `parseMachineEnv` gives for it (learned once per machine with `machineEnvArgs` and cached with the tool results). The `tailCommand` relocation rule comes from #1 as the pure `peek.relocatedTranscript(path, siblings)`; the host lists the sibling folders with `fs` and passes `[{path, mtimeMs}]`.

**Alternative rejected:** always going through core `machine.exec`, local included. It adds latency, fails when the core restarts, and puts a 600 s cap on ez creates.

### D3. Routes and events (the contract #4 consumes)

All routes use device auth.

```
GET    /api/data/snapshot                      -> Snapshot
GET    /api/data/events                        -> text/event-stream (fetch + Bearer; first event "snapshot")
GET    /api/agents/:machine/:address/peek      -> Peek | {available:false, reason}
GET    /api/places?machine=&folder=            -> Place (on demand; also streamed)
GET    /api/projects                           -> {repos, workspaces}
GET    /api/projects/branches?repo=            -> {branches:[{name, open, checkout, origin}]}
GET    /api/worktrees?machine=&folder=         -> {repo: {main, top}, worktrees: [Worktree], more}
GET    /api/new-space/options?machine=         -> {tiles, cards, suggestedBranch, ez}
GET    /api/chats?machine=&q=&agent=&account=&offset=   -> {machine, sessions, total, facets}
GET    /api/chats/:machine/:id?q=&agent=&account=&offset= -> ChatPreview
POST   /api/actions/new-space                  -> {terminal, space} | {focus: spaceId} | {creating: id}
POST   /api/actions/agent                      -> {terminal, space}
POST   /api/actions/fork                       -> {terminal, session, space}
POST   /api/actions/resume                     -> {machine, terminal, space} | {machine, focus: terminal}
POST   /api/notify/watch      DELETE /api/notify/watch/:machine/:address
GET/PUT /api/push/prefs   (+ commandDone, ezJobs)
```

`Worktree` is `{path, branch | null, main, locked, lastCommitAt | null, space | null}`: every checkout of the repo holding `folder` (`git worktree list --porcelain` through the exec seam, so remote machines work too), the main one first, `space` from `worktrees.spaceOf` over that machine's layout, at most 50 with a `more` count. A folder outside git answers `{repo: null, worktrees: []}`.

`ChatPreview` is `{machine, id, title, agent, account, directory, at, turns: [{role: "user" | "agent" | "other", text}], truncated}`: the same fr search as the result row, on the same machine, with `limit: 1, snippet: true` at that row's `offset` (as the desktop resume picker does), checked to return the same `id`, then split with `fr.turns`. The header fields come from the search LRU. An id that isn't in the LRU for that machine, or whose row moved, answers 404; the phone searches again.

**Snapshot.**

```
{seq, machine, actions: ["new-space", "agent", "fork", "resume", "watch"],
 tools: {ez, fr, gh, git: {ok, state, reason?, version?, minimum?}},
 machineTools: {"<machine>": {reachable, fr: Tool | null}},
 agents: {"<machine>/<address>": Summary}, places: {"<machine>|<folder>": Place},
 jobs: [{id, name, repoPath, stage}],
 creates: [{id, branch, repo, space, state: "creating" | "ready" | "failed", terminal?, error?}],
 watches: ["<machine>/<address>"],
 prPoller: {holder: "desktop" | "host" | null, state}}
```

`tools`: for ez and fr, `state`, `version`, `minimum` and `reason` (= `hint`) are #1's detection result and `ok` is `state === "available"`; gh and git use the same shape from the host's own check. `machineTools` has one entry per machine past-chat search can cover: this computer (its `fr` equals `tools.fr`) and every machine of `machine.list`, with `reachable: false` and `fr: null` while the core can't reach it. `actions` lists the action routes this host serves; the phone offers an action only when its name is listed (and the tool it needs is `ok`). Actions not built yet (rename, close, move a tab, remove a worktree) are simply not listed; a later change that adds one adds its name.

**Events.** Each event carries `seq`:
- `snapshot`
- `agent` / `agent-gone`
- `place`
- `jobs`, `job-done`, `job-failed`
- `create`
- `watches`
- `tools` (carries `tools` and `machineTools`)
- `pr-poller`

**Why SSE framing over `fetch`, not `EventSource`:** `EventSource` cannot send `Authorization`, and a token in the URL would reach the logs. Why not a WebSocket: the data is one-way (actions are POSTs), and SSE is simpler to test and to proxy through `tailscale serve`.

**Why not polling:** subagent and shell activity changes every few seconds while an agent works. The PWA closes the stream when hidden (#4), so the stream costs nothing in the background.

**Resync rule:** every (re)connect begins with `snapshot`. There is no replay buffer.

**Slow consumer:** a client more than 1 MiB behind is closed and reconnects.

**Router change:** `router.addStream(path, (req, sink) => unsubscribe)` reuses the same auth path. `sink.send(event, data)`, `sink.close()`. `Http` writes the headers and the heartbeat, and closes streams of revoked devices through `onDeviceRevoked`.

### D3b. Past chats on every machine

fr runs where the chats are. For each machine the phone searches:
- **this computer**: fr through `host.runner`, as before;
- **a remote machine**: `machine.exec {argv: [<fr path on that machine>, ...searchArgs(...)], on, timeout: 20}`; the fr path is `makeTools().get("fr", machine).path`.

**Detection.** fr is detected per machine with #1's `makeTools` (cached per machine, missing re-probed after 5 minutes, `invalidate` when a run fails to start). Remote machines are probed when a stream opens and on the first search for that machine. Missing, too old or broken on a machine → that machine's search answers 503 `{unavailable: "fr", machine, error: <hint>}` and its `machineTools` entry says why; other machines are unaffected. An unreachable machine answers 503 `{unavailable: "machine", machine, error: "<m> is not connected"}`.

**Fan-out from the phone, one request per machine.** `GET /api/chats` searches one machine (`machine` absent = this computer). The phone sends one request per machine listed in `machineTools` (or only the machine its filter picks), in parallel, and merges answers as they arrive with #1's `fr.mergeMachines`, so a slow machine never holds back the others' results. Why not one fan-out request on the host: it would need a streaming answer or wait for the slowest machine, and one machine's failure would have to be encoded inside a success. Per-machine requests keep each failure a plain 503 and reuse the request shape.

**Per machine, unchanged otherwise.** Each result carries `machine`; `terminal` is matched against that machine's terminals only. The fr index refresh is rate-limited per machine (once a minute). The LRU of the last 500 sessions is keyed by `fr.sessionKey(machine, id)`, for preview and resume.

### D4. Data hub and trackers

`DataHub` holds the current facts, `seq`, the subscribers, and `publish(kind, key, value)`. It publishes only when the value changed (JSON compare). Trackers write into it:
- **AgentTracker.** Follows `host.core.onEvents`. For each live local agent with a `claude.transcript` label, it keeps a `makeReader` offset, `ShellLog` state and subagent metas.
  - It re-reads on turn, status or label change, every 5 s while the agent is working, and on an `fs.watch` of the subagents folder.
  - It throttles to once per second per agent.
  - Peek text is not kept. It is read on demand, cached by `(path, size, mtimeMs)`, and concurrent requests share one promise.
- **GitTracker.** Its places are the space folders of every machine's layout (`readLayout`, plus `doc.get {on}` for remotes) together with live terminal cwds.
  - Facts come from the four ref-only git reads the tree-sidebar uses (`rev-parse --show-toplevel`, `--git-common-dir`, `symbolic-ref -q HEAD`, `rev-list --left-right --count HEAD...@{upstream}`).
  - Local repos refresh on an `fs.watch` of the common git dir, debounced to 1 s.
  - All places refresh every 60 s while streamed.
  - It applies the "unsure → keep last" rule.
- **EzJobs.** Uses `ez job list --json`. It watches `dir` and also polls every 60 s.
  - `data-jobs.json` holds the reported job ids, seeded on the first run so old jobs are never reported.
  - It emits `jobs` and `job-done`/`job-failed` to the hub and to the notifier.
- **Lineage.** Reads `claude-forks.tsv` again when its mtime changes, and attaches the result to summaries and peeks.

### D5. Actions build argv only from the shared model

Each action handler:
1. validates its body against a fixed field list (400 on unknown fields);
2. deduplicates on `(deviceId, requestId)` with a 10-minute in-memory map;
3. builds argv with the shared model;
4. starts terminals with `host.core.call("terminal.run", {argv, cwd, env, labels, keep: true, on})`, where `labels` is `adoption.adoptionLabels(...)` plus `herdr.seen=0` (A4).

Label choice per action:
- **New space**, **resume**: `herdr.space` = the id of the space of that machine's layout that already shows the folder (`worktrees.spaceOf`), else a new `newAdoptionId`; always a new `herdr.tab`; `herdr.space.name`/`herdr.tab.name` only when the person typed them; `herdr.space.parent` when the request names `parent` (a worktree made from a space); `herdr.fresh=phone` only when the space id was newly minted (a reused space gets a new tab, not the mark), so the desktop shows the space at once, marked new, and selects nothing (#3 D7). The ez create's ready terminal counts as newly minted.
- **Agent**, **fork**: `herdr.space` = the space of `address` (its `herdr.space` label, else the pane that shows it in the layout, read-only), a new `herdr.tab`; a fork also sets `herdr.tab.name` = `forkName(<parent tab name>)`.
- The answer names the `space` id, so the phone can open `#/space/<machine>/<space>` (pending until the desktop adopts it) and record a phone-only group for it.

- **New space.** Uses `plan()` from the new-space model.
  - A `kind: "ez"` plan always runs in the background and is built with `plan(choice, {onCreate: "none"})`: `ez --on-create none session new … --background`, without `EZ_HERDR_BACKEND`. `--on-create none` also overrides an `on_create = "herdr"` in the person's ez config, so ez's herdr plugin never opens a second space through `herdr-app do space.new` (#3 D5). The labeled first terminal is the only thing that makes the space.
  - `ez add` (kind `add`) and `ez repo touch` run no on-create step.
  - The host records `{id, jobId, tile, task, name, tab, parent, space, device}` in `data-creates.json`; `space` is minted at once, so the `create` event and the ready push can name it.
  - When EzJobs reports the job done, the host starts the terminal in `madePath`. A create pending for more than 24 h is dropped.
- **Fork.** Uses `forkArgv(transcript, {child: uuid, message, modes: parseModes(claude-sessions.tsv), home})`, with env inheritance off (`inherit: []`). Reading the parent process's env is a desktop concern, and the account env already comes from the transcript path.
  - The terminal is labeled as a tab beside the parent, with the tab name from `forkName`.
  - The host then waits up to 30 s for a terminal whose `claude.transcript` ends in `<child>.jsonl`. A sidekick fork gets its message typed in with `terminal.input`, as the mod does.
  - The forks record is written by the existing SessionStart hook, from `HERDR_FORKED_FROM`.
- **Resume.** Takes `{requestId, machine, id, folder?}` and looks `sessionKey(machine, id)` up in the LRU of the last 500 sessions returned by `/api/chats` (404 when absent). It always resumes on that machine, where the chat's transcript and resume command live:
  - the machine's terminals (core records with that `machine`) go to `plan(..., {machine})`, so a chat already running there gives `{machine, focus}`;
  - the machine's `claude-sessions.tsv` gives the modes (local `fs`, remote `file.read {on}`, path from `parseMachineEnv`); a missing file means "no modes recorded", as on the desktop;
  - the folder (the chat's, or the request's `folder` from "Resume on…") must be under that machine's home and exist there: `fs` locally, `machine.exec ["test", "-d", <folder>]` remotely, before `plan` runs with a `folderExists` over that answer; a missing chat folder falls back to that machine's home, a missing requested `folder` is 400;
  - the terminal starts with `terminal.run {on: machine}` (no `on` for this computer), labeled per the rule above over that machine's layout, and the answer is `{machine, terminal, space}`.
  There is no "same computer only" rule any more: #3 adopts labeled terminals on remote machines exactly as local ones.
- **Watch.** Writes `notify.sentinel(home, terminal)` (mode 600) and sets `herdr.watch=1` (A2). Unwatch removes the file and writes `herdr.watch` empty. Remote terminals are refused, as the mod does. The `watches` fact is every terminal with `herdr.watch=1`, whoever set it.

**Alternative rejected:** asking the desktop app to run its own commands (`herdr-app do space.new`). It needs the desktop running, and it bypasses decision 3: phone-made things appear on the PC through adoption.

### D6. PR fallback poller

The host runs `pr-poller.makePoller({exec, doc, now})` from the shared package (#1 moves the poller there for this).
- `doc` is an adapter over `host.core.call("doc.get"/"doc.set")` with compare-and-set.
- `me` is `host-<machine>`.
- `spaces` is `[]`, and `props.repos` is the doc's current repo slugs, so it never discovers new repos.
- The other `props` are the desktop poller's defaults. #1's `herdr.pull-requests` schema has no settings field; if one is added later (an additive change), the host reads it.

**Deferral:** before the first cycle and after every non-polling cycle, the host attempts a cycle only if `!lease || lease.owner === me || now > lease.expires + ttl`. Once it holds the lease, it renews like any window. A desktop window takes the lease back after the host stops renewing (host stopped or asleep). While both run, whoever holds the live lease keeps it. That is acceptable, because either one writes the same doc.

`gh auth status` is checked on start and every 15 min. If it fails, the host never takes the lease.

### D7. Notifier extensions

New `CommandWatcher` and `JobPushes` feed a shared `deliver(kind, payload builder)`, extracted from `Notifier`. They reuse prefs, hide-text, `atComputer()` and the sender.
- **Command-done.** Remembers the last `notify.done` seq per `machine/address` in `data-commands.json`. A new seq pushes once, even if the label is cleared right after: events are ordered, so the host sees the set.
- **Job pushes.** Use `ez/<jobId>` tags.
- **Tap URLs** (routes of the PWA, #4 D10): command finished → `#/t/<machine>/<address>`; worktree ready → `#/space/<machine>/<space>` for a host create (the phone shows Spaces with the pending card until the desktop adopts it), else `#/spaces`; worktree failed → `#/` (the Inbox, which lists the failed job).

The badge count is unchanged: it counts agents only.

## Risks / Trade-offs

- **[A1–A4 drift: the sibling changes name things differently]** → The host reads the names it needs through one `conventions.ts` that re-exports #1's constants. Task 0.3 re-checks A1–A5 against the merged code before coding starts.
- **[The desktop and the host both take the PR lease after the desktop restarts]** → The lease is compare-and-set in the doc. The host defers for one extra ttl, and the poller already handles a "stolen" lease.
- **[A remote machine is slow or unreachable during a past-chat search]** → One request per machine with a 20 s remote timeout; the phone shows the other machines' results meanwhile and a per-machine "still searching" / "not connected" note.
- **[Host env lacks the user's PATH (launchd), so ez, fr or gh are not found]** → #1's detection falls back to `~/.cargo/bin` for ez and fr; the host's own gh/git check also tries the login shell's PATH. `tools` in the snapshot and `status` say exactly what is missing.
- **[Large transcripts cost CPU while a phone watches]** → Incremental reads, trackers active only while streams are open, and a 1 s per-agent throttle.
- **[Adoption label never honored (desktop closed for days)]** → The terminal still runs in core and the phone can open it. #3 owns adoption on start.
- **[The unrestricted SSH key makes the allow-list a soft boundary]** → Documented here and in host README. Restricting the key (`command="hc connect"`) is a separate pairing change, not this one.
- **[ez background create without the herdr plugin differs from the desktop flow]** → Intended (#3 D5). The host starts the labeled terminal itself, so it works without the desktop and makes exactly one space. The desktop flow is unchanged.

## Migration Plan

- The routes are additive. Old PWAs ignore them, and new PWAs treat 404 as unavailable.
- Push prefs gain two keys that default to on. Stored prefs without them read as on, and nothing is rewritten.
- New state files are created on first use. Deleting them only re-seeds: old ez jobs are treated as seen again, and old `notify.done` values are not pushed, because the seed records the current values.
- Rollback: remove `dataModule` from `modules/index.ts`. The push extensions are guarded by their own module flag, `data.pushes`, in `settings.json`.

## Open Questions

- The `commandDone` push title format for terminals outside any space (desktop closed): `herdr|tN` as the notify model does today, or the folder name. It can be settled while implementing task 7.2 without changing the spec, because the title still comes from the notify model.
