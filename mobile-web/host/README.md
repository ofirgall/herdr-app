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
- Web panes: a second origin (the web origin, see below) that shows the pages
  your spaces' web panes point at (`localhost` on this computer or on a machine
  reached through it), with live updates.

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
| `start [--service] [--web-port N]` | Runs the checks, starts the host in the background (log in `host.log`), publishes it with `tailscale serve` (the app on 443 and the web origin on `--web-port`, default 8444), prints the URL and a QR code. Safe to run again: it reuses a running host and an entry that is already ours. `--service` installs it as a per-user service (macOS LaunchAgent `dev.herdr.mobile`, Linux systemd user unit `herdr-mobile`) that starts at login and restarts on failure. |
| `stop [--service]` | Removes the `tailscale serve` entries that `start` added (the app's and the web origin's, only those) and stops the host. With `--service` it also unloads and deletes the service file. |
| `status [--json]` | Uptime, URL, web origin (or why it is off), core state and version, paired devices, push on/off (and subscriptions), last error. Exit 1 when the host is not running. |
| `logs [-f] [-n N]` | The end of `host.log` (default 50 lines); `-f` follows. Only a host started with `start` writes the file; a `run` in a terminal prints to that terminal. |
| `pair` | Opens a pairing window: prints a one-time code (8 characters, valid 10 minutes, five wrong tries cancel it). When the phone sends the code and its key, shows the key's fingerprint and asks `[y/N]`. On `y` it adds the key to this computer's `~/.ssh/authorized_keys`, hands the phone its token and the machine list (this computer only). Nothing is added on any other machine. Ctrl-C cancels. |
| `devices` | Lists paired devices: name, key fingerprint, paired and last-seen time. Reads the file, so it works while the host is stopped. |
| `revoke <name>` | Kills the device's token at once (the API and `/ssh` answer 401), deletes its push subscriptions, and removes its key from this computer's `authorized_keys`. That is the only place the key was ever added, so nothing else needs cleaning up. |
| `machines [--json]` | What a phone gets: this computer with its pinned host keys, then, under "Through its herdr-core:", the names herdr-core lists (the machines the phone reaches through this computer; none shown when the core is down). Asks the running host. |
| `push-keys [--force\|<subject>]` | Shows the VAPID public key, the contact and the subscription count. `--force` makes new keys after a `[y/N]` and drops every subscription (phones turn notifications on again). `push-keys mailto:you@example.com` (or an `https://` URL) sets the contact push services see. |
| `push-test ["Title" "Body"]` | Sends a test notification to every subscription and prints one result line each. Says "No subscriptions" (exit 1) until a phone turned notifications on. |

`status`, `pair`, `revoke`, `push-keys`, `push-test` and `machines` talk to the running host over its control socket and say so when it
is not running. `stop` and `devices` work either way. `--port N` overrides the port for
`start`, `run` and `--service`; `--web-port N` sets the https port of the web origin on the tailnet.

## Environment

| Variable | Meaning |
| --- | --- |
| `HERDR_MOBILE_HOME` | The state folder. Default `~/.config/herdr-mobile`. |
| `HERDR_MOBILE_PORT` | The local HTTP port (127.0.0.1 only). Default `8077`. |
| `HERDR_MOBILE_WEB_PORT` | The https port of the web origin on the tailnet (what `--web-port` sets). Default `8444`. |
| `HERDR_MOBILE_WEB_LISTEN_PORT` | The local port of the web listener (127.0.0.1 only). Default: the app port + 1, `8078`. |
| `HERDR_MOBILE_DIST` | The built app to serve. Default `../app/dist`. |
| `HERDR_MOBILE_MDP_RUN_DIR` | Run `mdp daemon --ensure --run-dir <dir>` for this computer's viewer daemon (a scratch daemon for live checks). Default: `mdp`'s own run folder. |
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
| `serve.json` | The `tailscale serve` entry `start` added for the app, so `stop` removes only that. `null` when none. |
| `serve-web.json` | The same for the web origin's entry (also holds its public origin, which a restarted host reads). `null` when none. |
| `tunnels/` | ssh control sockets for reaching other machines' web panes (one ssh connection per machine, kept 2 minutes). |
| `settings.json` | Optional. `graceMs` (wait before a push, default `10000`), `awayMs` (hold pushes while this computer had keyboard or mouse input in the last `awayMs` ms, default `60000`; `0` turns it off) and `pushSubject` (the push contact; wins over `vapid.json`). |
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

## Web origin (web panes on the phone)

The host runs a second listener, `127.0.0.1:8078`, and `start` publishes it with
`tailscale serve --https=8444` (`--web-port`) as `https://<this machine>.<tailnet>.ts.net:8444`.
It is a different origin from the app on purpose: a proxied page is arbitrary
code, and on its own origin it cannot read the app's device token from storage
or call `/api/*`. The app origin never proxies a page.

How a page opens:

1. The app asks `POST /api/web/open {machine, url}` (device token). The host
   reads that machine's `herdr-app` layout (`doc.get`, through its core) and
   grants only a page that an `@web` block there names exactly, whose host is
   `localhost`, `127.0.0.1` or `[::1]` and which is plain `http` (403 otherwise;
   409 when the web origin is unavailable; 502 when the machine or core can't be
   reached). `machine` is this computer's name or a name from `machine.list`.
2. It answers `{url}`: `https://<name>:8444/__herdr/open?t=<ticket>&to=<path+query>`.
   The ticket is single use and lives 60 s.
3. Opening it on the web origin sets the cookie `herdr-web` (HttpOnly, Secure,
   SameSite=Lax, Path=/, 12 h) and redirects to the page. The cookie holds a
   random grant kept in the host's memory for `{device, machine, port}`; a
   restart or `revoke` drops it at once. A request without a valid grant is 401.
4. Every later request goes to that port only, path and query unchanged. The
   proxy is plain Node `http`: no buffering, no compression. Headers go out as
   they arrive and each chunk is flushed, so server-sent events and chunked
   bodies stream, and WebSocket upgrades are piped both ways (dev servers' hot
   reload). The `herdr-web` cookie, `Authorization` and hop-by-hop headers are
   not forwarded; Host (and Origin, Referer when present) are set to what the
   page's url names (`localhost:5174`), because dev servers guard them. On the
   way back `X-Frame-Options` and CSP `frame-ancestors` are dropped (the page
   is shown inside the app), a page's own `herdr-web` cookie is ignored and an
   absolute `Location` to the page's own address is made relative. Nothing is
   rewritten in bodies.

`GET /api/web` answers `{available, origin, reason?}` so the app can disable the
rows; `status` shows the same ("web origin: ..." or "off (reason)").

Other machines: a page in a space on another machine is reached through this
computer. For each connection the host runs that machine's route from
`machine.list` (`ssh <target>`, or the `--via` command line) with the bridge of
the desktop app (`src/tunnel.rs`: the first of python3, nc or bash on that
machine joins stdin and stdout to the port). It uses your ssh config and keys.
A machine that gives no byte within 10 s, or whose ssh fails, gets a 502 page
that names it. It is one connection per request.

When the web port is taken (`start` prints what serves it and leaves it
alone), Tailscale Funnel is on for it, or the serve state can't be read, `start`
changes nothing for the web origin, the app still works, and web panes show as
unavailable until you run `start --web-port <another port>`. A host that started
before this feature shows them unavailable until it restarts. Without any
published URL (a plain `run`, tests) the web origin is the local listener.

Limits: two pages open in two browser tabs share one cookie jar, so the older
one follows the newer grant (the app shows one page at a time); `https`
pages on `localhost` and pages on other addresses are not proxied.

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
- The host listens on `127.0.0.1` only (the app on 8077, the web origin on 8078).
  Reachability beyond this computer is what `tailscale serve` gives, to your
  tailnet; `funnel` is never used, for either port.
- Web pages: only ports a web pane in that machine's layout names, only after
  the paired phone asked for them; the page's origin is separate from the app's,
  tickets are single use (60 s), grants are pinned to one device, machine and
  port, live in memory and die on `revoke`, and a request that names another
  port (Host header or absolute URL) is refused. A page can't see the device token.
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

## Conversations

Each machine's Claude viewer daemon (`mdp daemon --ensure`, on this computer or through the core's `machine.exec`)
is proxied under `/api/mdp/:machine/:address/<path>`: the session data routes only, with the daemon's token added
here, writes keyed by the header `X-Request-Id`. The routes, the snapshot's `conversation` and `asks` fields and the
`mdp` tool state are in [../README.md](../README.md) ("Conversations (the viewer daemon)"). The code is `src/mdp/`:
`link.ts` (discovery, backoff), `client.ts` (the tunnel and HTTP client), `proxy.ts` (the routes), `conversation.ts`
and `asks.ts` (what the hub says per agent), `facts.ts` (the merge with the transcript tracker). A machine is only
asked once one of its agents is a Claude agent with a session; `mdp` missing or a daemon that can't be reached
leaves that machine's agents opening as terminals.

Two routes carry files. `POST attachments?name=` takes a raw (non-JSON) body of at most 20 MiB + 64 KiB (`413`
past it; the body is read whole and sent to the daemon, which enforces the 20 MiB), needs `X-Request-Id`, and keeps
its answer (≤ 1 KiB, never a 5xx) for a retry with the same id. It is registered with `rawBody` (`router.addRaw`'s
option, `ctx.addRawRoute(.., { rawBody: true })`) so `http.ts` does not parse it as JSON under the 64 KiB limit that
every other POST has. `GET attachments/<id>` (`/^[0-9a-f]{32}$/`) is piped like `blob`, with `content-disposition`,
`content-security-policy`, `x-content-type-options` and `content-length` passed back.

## Notifications

On by default per device: **Needs you** (an agent is blocked and stays blocked
for the grace period, 10 s, and nobody has seen it). Off by default: **Finished**
(a turn ended that no one has seen, `herdr.seen`). One push per blocked episode;
answering within the grace period sends nothing. Tapping a notification opens
that agent in the app: on its conversation (with the open ask's form for a question) when it is a Claude agent whose
conversation is available, else on its terminal. A needs-you push for an open ask says the ask's summary instead of
the agent's last line. Phones turn them on in the app's Settings (on iOS the app
must be added to the Home Screen first).

While someone is using this computer, a due push waits: it goes out once the
computer has had no keyboard or mouse input for a minute (`awayMs`), and only if
the agent still needs you (or the turn is still unseen). Answering at the desk
sends nothing. The idle time comes from `ioreg` (HIDIdleTime) on macOS, and
`xprintidle` or GNOME's idle monitor on Linux; when it can't be read, pushes go
out as before.

## Tests

```sh
cd mobile-web/host && npm test          # unit tests and test/e2e/host-walkthrough.test.ts
```

`test/mdp/` covers the viewer proxy against a stub daemon (discovery and backoff, the tunnel through a fake `ssh`,
the allow-list, request ids, streaming, asks and their choices, the conversation reasons); nothing starts a real `mdp`.

`test/web/` covers the web origin (streaming, WebSocket, headers, tickets, revoke, remote machines through a fake
`ssh` that runs the bridge locally); `test/e2e/web-walkthrough.test.ts` pairs a fake phone and opens a web pane.

The end-to-end test runs the real host, the app's real pairing client and SSH
layer, an in-process sshd and a fake push service, with fake `tailscale`, `ssh`,
`ssh-keygen` and core. Tests never run the real `hc`, `tailscale serve`,
launchctl or systemctl.
