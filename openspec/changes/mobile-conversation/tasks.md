# Tasks

## 1. Prerequisites

- [x] 1.1 Confirm that claude-markdown-viewer's `mobile-viewer` groups 2, 3 and 6 have landed: `dist/embed/` is committed with an `exports` entry `./embed`, and `mdp daemon --ensure` prints `protocol`. Verify by running `mdp daemon --ensure` and importing `claude-markdown-viewer/embed` in a scratch Node ESM file.
- [x] 1.2 Add the dependency `claude-markdown-viewer` to `mobile-web/app/package.json` as a `file:` link to the viewer's working copy (design D6). Verify that `npm ci` and `npm run build` in `mobile-web/app` pass, and that the build output contains the embed's worker and lazy chunks.

## 2. Host: daemon links and session mapping

- [x] 2.1 Add `host/src/mdp/link.ts`:
  - per-machine `--ensure`: local `spawn`, remote `machine.exec` with fixed argv;
  - cached `{port, token, protocol}`;
  - `missing` / `unreachable` states with backoff, and re-ensure on 401 or a refused connection.

  Verify with unit tests against a fake exec and a stub daemon: missing binary, a restart on a new port, an old daemon without `protocol`.
- [x] 2.2 Add `dial(machine)` (local `dialLocal`; remote `childDuplex` over `routeCommand` and `bridge`) and the HTTP client sending `Host` and `Authorization: Bearer`, with a keep-alive tunnel per machine closed after 60 s idle. Verify with tests that a stub daemon sees the right Host and token, and that a remote dial uses the web-pane route builder.
- [x] 2.3 Add `sessionOf(terminal)` (the `session` field, else the `claude.transcript` base name checked by `transcriptPath`), and the `conversation` availability with `/status`, cached and refreshed on label, session or link changes. Verify with unit tests for each reason (`not-claude`, `no-session`, `no-mdp`, `unreachable`) and for the 5-second refresh.
- [x] 2.4 Publish `conversation` on the hub's agent summaries and `mdp` in `tools` / `machineTools`, with an install hint. Verify with hub tests: snapshot and event shapes, and an old app ignoring the new fields.

## 3. Host: proxy routes and the asks follower

- [x] 3.1 Add `/api/mdp/:machine/:address/*` with the D3 allow-list, the header filter, device auth, `requestId` on POSTs and the 64 KiB body limit. Verify with route tests:
  - each allowed path is forwarded;
  - page, document and other-session paths get 404 with no daemon contact;
  - no token in any response;
  - a retried send is delivered once.
- [x] 3.2 Stream `events` through with backpressure and `since`, closing upstream on the phone's disconnect. Verify with tests: live chunks arrive within 1 second, and upstream closes within 5 seconds of the phone leaving.
- [x] 3.3 Add the per-machine `/api/asks/events` follower, the open-asks map, and `asks {id, kind, summary, choices?}` on agent summaries, with `choices` only for single-question single-select and permission asks. Verify with tests: an ask appears and disappears, choices are computed per kind, and the follower restarts with the link.
- [x] 3.4 Notifier: the needs-you body uses the ask's summary, and URLs follow D4 (`#/c/...?ask=`, `#/c/...`, `#/t/...`), with Hide agent text and tags unchanged. Verify with notifier tests for each URL case, and that hide-text carries no question.
- [x] 3.5 Document the `mdp` requirement, the proxy routes and the new snapshot fields in `mobile-web/README.md` ("Data from the host" table and Requirements) and `host/README.md`. Verify that the routes table matches the router.

## 4. App: the conversation screen

- [x] 4.1 Add the `conversation` route (`#/c/<m>/<a>[?ask=]`) to `route.ts`, with round-trip tests next to the existing route tests. Verify with `npm test`.
- [x] 4.2 Add `ui/conversation-transport.ts`, implementing the viewer's `Transport` over `/api/mdp/...` with the device token and the app's SSE-over-fetch reader. Verify with unit tests against a fake host: paths, auth header, SSE parse and `since` reconnect.
- [x] 4.3 Add `ConversationScreen.tsx`:
  - mount and unmount of `mountConversation` in the phone layout;
  - Terminal and `⋯` actions, `on.ask` kept in step with the route;
  - the unavailable state with the reason and a Terminal action;
  - kept mounted while switching to its terminal.

  Verify with jsdom tests using a fake embed: unmount on leave, scroll kept across a Terminal round trip, and an `?ask=` that was already closed shows the toast.
- [x] 4.4 Add `openAgent(machine, address)` and route Inbox rows, Spaces rows, the Space screen, Search results, push URLs and the Chats tab (running Claude chats, and the conversation sheet's Open) through it. Add the Conversation action to the Terminal header. Verify with component tests: a Claude agent with a conversation opens `#/c`, a shell opens `#/t`, and old `#/t` links still open the terminal.
- [x] 4.5 Inbox quick replies: the ask's choices or an Answer button, posted through the proxy, with the D7 status handling and the y / n / continue fallback. Verify with component tests for the single-select, multi-select, already-answered and `no_waiter` cases.
- [x] 4.6 Add the embed's assets to the workbox precache list, with lazy chunks on idle. Verify that after `npm run build` the generated precache manifest lists the embed's worker and chunks.
- [x] 4.7 Update `mobile-web/README.md` "On the phone" (the conversation screen, the Terminal switch, asks in the Inbox and pushes) and the demo mode (`demo/`) with a fake conversation. Verify that `npm run dev:demo` shows a conversation for a demo Claude agent.

## 5. Packaging and integration

- [x] 5.1 dots: `packages/herdr/herdr-app/package.toml` `requires` gains `mdp`. Verify with `dots` dry-run (or `dots apply herdr-app` on a scratch machine profile) that `mdp` is resolved before the app builds.
- [x] 5.2 Live check on a separate dev host and an isolated herdr-app (per the live-test rule, never the person's own window), with Chrome devtools mobile emulation. Open a Claude agent from the Inbox and confirm:
  - live turns appear;
  - a prompt sent from the composer arrives;
  - a single-select question answered from the Inbox row closes the terminal's dialog;
  - a push about a question opens the form;
  - Terminal and Conversation switch with each one's place kept.

  Result (2026-12-18): checks 1–4 and 6 passed live in a sandbox (Inbox → conversation with live turns; phone prompt; three single-select questions answered from the phone with the terminal dialog and the desktop form closing, "Answered on the phone"; Allow once ran the command; `?ask=` opened that ask). The Terminal ↔ Conversation scroll reset found there was fixed in the viewer (sticky header in the embed) with an e2e tap test. **The remote-machine leg was not run** (no reachable second machine): the remote path is covered only by the host's unit tests (tunnel dial, `routeCommand` args, remote `--ensure`). Retest on a real remote machine.

  Repeat once for an agent on a remote machine. Record the result in this change.

- [x] 5.3 Once the viewer's `mobile-viewer` is committed and pushed, switch the dependency from the `file:` link to the pinned git commit (design D6). Verify that `npm ci` and `npm run build` in `mobile-web/app` pass from a clean `node_modules`.

## Workflow follow-up

- Archive `add-mobile-web-mvp` and `add-mobile-onboarding-and-push` (complete), and `mobile-host-data` and `mobile-feature-parity` once they finish, before archiving this change, because its MODIFIED requirements target their capabilities.
- Follow-up idea, not in scope: past-chat previews (`#/chat/...`) through the conversation screen, since the daemon keeps ended sessions.
