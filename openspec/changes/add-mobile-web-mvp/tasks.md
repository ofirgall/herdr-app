# Tasks

## 0. Agreement

- [x] 0.1 Ask Can whether `mobile-web/` (a Node toolchain beside the Rust one) can live in herdr-app. Done when his answer is recorded in this change's proposal.md under Impact; if he says no, move the plan to a separate repo before going on.

## 1. Scaffolding

- [x] 1.1 Create `mobile-web/app` (Vite + TypeScript + Preact + vitest) and `mobile-web/relay` (Node + TypeScript + `ws` + vitest), each with its own package.json and lockfile. Verify with `npm test` passing in both (empty suites).
- [x] 1.2 Add a `just mobile-test` recipe that runs both suites, and add `mobile-web/**/node_modules` and `dist` to .gitignore. Verify that `just mobile-test` passes and `git status` shows no build output.

## 2. Spike: SSH from iOS Safari (design D2, D3)

- [x] 2.1 Build a throwaway page that makes a non-extractable WebCrypto Ed25519 key, connects through a local relay to a test sshd with `@microsoft/dev-tunnels-ssh`, authenticates with that key, and execs `hc connect` to get the hello reply. Verify it on a real iPhone (Safari and the home-screen PWA) and on Android Chrome. Record the result, and any fallback chosen (russh WASM, or a wrapped key), in design.md D2 and D3.

## 3. Relay (spec: mobile-web/ssh-relay)

- [x] 3.1 Implement `relay.ts`: token checked from `Sec-WebSocket-Protocol`, the `RELAY_ALLOW` allow list, a raw byte pipe, close reasons, and logs that carry metadata only. Verify with vitest against a local TCP echo server: bytes pass through, a target not on the list and a wrong token both open no TCP connection, and the close reason names the failure.
- [x] 3.2 Write `mobile-web/relay/README.md` with the env vars, a systemd unit and a Dockerfile, and TLS through Caddy or Tailscale Serve. Verify by running the documented commands on a clean machine and connecting through the relay with `websocat`.

## 4. Machine connection (spec: mobile-web/machine-connection)

- [x] 4.1 Check where `hc` lives on a machine added through Settings → Machines, and whether it is on the login PATH. Verify by running `ssh <host> 'sh -lc "command -v hc"'` on a Linux and a macOS machine, and update design D4 if the fallback path differs.
- [x] 4.2 `keys.ts`: create, store (IndexedDB) and load the device key, and export the `ssh-ed25519 … herdr-<device>` line. Verify with vitest (using fake-indexeddb) that a key made once loads again and the exported line parses with `ssh-keygen -l -f`.
- [x] 4.3 `ssh.ts`: open a WebSocket to the relay, run SSH over it, check and pin the host key (refuse when it changes, show both fingerprints), and exec `hc connect` as design D4 describes, reading stderr for the core's error and hint. Verify against a test sshd in vitest: a pinned key mismatch is refused, and a missing `hc` gives the core-missing error.
- [x] 4.4 `core.ts`: hello, the frame codec, RPC ids, channel routing with an early buffer, credit, and the hello check (generation, version from `distribution/core-version`, method list). Verify with vitest using frames split at every byte boundary, and the same hello cases as `src/hc.rs` tests (newer generation, too old, missing method).
- [x] 4.5 Machine store and reconnect: save machines, with backoff and a retry when the app comes back to the foreground. Verify with vitest using fake timers and a fake transport: a dropped connection retries with growing delays, and `visibilitychange` to visible retries right away.
- [x] 4.6 Machines and Add machine screens, as in the canvas mockups: status, core version, Retry, a key card with Copy, and Test and save. Verify by adding a real machine from a phone, including the "key not authorized" path.

## 5. Agents inbox (spec: mobile-web/agents-inbox)

- [x] 5.1 `events.ts`: port `EventLines`: line splitting, the seq rule, resync on `missed`, per-type changes and `agent_since`. Verify with vitest cases taken from the `src/hc.rs` event tests.
- [x] 5.2 `labels.ts`: the grouping rule (needs you, working, done, idle), the seen writer (raise only, once per turn, only on the `turn` event, only in the foreground and on screen), mark unread, and pin and unpin through `terminal.label`. Verify with vitest for each scenario in the agents-inbox spec.
- [x] 5.3 Inbox screen: groups, row content, pinned first, and a machine filter remembered in localStorage. Verify on a phone against a machine running real agents: blocking an agent moves it to Needs you, and seeing it on the desktop moves it out of Done on the phone.

## 6. Terminal view (spec: mobile-web/terminal-view)

- [x] 6.1 Attach and draw with xterm.js: 2000 lines of history, credit for the bytes drawn, detach on leave and on going to the background, and the closed-stream message with its exit code. Verify with vitest on a fake core (credit counts, CLOSE sent) and by hand with `yes | head -c 50M` streaming without stalls.
- [x] 6.2 Input: phone keyboard, the extra key bar with a sticky Ctrl, quick replies shown only in Needs you, and automatic-input frames when the core supports them. Verify with vitest for the byte sequences in the spec (Ctrl-d → 0x04, "y" → "y\r").
- [x] 6.3 Resize only while in front: on rotate and on the keyboard opening or closing, through `visualViewport`. Verify on an iPhone that rotating redraws the program, and that clicking the terminal on the desktop afterwards gives the desktop its size back.

## 7. Spaces browser (spec: mobile-web/spaces-browser)

- [x] 7.1 Read the `herdr-app` document with `doc.get`, walk each tab's node tree to its terminal addresses, and read it again on doc or `missed` events. Never call `doc.set`. Verify with vitest on a fixture document taken from a real machine (unknown fields ignored), plus a test that no `doc.set` is sent.
- [x] 7.2 Spaces screen: a machine picker, expandable spaces, tabs with terminals and their status, tap to open. Verify on a phone: a space created on the desktop shows up without a refresh.

## 8. Agent launch (spec: mobile-web/agent-launch)

- [x] 8.1 Check installed agents with the same login-shell probe as `src/remote_shell.rs` `check`, and keep recent folders per machine on the device. Verify with vitest on a fake `terminal.run` exec, and by hand on a machine without codex (shown as not installed).
- [x] 8.2 Start: call `terminal.run` with the login-shell argv, the folder, keep, the phone's size and `herdr.seen=0`, then open the terminal; on error, keep the fields and show the error. Answer the pi first-prompt question from design.md. Verify on a phone that claude starts in the chosen folder, shows in the desktop's agents, and keeps running after the app is closed.

## 9. Integration

- [x] 9.1 PWA manifest, icons and a service worker that caches only the app shell. Verify by installing to the home screen on iOS and Android and opening it offline: the shell loads and machines show as unreachable.
- [x] 9.2 End-to-end walkthrough on a real iPhone, against a Linux vps and a macOS machine through the relay: add machine, inbox, answer a blocked agent, browse spaces, start an agent, sleep and wake the phone. Verify that each step behaves as its spec scenario says, and note anything that doesn't in a follow-up issue.
- [x] 9.3 Write `mobile-web/README.md`: what it is, the security model (where keys live, what the relay sees), and deploying the relay and the app. Verify by following it from scratch on a second machine.

## Workflow follow-up

- Open the PR to `master` only after 0.1 is agreed; Can reviews and merges.
- Archive this change after the PR merges.
