# Design

## Context

See proposal.md for the motivation and specs/ for the behaviour. The viewer side is claude-markdown-viewer's `mobile-viewer` change (`openspec/changes/mobile-viewer/` in that repo). Its design is referred to here as *viewer D1–D9*.

**The host** (`mobile-web/host`):
- It answers a paired device's `/api/*` with a Bearer token. Its data hub keeps one snapshot plus an SSE event stream (`data/hub.ts`: `agents`, `places`, `jobs`, ...).
- Actions take a `requestId`, and a retry within 10 minutes is answered from a cache.
- It runs commands on remote machines through the core's `machine.exec {argv, on}` (`data/exec.ts`), only with argv it builds itself.
- It opens byte tunnels to a machine's loopback ports for web panes (`web/bridge.ts` `routeCommand` and `bridge()`, `web/upstream.ts` `childDuplex`/`dialLocal`).
- The notifier (`push/notifier.ts`) sends `needs-you` and `finished` pushes after a grace period, with tags and the device's Hide agent text choice.

**The app** (`mobile-web/app`):
- Preact with signals, hash routes (`ui/route.ts`).
- `#/t/<machine>/<address>` is the Terminal screen; `#/chat/...` is already taken by past chats.
- Quick replies write bytes to the terminal (`ui/keys.ts` `quickReplyBytes`).
- The service worker precaches the app build (`sw.ts`, workbox).

**The viewer** (after `mobile-viewer`):
- `dist/` is committed in that repo, and `dist/embed/` holds `mountConversation`.
- The daemon accepts `Authorization: Bearer <token>`, serves `/api/s/<id>/...`, `/api/s/<id>/status` and `/api/asks/events`, and `mdp daemon --ensure` prints `{port, token, version, protocol}` (viewer D1, D6, D7, D9).

**Install:** dots' `mdp` package clones the viewer to `~/workspace/personal/claude-markdown-viewer` and links `~/.local/bin/mdp`.

**Sessions:** terminal records carry `session {agent, id}` (the `agent-session` spec, from `core-session-field`). The `claude.transcript` label remains a fallback for cores without it.

## Goals / Non-Goals

**Goals:**
- Read and answer Claude conversations on the phone for every machine the phone knows.
- Keep each machine's daemon token on the computer.
- No new push kinds and no new Inbox groups: asks enrich what is there.
- Every existing path still works when the viewer is missing.

**Non-Goals:**
- Showing past (closed) chats through the conversation screen. `#/chat/...` previews stay as they are; it is a natural follow-up, since the daemon keeps ended sessions.
- Opening a newly started agent on its conversation. Agent launch keeps opening the Terminal screen, because the session doesn't exist until Claude starts.
- Conversations for agents other than Claude.
- Rendering anything about conversations on the host. It only forwards.

## Decisions

### D1. The `mdp/` host module, one daemon link per machine
`host/src/mdp/`:
- `link.ts` keeps, per machine, `{port, token, protocol}` from `mdp daemon --ensure`:
  - run locally with `spawn` for this computer;
  - run through `machine.exec {argv: ["mdp","daemon","--ensure"], on}` for a remote machine. The argv is fixed, which satisfies "no generic exec".
  - A missing binary sets the tool state `mdp: missing`. Any other failure gives `unreachable`, retried with a backoff of 5 s, 30 s, then 2 min.
- `dial(machine)` returns a `Duplex` to the daemon:
  - this computer: `dialLocal(127.0.0.1, port)`;
  - remote: `childDuplex` over `routeCommand(route, bridge("127.0.0.1", port))`, the same code web panes use.
- On top of that duplex, a small HTTP client (Node `http.request` with `createConnection`) sends `Host: 127.0.0.1:<port>` and `Authorization: Bearer <token>`.
- A 401 or a refused connection runs `--ensure` once more and retries once.

*Alternative:* reuse the web-pane proxy, so the phone opens the daemon's page. Rejected: that is the full-page path this change replaces, and it would hand the phone the daemon's token in a cookie.

### D2. Session mapping
`sessionOf(terminal)`:
- `terminal.session?.agent === "claude"` gives `terminal.session.id`;
- otherwise, the base name of `labels["claude.transcript"]`, checked with `peek.ts`'s `transcriptPath` rules and stripped of `.jsonl`;
- otherwise, `no-session`.

The agent counts as Claude by the same detection the agent model uses for its program.

The result feeds the snapshot's `conversation` field. Availability is `available` only after the machine's link is up and `GET /api/s/<id>/status` says `known`. It is cached per terminal and refreshed when the label or session changes, or when the link changes state.

### D3. Proxy routes
`/api/mdp/:machine/:address/*`. The host resolves the address to a terminal and a session (D2), then maps an allow-list:

| Phone path | Daemon path |
|---|---|
| `index`, `t/:n.:rev`, `blob/:hash`, `file?path=` | `/api/s/<sid>/…` (GET) |
| `events?since=` | `/api/s/<sid>/events` (SSE, streamed) |
| `draft` (GET, POST), `submit` (POST) | `/api/s/<sid>/draft`, `/submit` |
| `asks/:askId/answer` (POST) | `/api/s/<sid>/asks/:askId/answer` |

- Anything else gets 404, with no daemon contact.
- Response headers are filtered to `content-type`, `etag`, `cache-control` and `content-encoding`. Set-Cookie and anything carrying the token are dropped.
- POSTs need a `requestId` and use the host's existing action cache (`requestId`, 10 minutes).
- The SSE response is piped with backpressure, and upstream is destroyed on the phone's `close`.

The phone addresses agents by terminal and never by session id, so the session the host serves is always the terminal's own (spec: "Phone names another session").

### D4. The asks follower feeding the notifier and the Inbox
For each machine with a link up, the host keeps one `GET /api/asks/events` stream open, with a reconnect backoff.
- Open asks live in a map from `machine/address` (through the session) to a list of `{id, kind, summary, choices?}`.
- The hub publishes them as an `asks` field on the agent's summary, so the Inbox can render quick choices with no extra fetch.
- `choices` is set only for a single-question, single-select ask and for permission asks. Those are what the Inbox can answer in one tap.
- **Notifier:**
  - the `needs-you` body uses the open ask's summary when there is one;
  - the URL becomes `#/c/<machine>/<address>?ask=<id>` for an ask, `#/c/...` for any other Claude agent with a conversation, and `#/t/...` otherwise.

The tag, the grace period, the "someone is at the computer" wait and Hide agent text are unchanged. The ask doesn't trigger a push by itself: the agent's `blocked` status still does, so there is exactly one push per episode, as today.

*Alternative:* a new `ask` push kind. Rejected: the person asked to reuse the existing alerts, and it would double-push alongside needs-you.

### D5. The conversation screen
- Route `{name: "conversation", machineId, address, ask?}` for `#/c/<m>/<a>[?ask=]`.
- `ConversationScreen.tsx` mounts `mountConversation(el, {transport, layout: "phone", actions, on})` in an effect, and unmounts on leave.
- `transport` (`ui/conversation-transport.ts`) implements the viewer's `Transport`:
  - `fetch` goes to `/api/mdp/<m>/<a>/<path>` with the device token;
  - `events` uses the app's existing authenticated SSE-over-fetch reader.
- `actions`: Terminal opens `#/t/<m>/<a>`, and `⋯` opens the agent sheet.
- `on.ask` keeps the route's `ask` in step; `on.unavailable` shows the reason, with a Terminal action.
- **What the embed expects** (from the viewer's group 6):
  - it scrolls the window and uses fixed positioning, so the conversation screen mounts it at the top of the viewport with no scrolling ancestor and no app tab bar over it;
  - only one instance can be mounted at a time;
  - it uses its built-in palettes, because the user's theme and custom CSS aren't served through the session API yet.
- **Scroll position:** switching to the terminal keeps the conversation mounted. The Terminal screen opens as a fixed full-screen layer over it, so the window's scroll, and with it the conversation's place, is untouched. Coming back removes the layer. Leaving to any other screen unmounts the conversation.
- **Tap targets:** the app's open-agent helper becomes `openAgent(machine, address)`. It picks `#/c` when the snapshot says `conversation.available`, else `#/t`. Inbox rows, Spaces rows, the Space screen, Search results, push URLs and the Chats tab go through it. In Chats, a running chat's row resolves to its agent's terminal (the chat model's running `machine`/`address`): with a conversation available, the tap goes straight to `#/c`, otherwise it opens the conversation sheet as today. The sheet's Open uses `openAgent` too.
- The Terminal header gains a Conversation action when the conversation is available.

### D6. Packaging the embed
- **While the viewer's `mobile-viewer` work is uncommitted**, the app depends on the working copy: `"claude-markdown-viewer": "file:../../../claude-markdown-viewer"` (relative to `mobile-web/app` in the worktree, so it reaches `~/workspace/personal/claude-markdown-viewer`). The viewer's `dist/embed/` must be rebuilt (`npm run build:embed` there) after any viewer change. Once the viewer is committed and pushed, the dependency switches to the pinned git commit below (task 5.3).
- `mobile-web/app/package.json` then pins a codeload tarball of a full commit, `"claude-markdown-viewer": "https://codeload.github.com/ofirgall/claude-markdown-viewer/tar.gz/<sha>"` (npm records an https URL with an integrity hash; a `github:` or `git+https` spec is stored as `git+ssh`, which needs an SSH key in CI), and imports `claude-markdown-viewer/embed` (an `exports` entry pointing at the committed `dist/embed/index.js`).
- The app's Vite build picks up the embed's worker and lazy chunks as assets, and the workbox precache list includes them. For local development, `npm link` against the clone.
- dots' `herdr-app` package `requires` `mdp`, so every machine that builds the app also has `mdp`. The commit pin is raised with the viewer's releases, as `min_rev` is today.

*Alternative:* `file:../../../claude-markdown-viewer`. Rejected: herdr-app's CI and any clone outside `~/workspace/personal` would break.

*Alternative:* load the embed from the daemon at runtime. Rejected in viewer D1.

### D7. Answering from the Inbox
Tapping a choice on a needs-you row posts to `asks/:askId/answer` through the proxy, with `{answer, from: "phone", requestId}`. The status codes map like this:
- 200: the row leaves Needs you when the agent's status changes;
- 409 or 410: a toast says "Already answered on the computer" or "Question was cancelled";
- 503 `no_waiter`: a toast, and the y / n / continue fallback is offered.

Rows with no `choices` show Answer, which opens `#/c/...?ask=<id>`.

## Risks / Trade-offs

- [A remote machine's daemon is on an older viewer without asks or Bearer access] → `--ensure` without `protocol` counts as `unreachable: viewer too old`. The snapshot gives the reason, and the agent opens its terminal.
- [Each proxied request to a remote machine pays for a tunnel] → Keep one keep-alive tunnel per machine for the HTTP client, plus one per open SSE stream. Close idle tunnels after 60 s.
- [One asks stream per machine, kept open while the host runs] → Small: one long-lived SSE stream per machine, the same order as the hub's existing core follow. It is restarted with the link.
- [The tap-behaviour change surprises muscle memory] → The Terminal action is one tap away in the conversation header.
- [A remote machine runs a core without the `session` field] → The label fallback (D2) covers it.
- [The embed's bundle size inflates the app's first install] → Mermaid and highlight.js stay lazy chunks, precached on idle after install rather than blocking it.

## Migration Plan

1. The viewer's `mobile-viewer` lands, then the dots `mdp` pin is raised on every machine.
2. Ship the host's `mdp/` module (D1–D4). Until it lands, the app's snapshot has no `conversation` fields, and every tap opens the terminal as today.
3. Ship the app (D5–D7) and the dots `herdr-app` package change (`requires` `mdp`, plus the dependency pin).
4. Rollback: revert the app, and taps open terminals again. The host's extra routes are unused by an older app.
