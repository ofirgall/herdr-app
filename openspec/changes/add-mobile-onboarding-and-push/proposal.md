# Proposal

## Why

The MVP works, but setting it up is long. You have to host a relay and
make a token, type in each machine's host, user, port, relay URL and
token, and copy a public key into `authorized_keys` by hand. On top of
that, the phone only knows an agent needs you while the app is open.
Agents mostly wait while the phone is in a pocket, so without push the
app misses its main job. Collie (AltanS/collie) shows that both problems
are solved by a small always-on service next to herdr-core: one start
command, code pairing, and Web Push.

## What Changes

- **Host service:** a new `mobile-web/host` package with a
  `herdr-mobile` CLI for the computer that runs Herdr. One process serves
  the built app, the relay (at `/ssh`, same origin), a pairing API, a push
  API and a notifier. `herdr-mobile start` runs it, publishes it on the
  tailnet with `tailscale serve` (never `funnel`), and can install itself
  as a user service. It prints the URL and a QR code.
- **Pairing:** `herdr-mobile pair` prints a short single-use code. The
  phone enters it in the home-screen app and sends its public key. On the
  computer, the person confirms the key's fingerprint. The phone then gets
  a device token and a machine list with one entry: this computer, with
  its host keys already pinned from the computer's `known_hosts`. The
  computer adds the phone's key to its own `authorized_keys` only. The
  phone reaches every other machine through this computer's herdr-core,
  as the desktop app does, so no other machine gets a key. Revoking a
  device removes the key here and nothing else needs cleaning up.
- **Relay authorization:** in host mode, the relay accepts paired device
  tokens instead of one shared token. Its allow list is only
  `127.0.0.1:22`. The standalone relay keeps working as it does today.
- **Push notifications:** the notifier keeps one `hc connect` to the
  local core, which includes forwarded events from remote machines. It
  sends Web Push when an agent needs you, and when a turn finishes if the
  person turned that on (off by default). It waits a short grace period
  and skips agents someone has already seen (`herdr.seen`). Tapping a
  notification opens that agent, and the app icon shows a count.
- **App:** a first-run flow (install to home screen, pair, turn on
  notifications) and a Settings screen with notification switches and
  "hide agent text". The manual Add machine screen stays for setups
  without a host service.
- Out of scope: a hosted service or app store build, crews of several
  hosts, voice, push for machines whose host service isn't running, and
  silent "retract" pushes. Direct connections from a host-paired phone to
  other machines are gone by design (hand-added machines with a standalone
  relay stay direct).

## Capabilities

### New Capabilities
- `mobile-web/host-service`: The `herdr-mobile` CLI and process. It starts and stops, serves the app, relay and APIs on one origin, sets up and checks `tailscale serve`, installs as a user service, and reports its state.
- `mobile-web/pairing`: Pairing codes, the phone's key and fingerprint confirmation, device tokens, and the machine list with pinned host keys. The machine list is this computer only. It also adds the key to this computer's `authorized_keys`, and covers listing and revoking devices.
- `mobile-web/push-notifications`: VAPID keys, per-device subscriptions and preferences, the notifier's rules (needs you, finished, grace period, seen, dedupe), notification content and privacy, tap-to-open, the app badge, test pushes and expired subscriptions.

### Modified Capabilities
None. `mobile-web/machine-connection` and `mobile-web/ssh-relay` gain
requirements, written as ADDED deltas on those capability paths. They
come from `add-mobile-web-mvp`, so that change must be archived first.

## Impact

- **Code:**
  - New `mobile-web/host/` (Node + TypeScript, vitest).
  - The relay becomes importable with a token-check hook.
  - App changes: first-run and pairing screens, Settings, and a service
    worker with push and notification click handlers.
  - `just mobile-test` covers the host package.
- **Dependencies:** `web-push` (VAPID and payload encryption) and a QR
  library for the terminal.
- **Forwarding through the host computer:** on a host-paired phone, New
  agent, the inbox and terminals use herdr-core's own forwarding
  (`terminal.run` with `on`, forwarded addresses like `mb-air/t3`,
  `machine.list`), so ProxyJump and `--via` machines work.
- **The computer running the host service:**
  - It runs one `hc connect` to its own herdr-core, as the desktop does.
  - It writes to this computer's `~/.ssh/authorized_keys` only, and only
    after the person confirms in the terminal. No remote machine is
    touched.
  - It changes `tailscale serve` settings only when the person runs
    `start`, and never overwrites a path that something else is serving.
- **Security model:**
  - A process on the computer now reads agent status and the agent's
    last line to write notifications. This is the same trust level as the
    desktop app on that computer.
  - Notification text crosses Apple's or Google's push service, encrypted
    to the phone, and can be turned off with "hide agent text".
  - Shell access still needs the phone's own SSH key, which is authorized
    on this computer only. A device token alone only opens the relay. The
    phone gains no access to other machines beyond what a shell on this
    computer already has.
- **Process:** this builds on `add-mobile-web-mvp`, including that
  change's task 0.1 (Can's go-ahead for `mobile-web/` in this repo).
