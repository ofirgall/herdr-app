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
- The app only reads the machine's layout document; it never writes it.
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
- No layout editing: spaces and tabs are read only; create them on the desktop.
- iOS drops sockets when the app is in the background. The app reconnects and
  resubscribes when you return to it.
- The SSH layer, pairing and push are tested end to end in Node (and the host
  live on a Mac over Tailscale); the check on a real iPhone and Android browser
  is still pending.

## Plan

The design and specs are in
[openspec/changes/add-mobile-web-mvp](../openspec/changes/add-mobile-web-mvp/)
and [add-mobile-onboarding-and-push](../openspec/changes/add-mobile-onboarding-and-push/).
