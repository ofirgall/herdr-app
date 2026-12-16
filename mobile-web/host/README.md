# Herdr mobile host

The host service is one small Node process that runs on the computer where
Herdr (herdr-core) runs. It gives the phone app everything it needs from that
computer in one place:

- it serves the built app (`../app/dist`) over HTTP on `127.0.0.1` and, with
  `start`, publishes it on your tailnet with `tailscale serve` (HTTPS);
- the SSH relay at `/ssh` on the same origin, so the phone needs no relay URL
  or shared token;
- the pairing API: a short code, the phone's key, a per-device token and a
  ready-made machine list: this computer, with its host keys pinned from your
  `known_hosts`. Every other machine herdr-core knows is reached through this
  computer's herdr-core, not directly;
- Web Push: it keeps one `hc connect` to the local core and sends a
  notification when an agent needs you.

Run it with the `herdr-mobile` CLI. From the repository root,
`just mobile-host <command>` runs it (`cd mobile-web/host && npx tsx src/cli.ts`).
Module layout and the extension points are in [src/README.md](src/README.md).

## Quick start

```sh
cd mobile-web/app && npm ci && npm run build      # once: the app the host serves
just mobile-host start                            # checks, starts, publishes, prints the URL
just mobile-host pair                             # prints a code; confirm the phone's key
```

`start` needs Tailscale running and logged in on this computer, HTTPS
Certificates turned on for your tailnet (admin console, DNS page), `hc` for
herdr-core, and `sshd` for a shell on this computer (on macOS: System Settings
→ General → Sharing → Remote Login). It runs its checks first and prints what
is missing and how to fix it; whatever does not depend on the failed check still
works. The app must be built (`app/dist`), or point `HERDR_MOBILE_DIST` at a
build.

## Commands

| Command | What it does |
| --- | --- |
| `run` | Runs the host in the foreground (what the background process and the service run). Ctrl-C or SIGTERM stops it cleanly. |
| `start [--service]` | Runs the checks, starts the host in the background (log in `host.log`), publishes it with `tailscale serve`, prints the URL and a QR code. Safe to run again: it reuses a running host and an entry that is already ours. `--service` installs it as a per-user service (macOS LaunchAgent `dev.herdr.mobile`, Linux systemd user unit `herdr-mobile`) that starts at login and restarts on failure. |
| `stop [--service]` | Removes the `tailscale serve` entry that `start` added (only that one) and stops the host. With `--service` it also unloads and deletes the service file. |
| `status [--json]` | Uptime, URL, core state and version, paired devices, push on/off (and subscriptions), last error. Exit 1 when the host is not running. |
| `logs [-f] [-n N]` | The end of `host.log` (default 50 lines); `-f` follows. Only a host started with `start` writes the file; a `run` in a terminal prints to that terminal. |
| `pair` | Opens a pairing window: prints a one-time code (8 characters, valid 10 minutes, five wrong tries cancel it). When the phone sends the code and its key, shows the key's fingerprint and asks `[y/N]`. On `y` it adds the key to this computer's `~/.ssh/authorized_keys`, hands the phone its token and the machine list (this computer only). Nothing is added on any other machine. Ctrl-C cancels. |
| `devices` | Lists paired devices: name, key fingerprint, paired and last-seen time. Reads the file, so it works while the host is stopped. |
| `revoke <name>` | Kills the device's token at once (the API and `/ssh` answer 401), deletes its push subscriptions, and removes its key from this computer's `authorized_keys`. That is the only place the key was ever added, so nothing else needs cleaning up. |
| `machines [--json]` | What a phone gets: this computer with its pinned host keys, then, under "Through its herdr-core:", the names herdr-core lists (the machines the phone reaches through this computer; none shown when the core is down). Asks the running host. |
| `push-keys [--force\|<subject>]` | Shows the VAPID public key, the contact and the subscription count. `--force` makes new keys after a `[y/N]` and drops every subscription (phones turn notifications on again). `push-keys mailto:you@example.com` (or an `https://` URL) sets the contact push services see. |
| `push-test ["Title" "Body"]` | Sends a test notification to every subscription and prints one result line each. Says "No subscriptions" (exit 1) until a phone turned notifications on. |

`status`, `pair`, `revoke`, `push-keys`, `push-test` and `machines` talk to the running host over its control socket and say so when it
is not running. `stop` and `devices` work either way. `--port N` overrides the port for
`start`, `run` and `--service`.

## Environment

| Variable | Meaning |
| --- | --- |
| `HERDR_MOBILE_HOME` | The state folder. Default `~/.config/herdr-mobile`. |
| `HERDR_MOBILE_PORT` | The local HTTP port (127.0.0.1 only). Default `8077`. |
| `HERDR_MOBILE_DIST` | The built app to serve. Default `../app/dist`. |
| `HERDR_MOBILE_HC` | The `hc` binary. Default: `hc` on `PATH`, else `~/.local/bin/hc`. Point it at a path that does not exist to be sure nothing reaches a real core (tests do). |

`HOME` decides where `authorized_keys` is written. The service carries these
variables and `PATH` into its definition when you run `start --service`.

## The state folder

`$HERDR_MOBILE_HOME` (mode 700; files 600). Each module owns its files and the
host never overwrites one it cannot read: a corrupt file is reported in
`status` as an error, and you fix or delete it.

| File | Holds |
| --- | --- |
| `devices.json` | Paired devices: name, public key, fingerprint, times, where the key was installed. Device tokens are stored only as SHA-256 hashes. |
| `subscriptions.json` | Push subscriptions and each device's notification choices (Needs you, Finished, Hide agent text). |
| `vapid.json` | The Web Push (VAPID) key pair and contact. Made on first start. |
| `notifier.json` | What was already notified per terminal, so each blocked episode pushes once, even across a restart. |
| `serve.json` | The `tailscale serve` entry `start` added, so `stop` removes only that. `null` when none. |
| `settings.json` | Optional. `graceMs` (wait before a push, default `10000`) and `pushSubject` (the push contact; wins over `vapid.json`). |
| `host.log`, `host.log.1` | The background host's log, rotated at 5 MiB (checked at start and hourly). |
| `control.sock` | The socket the CLI uses to talk to the running host. Removed on stop; a stale one from a crashed host is cleaned up. |

## Tailscale serve

`start` publishes `http://127.0.0.1:<port>` at `https://<this machine>.<tailnet>.ts.net`
with `tailscale serve --bg --https=443`. It only reaches devices on your
tailnet.

- It never runs `tailscale funnel`, which would put it on the public internet.
  If Funnel is already on for port 443 it refuses to publish and tells you how
  to turn it off.
- It reads `tailscale serve status --json` first and never overwrites
  something else: if 443 already serves another proxy, file or TCP forwarder, it
  changes nothing and prints the exact command to use port 8443 instead. If it
  cannot understand the status document it also changes nothing and prints the
  command to run yourself.
- What it added is written to `serve.json`. `stop` (and SIGTERM, so a service
  manager's stop too) removes exactly that entry, and only while it still points
  at this host; if you changed it since, it is left alone. Everything else in your
  serve config is untouched.

## Security notes

- A device token opens only the relay (`/ssh`) and the host's APIs (machine
  list, push settings). It cannot open a shell: that needs the phone's own SSH
  key, which was generated on the phone (non-extractable, never leaves it) and
  is in `authorized_keys` only on this computer, after you confirmed it.
- Pairing needs you at the terminal: the code is single use, expires, is
  rate limited and stored hashed, and nothing is changed until you compare the
  key fingerprint on the phone with the one `pair` shows and answer `y`.
  `authorized_keys` is written only after that `[y/N]`, and only on this
  computer; no other machine is touched. Nothing is installed for a declined
  or expired request.
- The relay only connects to this computer's sshd at `127.0.0.1:22`, and sees
  only encrypted SSH bytes. The phone reaches other machines through this
  computer's herdr-core, which uses the computer's own SSH access to them (the
  phone already has a shell here, so this grants nothing new; machines behind
  ProxyJump or a `--via` command work too).
- Host keys come from your `known_hosts` and are pinned on the phone as a set;
  a key outside it is refused as changed. A machine with no entry in
  `known_hosts` makes the phone ask once (Trust on first connect).
- The host listens on `127.0.0.1` only. Reachability beyond this computer is
  what `tailscale serve` gives, to your tailnet.
- Notification text (the agent, its place and its last line) is encrypted to the
  phone's subscription (Web Push, RFC 8291) before it crosses Apple's or
  Google's push service. A device can switch on **Hide agent text** in the
  app's Settings: it then gets only "An agent needs you" / "An agent finished"
  with no agent name or text. The tap link carries only the machine name and the
  terminal address.
- The host reads agent status and the agent's last line to write notifications:
  the same trust level as the desktop app on this computer.
- Revoking removes the token, the subscriptions and the keys it added. Tokens
  and pairing codes are never logged.

## Notifications

On by default per device: **Needs you** (an agent is blocked and stays blocked
for the grace period, 10 s, and nobody has seen it). Off by default: **Finished**
(a turn ended that no one has seen, `herdr.seen`). One push per blocked episode;
answering within the grace period sends nothing. Tapping a notification opens
that agent in the app. Phones turn them on in the app's Settings (on iOS the app
must be added to the Home Screen first).

## Tests

```sh
cd mobile-web/host && npm test          # unit tests and test/e2e/host-walkthrough.test.ts
```

The end-to-end test runs the real host, the app's real pairing client and SSH
layer, an in-process sshd and a fake push service, with fake `tailscale`, `ssh`,
`ssh-keygen` and core. Tests never run the real `hc`, `tailscale serve`,
launchctl or systemctl.
