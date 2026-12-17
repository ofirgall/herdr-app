# Tasks

## 1. Scaffolding

- [x] 1.1 Create `mobile-web/host` (Node + TypeScript strict + vitest) with deps `web-push`, `qrcode-terminal`, `ws`. Let it import `../app/src/core` and `../relay/src/relay.ts` through tsconfig paths. Add `just mobile-host *args` and extend `just mobile-test`. Verify with `just mobile-test` passing, and a host smoke test that imports `Core`, `EventLines` and `startRelay`.
- [x] 1.2 Add a host test that fails if anything in `app/src/core` references DOM globals (`window`, `document`, `localStorage` without injection). Verify it passes now and fails on a planted `document` reference.

## 2. Relay hooks (spec: mobile-web/ssh-relay, design D2)

- [x] 2.1 Add `authorize(token)` and function-valued `allow` to `startRelay`, plus the `{server, path}` overload for mounting on an existing HTTP server. Verify that the existing 12 relay tests still pass, and that new tests cover: a revoked token gets 401 with no TCP, an allow list change takes effect for the next connection, and the relay mounted at `/ssh` on a shared server still pipes bytes.

## 3. Host process and CLI (spec: mobile-web/host-service, design D1, D6, D11)

- [x] 3.1 State folder `~/.config/herdr-mobile` (overridable by `HERDR_MOBILE_HOME` for tests), created with modes 700 and 600, holding JSON files `devices.json`, `subscriptions.json`, `vapid.json`, `notifier.json`, `serve.json` and `settings.json`, with atomic writes. Verify with vitest on a temp home: modes are set, and a crash in the middle of a write leaves the old file.
- [x] 3.2 The HTTP server on 127.0.0.1:8077: static app dist with SPA fallback and correct MIME types, `/ssh` relay, `/api/*` router with bearer auth, `/api/health`. Verify with vitest: static files, fallback, 401 without a token, and the relay reachable at `/ssh`.
- [x] 3.3 CLI `herdr-mobile run|start|stop|status|logs` with the control socket. Verify with vitest: `status` over the socket reports uptime, devices, push and core state, and `stop` shuts the process down.
- [x] 3.4 Start checks: Tailscale up and HTTPS available, `hc connect` hello version, 127.0.0.1:22 accepting, app dist present. Each failure is printed with its fix (the macOS Remote Login text included). Verify with vitest using injected command runners for each failure.
- [x] 3.5 Tailscale serve setup and teardown from `--json` outputs. Add on a free 443; when 443 is taken, suggest 8443 without changing anything; refuse when funneled; `stop` removes only the recorded entry. Print the URL and a terminal QR code. Verify with vitest against recorded `tailscale serve status --json` fixtures for each case, and by running `just mobile-host start` and `stop` on this Mac and checking `tailscale serve status` before and after.
- [x] 3.6 `start --service` and `stop --service` for launchd and systemd user units, with log rotation at 5 MB. Verify with vitest on the generated plist and unit text, and by running `start --service` and `stop --service` on this Mac (`launchctl print gui/$UID/dev.herdr.mobile` shows it loaded, then gone).
- [x] 3.7 Document the host in `mobile-web/host/README.md`: commands, state folder, security notes. Update `mobile-web/README.md` with "Fast setup: host service" as the main path and the standalone relay as the alternative. Verify by following the README's commands on this Mac.

## 4. Pairing (spec: mobile-web/pairing, machine-connection ADDED, design D3, D4, D5)

- [x] 4.1 Codes and devices: Crockford code generation, hashed storage, 10-minute expiry, single use, 5 misses per window, device token issue (hashed), `devices`, `revoke`. Verify with vitest for each pairing spec scenario about codes and revoke.
- [x] 4.2 Machine list: this computer only (design D4), fingerprints from `ssh-keygen -l -F` for 127.0.0.1 and localhost; `herdr-mobile machines` also shows the names herdr-core lists, under "Through its herdr-core:". Verify with vitest using fixture `ssh-keygen` output and a fake core, and by running `herdr-mobile machines` on this Mac to compare against `hc machine ls`.
- [x] 4.3 Pair flow end to end: the `pair` command waits on the socket, `POST /api/pair`, polling, the `[y/N]` fingerprint confirm, writing to this computer's `authorized_keys` without duplicates and with modes 600 and 700, and nothing on any other machine. Verify with vitest using a temp HOME and a recording runner: confirm, decline (no files changed), duplicate key, no `ssh` call.
- [x] 4.4 Revoke undoes everything: token invalid, subscriptions deleted, key line removed from this computer's `authorized_keys`, no questions and no `ssh`. Old `devices.json` records with `installedOn` still load and revoke. Verify with vitest on the temp HOME.
- [x] 4.5 App: `#/welcome` (standalone detection, iOS install steps in a Safari tab), `#/pair` (code entry, own fingerprint shown while waiting, declined and expired messages), storing the device token and the host's machines (relay is the same origin, token is the device token, fingerprints pinned as a set), pull to refresh on Machines merging by host and port, and pinned-set host key checks in the SSH layer. Verify with vitest for the machine-connection ADDED scenarios and the pairing app scenarios, and with screenshots in demo mode (a fake host API in demo).

## 5. Push (spec: mobile-web/push-notifications, design D7, D8, D9)

- [x] 5.1 VAPID key creation and keeping, `push-keys --force`, and the subscribe, unsubscribe and prefs API (needsYou on, finished off, hideText off by default). Verify with vitest: a restart keeps the keys, `--force` drops subscriptions, prefs are saved per device.
- [x] 5.2 Notifier: `hc connect` transport, core layer reuse, per-terminal episode and turn tracking, grace timers, seen and answered checks, dedupe saved in `notifier.json`, reconnect with backoff, badge counts per device. Verify with vitest using fake timers and a scripted fake core, one test per push-notifications scenario (grace, answered in grace, finished off by default, seen on desktop, flapping, core restart without a second push).
- [x] 5.3 Sender: `web-push` with TTL, urgency and topic; payload shape; hide text; 404 and 410 cleanup; `push-test` reporting each result. Verify with vitest against a local fake push endpoint that decrypts payloads with the test subscription's keys, checking content, the hidden-text payload and that cleanup on 410 happens.
- [x] 5.4 App: switch the PWA to injectManifest with `src/sw.ts` (shell-only precache, push → `showNotification` with tag, renotify and data.url plus `setAppBadge`, notificationclick focus or open), Settings screen (switches, device info, Unpair), the "Turn on notifications" final onboarding step, and closing stale notifications plus resetting the badge on open. Verify with vitest on the service worker handlers using a mocked `self.registration` and `clients`, Settings tests, `npm run build` output containing push handlers and still only the shell precache, and demo screenshots of Settings and the onboarding steps.

## 6. Integration

- [x] 6.1 End-to-end test in Node: host process on a temp HOME with fake `tailscale`, fake `ssh-keygen` and a fake core, through pair → confirm → this computer → phone connects through `/ssh` with the device token to an in-process sshd → a blocked agent produces one push at the fake push endpoint after the grace period → revoke → relay refuses. Verify that it passes 3 times in a row.
- [x] 6.2 Live check on this Mac: `just mobile-host start` against the real Tailscale serve (no fake), `pair` from a browser at phone size in the installed PWA if possible, and `push-test`. Verify by recording the URL, the `tailscale serve status` before and after, and the push-test result. Run `stop` afterwards and confirm the serve config is back to how it was.

## 7. Forwarding through the host computer (design D4)

- [x] 7.1 Host: pairing returns this computer only; no remote key install or per-machine questions; `/api/machines` answers without the core; the relay allow list is fixed at 127.0.0.1:22; revoke is local only and old `installedOn` records still load; `machines` CLI shows "Through its herdr-core:". Verify with host vitest (paired result has one machine, no `ssh` call in pair or revoke, allow list exactly 127.0.0.1:22, old devices.json revokes), `npm run typecheck`, and the end-to-end test.
- [x] 7.2 App: on a host-paired phone, New agent lists machines from the core's `machine.list` and starts with `terminal.run {on}`, and the inbox and terminals use forwarded addresses (`mb-air/t3`) with labels through the host computer's core; hand-added machines stay direct. Verify with app vitest and demo screenshots of the machine picker.
- [x] 7.3 Docs: `mobile-web/host/README.md` and `mobile-web/README.md` describe one machine plus forwarding (no remote key install). Verify by reading them against the commands.

## Workflow follow-up

- Archive `add-mobile-web-mvp` before archiving this change. This change's ADDED deltas on `machine-connection` and `ssh-relay` need those capabilities to exist.
- Then archive this change after review.
