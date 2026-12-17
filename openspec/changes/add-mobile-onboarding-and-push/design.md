# Design

## Context

After `add-mobile-web-mvp`, the phone does SSH itself through a standalone
relay (`mobile-web/relay`, `startRelay({token, allow, …})`). Machines are
typed in by hand on Add machine. The PWA uses vite-plugin-pwa with a
generated service worker, which has no push handlers. The core layer
(`mobile-web/app/src/core`) already ports the framed protocol,
`EventLines`, the agent grouping and seen rules. All of it is plain
TypeScript with no DOM dependency, so a Node process can import it.

On the computer, `hc connect` reaches the local core. Per `src/hc.rs`, one
`events.subscribe` there includes forwarded events from remote machines,
with addresses like `vps/t7`. `machine.list` returns
`{machines:[{name, id, host, target, via}]}`. `target` is an SSH target
string as the person typed it (`vps`, `can@10.0.0.7:2222`), and
`src/tunnel.rs` hands it to `ssh` as is.

See proposal.md for the motivation and specs/mobile-web/* for the
required behavior.

## Goals / Non-Goals

**Goals:**
- From nothing to notifications in three commands and one code on the
  phone.
- Reuse the app's core layer in the host, so grouping and seen rules are
  the same code on the phone and in the notifier.
- The phone still reaches shells only with its own SSH key. The host
  never holds a key that logs in anywhere.

**Non-Goals:**
- Publishing to npm or a release pipeline. Run from the repo for now
  (`just mobile-host start`). Packaging is a later change.
- Windows hosts. They are a later change; the CLI says so when started
  there.
- More than one host per phone. A phone pairs with one computer; other
  computers reach it as machines of that computer's core.

## Decisions

### D1. One host process, one origin
```
tailscale serve :443 ──► 127.0.0.1:8077  herdr-mobile host
                              ├── /           app dist (static, SPA fallback)
                              ├── /ssh        relay (startRelay, host mode)
                              ├── /api/pair…  pairing
                              ├── /api/push…  push subscribe / prefs
                              └── /api/machines
                         notifier ── hc connect ──► local herdr-core
```
- **Chosen:** a single `node:http` server. The relay's upgrade handler
  is mounted on the same server through a `startRelay({server, path:
  "/ssh", authorize, allow})` overload. This also removes the MVP
  question of whether `tailscale serve` strips the path before passing
  the request on, because the host sees full paths.
- **Alternative:** separate processes and ports, which means more
  `serve` entries and more to keep running. Rejected.

### D2. Relay hooks instead of a fork
`RelayConfig` gains two optional hooks:
- `authorize(token) => boolean | Promise<boolean>`, which replaces the
  shared token when given;
- `allow: string[] | (() => string[])`.

The standalone `RELAY_TOKEN` and `RELAY_ALLOW` path is unchanged and
still tested.

### D3. Pairing protocol
1. `herdr-mobile pair` asks the running host, over a control socket at
   `~/.config/herdr-mobile/control.sock` (mode 600), to open a pairing
   window.
   - The host makes an 8-character code from Crockford base32 and keeps
     only its hash, with a 10-minute expiry.
   - The command prints the code and waits.
2. The phone calls `POST /api/pair {code, publicKeyLine, deviceName}`.
   - The host checks the code, rate-limited to 5 misses per window.
   - It parks the request and notifies the waiting CLI over the socket.
   - The phone polls `GET /api/pair/<id>`. While waiting it shows the
     fingerprint it computed from its own key.
3. The CLI shows the name and fingerprint and asks `[y/N]`.
   - On yes, the host adds the key to this computer's `authorized_keys`
     and to no other machine.
   - It makes a 32-byte random device token, stored as SHA-256 in
     `devices.json`.
   - It builds the machine list (D4: this computer only) and answers the poll with
     `{deviceToken, machines}`. The token appears only in this one
     response.

All `/api` routes except `/api/pair*` need `Authorization: Bearer
<token>`. The device token is also what the phone sends as the relay
token.

### D4. One machine: the host computer; others through its core
A host-paired phone connects only to this computer's herdr-core over SSH
(relay to `127.0.0.1:22`) and reaches every other machine through that
core, as the desktop app does:
- `terminal.run` takes `on: "<machine name>"`;
- `events.subscribe` already includes forwarded machines' terminals
  (addresses like `mb-air/t3`), and `terminal.attach`, input and labels
  work on those addresses through the local core;
- `machine.list` lists them.

The machine list the phone gets is one entry: `{name: <hostname>, host:
"127.0.0.1", port: 22, user: $USER}` with the fingerprints of
`ssh-keygen -l -F` for `127.0.0.1` and `localhost` (every algorithm; the
phone accepts any of them). `excluded` stays in the response, always
empty, for older apps. `GET /api/machines` answers the same entry and
needs no core connection. The relay allow list is fixed at
`127.0.0.1:22`.

Why:
- One key in one place: the phone's key is authorized on this computer
  only. No remote `authorized_keys` writes, no per-machine questions.
- Machines that are unreachable at pairing time do not matter.
- Revoke is local only: remove the key here and the phone is out
  everywhere.
- ProxyJump and `--via` machines work, because the core already knows how
  to reach them. They are no longer left out.
- No access is added: the phone already has a shell on a computer that
  can `ssh` there.
- The phone shows the same layout the desktop does.

Direct connections remain for machines added by hand (a standalone relay,
no host). They are unchanged.

The core's machine names are shown by `herdr-mobile machines`
("Through its herdr-core:") and are what the app's machine picker uses
(`machine.list` through the core).

### D6. Tailscale setup
- `start` checks with `tailscale status --json` (logged in, MagicDNS
  name) and `tailscale serve status --json`, which shows the existing
  handlers.
- If `/` on 443 is free, it runs `tailscale serve --bg --https=443
  http://127.0.0.1:8077`. It records what it added in
  `~/.config/herdr-mobile/serve.json`, so `stop` removes only that.
- If 443 is taken, it suggests `--https=8443` and changes nothing.
- It refuses if `tailscale funnel status` shows the port funneled.
- On macOS the CLI is reached at
  `/Applications/Tailscale.app/Contents/MacOS/Tailscale` when there is no
  `tailscale` on PATH.

### D7. Notifier reuses the app core layer
The host imports `mobile-web/app/src/core`: `Core`, `EventLines`,
`groupOf`, `statusWord` and `agentSince`. Its transport is a
`child_process.spawn('hc', ['connect'])`, wrapped as `Transport`.
- Per terminal it keeps `{state, turn, pushedEpisode, pushedTurn,
  timer}`.
- An episode starts when the status word becomes blocked or error, and
  ends at any other word.
- **Needs you:** after the grace timer, it re-checks the terminal is
  still blocked and not seen, then sends.
- **Finished:** on a `turn` event, if the device's Finished pref is on,
  after the grace timer it re-checks `turn > herdr.seen`, then sends.
- `pushedEpisode` and `pushedTurn` are saved to `notifier.json`, so a
  restart or reconnect doesn't push again for the same state (spec:
  Core restart).
- **Badge count:** computed per device from the current terminals with
  the same rules.

### D8. Web Push sending
- Uses the `web-push` package with VAPID keys from `vapid.json`. The
  subject is `mailto:` plus the user's choice; it defaults to the
  hostname in a `https://<ts.net name>` subject.
- Each send sets TTL 1 hour and urgency high for needs-you and normal for
  finished. The `topic` header is the tag hash, so the push service
  collapses repeats.
- A 404 or 410 reply deletes the subscription.
- The payload is JSON:
  `{t: title, b: body, u: url, tag, n: badgeCount}`. With "hide agent
  text" on, `t` and `b` are generic.

### D9. Service worker: injectManifest
- Switch vite-plugin-pwa to `strategies: "injectManifest"` with
  `src/sw.ts`. It keeps the shell-only precache and adds:
  - `push`: always calls `showNotification` (iOS requires one per push),
    with `tag`, `renotify: true` for needs-you, `data.url`, and
    `navigator.setAppBadge(n)` when available.
  - `notificationclick`: focuses an open client and navigates it to the
    URL, or opens one.
- On app open and on visibility, the app reads current state, closes
  notifications from `registration.getNotifications()` for agents no
  longer waiting, and sets the badge. No silent retract pushes.

### D10. App onboarding
New hash routes:
- `#/welcome` is shown when no machines and no pairing exist.
- `#/pair` takes the code and shows the fingerprint while waiting.
- `#/settings` has notifications, Needs you, Finished, Hide agent text,
  the device name and fingerprint, and Unpair.

Standalone detection uses `navigator.standalone ||
matchMedia('(display-mode: standalone)')`. In a Safari tab on iOS,
`#/welcome` shows Add to Home Screen steps instead of the form.
- The QR printed by `start` encodes the bare URL. The code is typed in
  the installed app, because iOS keeps that app's storage separate from
  Safari.
- After pairing, the flow offers "Turn on notifications" as its last
  step. It must come from a tap, which iOS requires for the permission
  prompt.

### D11. User service
- **macOS:** a LaunchAgent `dev.herdr.mobile.plist` in
  `~/Library/LaunchAgents`, loaded with `launchctl bootstrap
  gui/$UID`.
- **Linux:** `~/.config/systemd/user/herdr-mobile.service`, enabled with
  `systemctl --user enable --now`.
- Both run `node <repo>/mobile-web/host/dist/cli.js run`. Logs go to
  `~/.config/herdr-mobile/host.log`, rotated at 5 MB.

## Risks / Trade-offs

- [The host reads agent output to write notification text] → It runs as
  the same user as the desktop, and the text leaves only encrypted to
  the phone. Hide agent text removes it entirely.
- [Device token stolen from the phone] → It only opens the relay and the
  push and machine APIs, not a shell; the phone's SSH key is still
  needed. Revoke is immediate.
- [Writing to `authorized_keys`] → This computer only, after a `[y/N]` in
  the terminal, never duplicated, and undone on revoke.
- [iOS revokes push for silent sends] → Every push shows a notification.
  Retraction happens when the app opens.
- [`tailscale serve` CLI flags differ between versions] → Parse
  `--json` output, test against recorded outputs from 1.106, and on an
  unknown shape fall back to printing the command for the person to run.
- [Importing app source into the host] → The core layer is kept free of
  DOM code. A host test imports it, so a DOM import there fails CI.
- [Notifier pushes for an agent you're watching on the desktop] → The
  10 s grace and the `herdr.seen` check cover the common case. Grace is
  configurable.

## Migration Plan

- Manual machines from the MVP keep working.
- A phone that pairs later gets this computer added next to them.
  Duplicates are matched by host and port, and the host's entry wins.
- A `devices.json` from before this decision (with `installedOn`, or a
  revoked record waiting for remote cleanup) still loads; `installedOn` is
  ignored and `revoke` finishes by removing the record.
- The standalone relay remains supported for setups without a host
  service.
- To roll back: run `herdr-mobile stop --service`. It removes the serve
  entry and the user service. The paired key stays in this computer's `authorized_keys` until
  revoked.

## Open Questions

- The default HTTPS port when 443 is taken. 8443 is the suggestion; this
  only affects the printed hint.
