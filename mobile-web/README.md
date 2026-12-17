# Herdr mobile web

An open PWA for watching and driving your Herdr agents from a phone. It shows
the agents running on your machines grouped by what needs you, lets you answer
a blocked agent, open a terminal, browse spaces and start a new agent. It works
with any [herdr-core](https://github.com/herdrdev/herdr-core) you can SSH to.

## How it works

A browser cannot open raw TCP, so SSH runs inside the page and a small relay
carries its bytes.

```
phone (PWA, SSH client in the page)
   │  wss  (WebSocket, token)
   ▼
relay ── tcp ──► sshd on the machine ──► hc connect ──► herdr-core
```

The page logs in with its own key, runs `hc connect` on the machine, and speaks
the same framed protocol the desktop app uses (`app/src/core/README.md`).

## Security model

- The SSH key is generated on the phone: a non-extractable WebCrypto Ed25519
  key kept in IndexedDB. The private half never leaves the device; you add the
  public half to the machine's `authorized_keys`.
- Host keys are pinned: the first connect shows the machine's SHA256
  fingerprint to accept; a later change is refused, not silently trusted.
  A paired computer arrives with the fingerprints in its `known_hosts` pinned
  as a set: any of them connects without
  asking, any other key is refused as changed. Other machines are reached
  through that computer's herdr-core, so the phone's key lives only on the
  computer and revoking a phone is local.
- The relay sees only encrypted SSH bytes. It needs a shared token and only
  connects to the `host:port` pairs on its allow list (`relay/README.md`).
- The app reads the machine's layout and space-meta documents and never writes them. Its one write is the
  `herdr.conversations` document (how you organised your chats: groups, nesting, pins, archive), always
  compare-and-set (`app/src/core/doc-write.ts`).
- Web panes: pages are served from a separate origin (its own port), so they
  can't read the device token or call the host API. See below.

## Requirements

- herdr-core at or above the version in `app/src/core/core-version.ts`.
- `hc` installed on the machine, found on the SSH login shell's PATH or at
  `~/.local/bin/hc` (where the core installer puts it).
- `sshd` with public-key login for your user.
- Node.js to build, and to run the host service or the relay.
- Optional, on each machine whose agents you use from the phone (found on the
  PATH, then `~/.cargo/bin`; a machine without one just loses that feature, with
  an install hint): [`ez`](https://github.com/KoalaVim/ez-workspaces) 1.0.0 or
  newer for the project list and new spaces from projects and worktrees, and `fr`
  (fast-resume) 2.17.0 or newer for searching and resuming past chats. The
  minimums live in `shared/agent-model/tools.js`.

## Fast setup: host service

The host service ([host/README.md](host/README.md)) runs on the computer where
Herdr runs. It serves the app, relays SSH and pairs your phone, over your
tailnet, with no token to copy and no key to paste. It needs
[Tailscale](https://tailscale.com) on the computer and the phone (with HTTPS
certificates on for your tailnet), `hc`, `sshd` for a shell on that computer,
and Node.js.

1. On the computer, from the repository root:

   ```sh
   (cd mobile-web/app && npm ci && npm run build)
   just mobile-host start
   ```

   It checks everything, starts the host, publishes it with `tailscale serve`
   (never `funnel`) and prints the URL and a QR code.
2. On the phone, open that URL and choose Add to Home Screen. Open the
   installed app.
3. On the computer run `just mobile-host pair`. It prints a code. Enter the
   code in the installed app, check that the key fingerprint on both screens
   matches, and answer `y`. The phone now has this computer, with its host key
   pinned, and reaches every other machine your herdr-core knows through it. Then turn on
   notifications in the app's Settings (the gear on Machines).

`just mobile-host start --service` keeps it running across logins,
`devices` and `revoke <name>` manage phones, `push-test` sends a test
notification. Everything is in [host/README.md](host/README.md).

## Web panes on the phone

Spaces lists a tab's web panes (the pages `mdp` and your dev servers open in
Herdr) next to its terminals. Tapping one opens the page full screen in the
app (Back, Reload, Open in Safari), with live updates: server-sent events,
chunked responses and WebSockets (hot reload) work. This needs the host
service; its web origin is `https://<tailnet name>:8444` (`--web-port`),
published by `start` next to the app. Pages on `localhost` of this computer and
of machines reached through it (over ssh, as the desktop app does) work; the
host only serves a port a web pane in that machine's layout names. Details and
the security notes are in [host/README.md](host/README.md#web-origin-web-panes-on-the-phone).

Limits: a `file://` page or a private non-localhost address shows "Open on
your computer"; a public `https://` page opens directly; `https` pages on
`localhost` aren't proxied; phones without the host (hand-added machines) show
the row disabled; a restarted host or a taken web port shows web panes as
unavailable until `start` runs again (with another `--web-port` if needed);
two pages open at once in separate browser tabs share one cookie.

## On the phone

Five tabs: **Inbox** (who needs you, by urgency), **Chats** (every conversation, the
start tab), **Spaces** (the computer's sidebar as a tree), **PRs** and **Search**,
with `+` between Chats and Spaces. A machine chip in every header opens Machines
(connection state, counts); Settings is behind the gear. The app opens on Chats
(`#/`); the Inbox is `#/inbox`.

- **Chats.** Conversations, not spaces: the same cards as Spaces (a header band with the
  name and a kind tag: `pins`, `repo`, `mine`, `archived`, `offline`; connectors for nesting; the
  ctrl+N number of each running chat; closed chats hollow and dimmed) built by the shared
  model (`shared/agent-model/conversations.js`), so the desktop's Chats view shows the same groups,
  nesting, order and numbers. Per machine: Pinned, your groups, one card per repo (worktrees under
  their repo), Archived (folded). Closed chats are fr's sessions of the last 14 days (10 per card, then
  "Show N more"; "Show older" widens the window); an offline machine keeps its last list, greyed.
  Needs the host for the closed chats (fr, `GET /api/chats/recent`); running chats come from the core.
  - Tap a row: the conversation sheet (status, fork origin, group, machine, folder, branch, agent,
    last prompt and reply, **Open** or **Resume**). Resume opens a tab in the open space for the
    chat's folder, else a new space; a chat whose worktree folder is gone says it recreates the
    worktree first and asks where the branch points (local branch, origin branch, new from the default
    branch, or another ref you type).
  - Long-press (or `⋯`): Details, Open terminal, Pin, Rename, Move to group, Nest under, Archive
    (closes the pane; asks first while the agent is working or blocked). These write
    `herdr.conversations` on the chat's own machine.
  - Tap a card header to fold it; long-press it for Rename, New group, Move up/down, Minimize, Delete
    (renaming a repo card makes it your own group). Folds are kept on this phone.

- **Inbox.** Agents grouped Needs you / Working / Done / Idle, across machines,
  with quick replies on blocked ones. Swipe left (or the agent sheet's Pin) pins the
  conversation in `herdr.conversations`, the same pin the Chats tab's Pinned card shows; an agent that reports
  no session can't be pinned. Also a failed worktree job ("Couldn't
  create <name>", the error, View log, Dismiss) and a watched command that
  finished: exit 0 under Done, non-zero under Needs you. Dismissals are kept on
  this phone.
- **Spaces tree.** Groups, nesting (worktrees under their repo's space), "+N
  more", blocked counts that climb to folded parents, PR tokens, subagent and
  shell chips, review progress, the dashed creating row of a worktree being made
  and the green "new" card of a space made from the phone.
- **Agent sheet** (long-press a row or `⋯`): the agent's recent turns, status,
  model, branch, activity and lineage, then Open terminal, Show in Spaces, Pin,
  Fork (Claude), and Notify when its command finishes. Text needs the host.
- **Space screen** (`#/space/<machine>/<space>`): a space's tabs, terminals and
  web panes; tap a tab for its sheet, `+` starts an agent there.
- **Sheets.** Space, tab, PR and review-thread sheets; New (`+`: New space, New
  agent, Resume a past chat, New worktree, Open a worktree, Add a machine);
  reset phone layout.
- **PRs.** Every open PR on your repos grouped by repo (checks, review, threads,
  conflicts) with the poller's state; a PR's sheet lists checks and threads.
- **Phone layout** (Arrange): reorder, group, pin, minimize or hide spaces for
  this phone. **These changes are stored on the phone and never touch the PC**:
  nothing is written to the desktop's layout, and Settings → Reset to PC layout
  drops them.
- **Watching.** "Notify when its command finishes" on the agent sheet or the
  terminal header watches a terminal (needs the host and the desktop's notify
  shell hook). The bell marks watched rows; the finish is a push, an Inbox row
  and, on a failure, a Needs-you row.
- **New space.** `+` → New space: pick an agent tile (or Terminal), a machine and
  a folder, an optional first message, and for a git repo a branch (made through
  `ez` in the background: a creating row, then the new space; a failure is a push
  and an Inbox row). Nothing changes the desktop's selected space, tab or focus,
  and the new space is marked new there until you open it.
- **Worktrees.** New worktree of a repo (`ez`), or open an existing checkout;
  worktree spaces nest under their repo.
- **Fork.** The agent sheet's Fork opens a copy of a Claude chat as a new tab of
  the same space on the desktop, with an optional first message.
- **Past chats.** Search → Past chats searches every machine's chats (`fr`) and
  Resume opens a space on the chat's own machine.

### What the desktop must run

Spaces, tabs and terminals the phone starts become real desktop spaces only if
the desktop runs a Herdr app that adopts labeled terminals into its layout (the
`desktop-adopt-phone-spaces` change: it reads `herdr.space`, `herdr.tab`,
`herdr.space.name`, `herdr.space.parent` and `herdr.fresh`, and its sidebar mod
clears the "new" mark when the space is first selected there). Without it a
started agent still runs and shows in the Inbox, but no space appears on the
desktop. The host service (see below) must run on the paired computer for agent
text, git facts, `ez` and `fr` features, past chats, watching and the new push
kinds; without it the app still shows spaces, the Inbox, PRs and Open now, and
each missing feature says why.

## Data from the host

Besides the relay and pairing, the host service reads what the phone cannot
(transcripts, git, `ez`, `fr`) and starts things on your behalf. All routes need
a paired device (`Authorization: Bearer <device token>`); an old host answers
404, which the app treats as "feature not available".

| Route | Answers |
|---|---|
| `GET /api/data/snapshot` | everything the host knows: tools, agents, places, jobs, creates, watches, PR poller, the actions it serves |
| `GET /api/data/events` | the same as a server-sent event stream (`fetch` with Bearer): starts with `snapshot`, then `agent`, `agent-gone`, `place`, `jobs`, `job-done`, `job-failed`, `create`, `watches`, `tools`, `pr-poller`; each has a growing `seq`; reconnect to resync |
| `GET /api/agents/:machine/:address/peek` | an agent's recent turns, subagents, shells and lineage (this computer) |
| `GET /api/places` | git facts for a folder (`machine`, `folder`) |
| `GET /api/projects` | `ez` repos and workspaces |
| `GET /api/projects/branches` | a repo's branches (`repo`) |
| `GET /api/worktrees` | every checkout of the repo holding a folder |
| `GET /api/new-space/options` | tiles, cards, a suggested branch and `ez` state for a machine |
| `GET /api/chats` | past chats of one machine (`machine`, `q`, `agent`, `account`, `offset`) |
| `GET /api/chats/recent` | the Chats tab's feed for one machine (`machine`, `days`): every session of the last `days` days (default 14) with the fork lineage and the git repo of each folder |
| `GET /api/chats/worktree` | where a deleted worktree's branch can point (`machine`, `id`): local branch, its remote, a new branch from the default, another ref |
| `GET /api/chats/:machine/:id` | a chat's preview |
| `POST /api/actions/new-space` | a terminal in a new space, focus of an existing one, or `{creating}` for a new branch |
| `POST /api/actions/agent` | start an agent beside a terminal |
| `POST /api/actions/fork` | fork a Claude chat into a new tab |
| `POST /api/actions/resume` | resume a past chat on its own machine; with `worktree` (and `ref`) it recreates a deleted worktree first |
| `POST /api/notify/watch` | watch a terminal's command and push when it ends |
| `DELETE /api/notify/watch/:machine/:address` | stop watching |

Actions take a `requestId` (a retry within 10 minutes returns the first answer)
and only fixed fields. The terminals they start carry the adoption labels, so
the desktop app places them in its layout; nothing here edits a layout. The
snapshot's `actions` lists the actions this host serves; the app offers only
those. Trackers (transcripts, git) run only while an event stream is open, plus
a minute.

`ez`, `fr` and `gh` are optional, each on its own: without `ez` there is no
project list or new worktree (a new space from a folder still works); without
`fr` on a machine, past chats there show an install hint; without `gh` the host
never takes over pull-request polling from the desktop app. `git` shows
branches and worktree facts. The snapshot's `tools` and `machineTools` say what
is missing.

### Push notifications

Besides "needs you" and "finished", the host pushes:

- **Command done** for a terminal you watch (`POST /api/notify/watch`, or the
  desktop's watch): once per run, with the exit status. Tap opens the terminal.
- **ez job ready / failed** for a worktree you started from the phone ("<name>
  is ready", "Couldn't create <name>"). Tap opens its space, or the Inbox for a
  failure. Jobs that ended before the host first looked make no push.

Both honor "Hide agent text" and the quiet period while someone uses the
computer. Preferences: `GET`/`PUT /api/push/prefs` with `needsYou`, `finished`,
`hideText`, `commandDone` and `ezJobs` (the last two default to on).

## Alternative: standalone relay

Without the host service (no Tailscale, or a relay on a server) you host the
relay and the app yourself and add each machine by hand. No push notifications.

Relay: see [relay/README.md](relay/README.md) (env, systemd, Docker, TLS).
Browsers on https pages need `wss://`, so put it behind a TLS proxy.

```sh
cd relay && npm ci
RELAY_TOKEN=change-me RELAY_ALLOW=vps.example.com:22 npm start
```

App: build and serve `app/dist` as static files over HTTPS (needed for
WebCrypto and the install prompt). It may share an origin with the relay or not.

```sh
cd app && npm ci && npm run build
```

Open it on the phone, choose "Add to Home Screen", then Add machine with the
host, user, SSH port, relay URL and relay token.

### Add your phone's key to a machine

Add machine shows the phone's public key (`ssh-ed25519 ... herdr-<device>`).
Copy it, then on the machine:

```sh
echo 'ssh-ed25519 AAAA... herdr-phone' >> ~/.ssh/authorized_keys
```

Then press "Test and save". (For this computer, `pair` does it for you; machines
behind a paired computer need no key at all.)

## Development

```sh
cd app && npm ci
npm run dev          # Vite dev server
npm run dev:demo     # same, with a built-in fake herdr-core (no relay or machine needed)
                     # /?demo=onboard&reset: a fresh phone with a fake host (pair with DEMO-CODE;
                     # NOPE-NOPE is declined, 9999-9999 locked); &standalone=0&ios=1, &perm=denied,
                     # &secure=0 and &nohost show the other onboarding and Settings states
                     # the demo opens on Chats: vps has a pinned chat, a group with a fork and a manual child,
                     # a gone worktree to recreate, an archived chat and older chats behind "Show older"; mac has no fr
npm test             # unit tests and the end-to-end walkthrough (test/e2e)
npm run typecheck
```

From the repository root, `just mobile-test` runs the relay, app and host tests.
`app/test/e2e/walkthrough.test.ts` wires the real relay, a real ssh2 server, the
real SSH client and the machine/session layer to an in-process fake core.
`host/test/e2e/host-walkthrough.test.ts` does the same for the host service:
start, pair, connect through `/ssh` with the device token, one push for a
blocked agent, revoke.

## Known limits

- The host service is for macOS and Linux computers (no Windows host yet) and
  needs Tailscale. A phone pairs with one computer.
- Push notifications need the host service: a phone paired with it turns them
  on in Settings. Without it, the app shows state only while it is open. They
  cover the agents herdr-core on that computer knows (including remote machines
  it forwards), and only while the host runs; on iOS the app must be on the Home
  Screen. The push services (Apple, Google) see only encrypted payloads, and
  "Hide agent text" keeps agent text out of notifications entirely.
- The phone never edits the desktop's layout: spaces and tabs are made through adoption by the desktop, and renaming, closing or moving them is done there. Phone layout changes stay on the phone. How you organise chats (Chats tab) is the exception: it is shared, so the desktop shows it too.
- iOS drops sockets when the app is in the background. The app reconnects and
  resubscribes when you return to it.
- The SSH layer, pairing and push are tested end to end in Node (and the host
  live on a Mac over Tailscale); the check on a real iPhone and Android browser
  is still pending.

## Plan

The design and specs are in
[openspec/changes/add-mobile-web-mvp](../openspec/changes/add-mobile-web-mvp/)
and [add-mobile-onboarding-and-push](../openspec/changes/add-mobile-onboarding-and-push/).
