# Proposal

## Why

The phone shows only what herdr-core gives it: terminals, labels and docs. Most of what the user's desktop mods show comes from files and tools on the computer: transcript tails (last prompt, reply, recap, model, context), subagent and shell activity, git branch and ahead/behind, fork lineage, ez projects and background jobs, fr past-chat search, and watched commands. The phone also cannot do the computer-side actions the desktop does: new space through ez, fork, resume, watch a command. The mobile-feature-parity change (#4) needs one defined source for all of it. The host service already runs on that computer, keeps a core connection, and authenticates paired devices, so it is the right place to serve it.

## What Changes

- New host module `data` (`mobile-web/host/src/data/`): a device-authenticated JSON API and one event stream under `/api/data/*` and related routes. It serves the read-only facts above for this computer, and for remote machines where the desktop also reads them (git, through the core's `machine.exec` with `on`). fr past-chat search, chat preview and resume also cover remote machines: fr and each machine's session data live on that machine, so the host runs fr there through the computer's core (`machine.exec` / `file.read` with `on`), with fr detected per machine.
- The phone never calls `machine.exec` or `file.read` itself and never sends a command line. Every computer-side action is a named, allow-listed endpoint with checked parameters. The host builds the argv from the shared pure model, not from phone input.
- Actions the host runs for the phone:
  - new space (plain folder, or a branch through `ez session new --background`, then the first terminal);
  - start an agent with a first message, using the `on_new_space` tile logic;
  - fork a Claude chat as a new tab, never a split;
  - resume a past chat found through fr, on the machine where the chat lives (this computer or a remote one), in its folder or another folder on that machine;
  - watch a terminal's command, and stop watching it.
  The host starts kept terminals with core `terminal.run` and marks them with the adoption labels that desktop-adopt-phone-spaces (#3) defines (`herdr.space`/`herdr.tab` with fresh ids, optional `herdr.space.name`, `herdr.tab.name`, `herdr.space.parent`). A terminal that makes a new space also carries `herdr.fresh=phone`, so the desktop shows the space at once, marked new, without changing its selected space, tab or keyboard focus (#3 D7). ez creates run with `--on-create none`, so ez's herdr plugin never opens a second space. The host never writes the `herdr-app` layout doc or `herdr.space-meta`.
- Read routes the phone's screens need beyond the facts above: a past-chat preview (`GET /api/chats/:machine/:id`), a repository's checkouts (`GET /api/worktrees`), and, in the snapshot, the list of actions this host serves (`actions`), so the phone offers only those.
- Pull requests: the phone reads the `herdr.pull-requests` doc directly over its own core connection. The host becomes a fallback poller under the doc's existing lease. It polls only after the desktop's lease has stayed expired for a grace period (desktop closed), so the doc stays fresh while the desktop is closed.
- The push notifier gains three kinds: **command finished** (a watched terminal's `notify.done`), **worktree ready** and **worktree failed** (ez create jobs). Each gets a per-device preference that defaults to on, hide-text, one push per event, and the away-from-computer wait.
- Pure logic is imported from the shared-agent-model package (#1), never copied. ez and fr are optional at runtime, and fr per machine: when either is missing (or fr is missing or too old on one machine), its endpoints answer `unavailable` with a reason for that machine, and everything else keeps working.
- Out of scope: worktree removal, desktop-app commands (rename, close, minimize, move tab, group edits), the diff/changes view, PR push notifications, ez session notes, and any herdr-core change.

## Depends on / Consumed by

- **Depends on:** shared-agent-model (#1): the modules and names in its design D5 (including `pr-poller`, `worktrees`, `adoption`, `notify.sentinel`/`titleFor`), `herdr.*` docs and labels, `tools.makeTools`. desktop-adopt-phone-spaces (#3): the label contract the actions follow. The in-flight add-mobile-onboarding-and-push: the push notifier this change extends.
- **Consumed by:** mobile-feature-parity (#4), through the routes, events, snapshot fields and push URLs in design.md D3 and D7.
- **Implementation order:** #1 → #3 and #2 (in parallel) → #4. This change starts coding once #1's package and conventions land; it can be built while #3 is, because it only sets labels. Its end-to-end check with a desktop (#3 task 5.4) waits for both.

## Capabilities

### New Capabilities
- `mobile-web/host-data-api`: the contract of the host's data surface: device auth, the `machine` parameter, the served-actions list, availability and degradation (core down, ez/fr/gh missing, remote machine), caching and refresh, size limits, and the `snapshot` + streamed `events` model the phone stays current with.
- `mobile-web/agent-insight`: per-agent facts the host reads from transcripts and state files: peek (title, last prompt, last reply, recap, model, context, branch, folder), activity (subagents and background shells), and fork lineage.
- `mobile-web/project-data`: per-place git facts (branch, ahead/behind, repo, linked worktree), ez repos, workspaces, branches and background create jobs, the new-space options (tiles and project cards), a repository's checkouts, and fr past-chat search and preview on every machine.
- `mobile-web/host-actions`: the allow-listed computer-side actions for the phone: new space, start agent, fork, resume (on the chat's machine), watch or unwatch a command. Covers what each may run, how its terminals are labeled for desktop adoption and the new-space mark, and how it reports progress and errors.
- `mobile-web/pull-request-polling`: the host as a lease-respecting fallback poller of the `herdr.pull-requests` doc.

### Modified Capabilities
- `mobile-web/push-notifications`: adds command-finished, worktree-ready and worktree-failed pushes and their device preferences. This capability comes from the in-flight change add-mobile-onboarding-and-push and is not yet under `openspec/specs/`. This delta only adds requirements; the existing needs-you and finished requirements stay as they are.

## Impact

- **Code**:
  - `mobile-web/host/src/data/*`: new module, registered with one line in `modules/index.ts`.
  - `push/notifier.ts`, `push/store.ts`, `push/routes.ts`: new kinds and preferences.
  - `router.ts` and `http.ts`: a streaming route kind, for the event stream.
  - `mobile-web/app/src/host/api.ts`: typed client methods. The screens that use them belong to #4.
- **APIs**: new device-auth routes under `/api/data`, `/api/agents`, `/api/places`, `/api/projects`, `/api/worktrees`, `/api/new-space`, `/api/chats`, `/api/actions`, and `/api/notify`. Push prefs gain `commandDone` and `ezJobs`. Old phones ignore the new fields, and old hosts answer 404, which the PWA treats as "feature unavailable".
- **State** (host folder, mode 600):
  - `data-jobs.json`: ez jobs already reported;
  - `data-creates.json`: creates the host started and must finish after a restart;
  - `data-commands.json`: last `notify.done` seq pushed per terminal.
- **Dependencies**:
  - shared-agent-model (#1): pure modules, `herdr.*` names, ez/fr detection;
  - desktop-adopt-phone-spaces (#3): the adoption label;
  - mobile-feature-parity (#4) consumes this API.
  - External tools on the computer: `ez`, `fr`, `gh` and `git`; `fr` (and `git`) on remote machines too. All are optional at runtime.
- **Approval**: none extra for the core. The host runs outside the app's core, and no herdr-core change is needed. The shared package and the `herdr.*` names need Can's approval through #1.
- **Security**: no generic exec or file-read endpoint is added. Paths and arguments come from core records, the shared model and fixed tool argv, never from phone text, except the values the endpoints name: branch, message, query, a machine name from `machine.list`, and a folder checked to exist under that machine's home. Remote fr runs are fixed argv (`searchArgs`) through `machine.exec`, and remote files read are only that machine's `claude-sessions.tsv`.

- **Approval (task 0.1), 2026-12-17:** fork-only project (`ofirgall/herdr-app`), no upstream approval needed. #1 is merged on `feat/shared-agent-model`; #3's adoption contract is fixed in its design.
