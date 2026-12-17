# Design

## Context

- **Web panes in the layout:** a web pane is a block whose content is
  `{"mod": "@web", "props": {"url": ...}}` in a machine's `herdr-app`
  layout document (`src/webview.rs`, `defaults/AGENTS.md`). The desktop
  shows it in the system web view.
- **Other machines' pages:** in a space on another machine, `localhost`
  in the URL means that machine. The desktop reaches it with a local
  listener per port. Each connection runs the machine's transport from
  `machine.list` (ssh target or `--via` command) with a bridge there
  (python3, nc or bash) that joins stdin and stdout to the port
  (`src/tunnel.rs`, `bridge()`).
- **The phone today:** it reads each machine's layout through the host
  computer's core (`mobile-web/app/src/core/layout.ts`, terminals only)
  and talks to the host service on one origin. That origin is the
  tailnet name on 443 → 127.0.0.1:8077; it serves the app, `/ssh` and
  `/api/*`.
- **mdp:** it serves a document page with live updates over server-sent
  events (`EventSource('<base>/events')`). Its conversation page calls
  absolute paths (`/api/s/<session>/events`). Dev servers use WebSockets
  for hot reload.

## Goals / Non-Goals

**Goals:**
- Read and use, on the phone, any web pane that points at `localhost` on
  this computer or on a machine reached through it, with live updates.
- Keep the device token and the host API out of reach of proxied pages.
- Proxy only what the layout names.

**Non-Goals:**
- Creating, closing or moving web panes from the phone.
- `file://` pages (they'd need the desktop's file scheme on the host).
- Rewriting pages or their URLs.

## Decisions

### D1. A second origin, not a path under the app
Pages are served from `https://<tailnet name>:8444` (configurable with
`--web-port`), proxied by `tailscale serve --https=8444` to a second
listener at 127.0.0.1:8078. A request's path and query are passed
through unchanged.

Why:
- **Isolation:** a proxied page runs arbitrary code. On the app's origin
  it could read the device token from storage and call `/api/*`. A
  different port is a different origin, so it can do neither.
- **Absolute paths:** a path prefix such as `/web/5174/` breaks every
  page that uses absolute paths (mdp's conversation page, most dev
  servers). With its own origin, the page sees the paths it expects.

Alternatives considered:
- Path prefix with HTML rewriting: fragile, and still on the app's
  origin.
- One port per page: `tailscale serve` entries come and go with every
  pane, and the serve state grows.

### D2. Tickets and a routing cookie
The app calls `POST /api/web/open {machine, url}` on the app origin with
its device token. The host checks that the layout names the URL (D3) and
answers `{url: "https://<name>:8444/__herdr/open?t=<ticket>&to=<path>"}`.
The web listener redeems the ticket once (60 s life). It sets cookie
`herdr-web=<grant>` and redirects to `<path>`. The cookie is HttpOnly,
Secure, SameSite=Lax, Path=/, and lasts 12 h.

A grant names `{deviceId, machine, port}`, and the host keeps it in
memory. Revoking a device drops its grants, through the pairing hook
`onDeviceRevoked`.

Several open pages share the cookie jar of the web origin. So the cookie
holds the most recent grant, and every response sets it again. The app
shows one page at a time, and opening another page issues a new ticket.
A page with two live tabs in Safari would follow the newer grant. That's
acceptable for v1 and documented.

The page loads in an iframe from the app. The web origin and the app
share a site (same host name), so the cookie is not third-party and
Safari keeps it.

### D3. What may be proxied
A ticket is granted only if, at that moment, the named machine's layout
has an `@web` block with this exact URL, and the URL's host is
`localhost`, `127.0.0.1` or `[::1]`. The host reads the layouts with
`doc.get {name: "herdr-app", on}` through its core link, as the app
does. The grant pins the port, so a page can't reach other ports. A
request to another port, by Host header or absolute URL, is refused.

### D4. Streaming proxy
Plain Node `http`, with no buffering. The proxy pipes the request body
up and the response body down. It writes headers as soon as they
arrive and flushes each chunk, which covers SSE and chunked responses.
It handles `upgrade` by piping both sockets after the 101 response.

Before forwarding, it strips the client's `herdr-web` cookie and any
`Authorization` header. It drops hop-by-hop headers. It passes the
target's own `Set-Cookie` through on the web origin.

### D5. Other machines: a bridge per connection
Each upstream connection to `<machine>:<port>` runs the machine's route
from `machine.list`: `ssh <target> <bridge>`, or `sh -c '<via> "$1"'`.
The bridge script is the same as `src/tunnel.rs`'s, which is the first
of python3, nc or bash /dev/tcp found there. The child's stdin and
stdout are the TCP stream.

The host uses the user's ssh config and keys, as the desktop does. A
connection that doesn't produce bytes within 10 s gets a 502 page that
names the machine. Connections are per request; keep-alive goes through
the same child while it lives.

### D6. App
- **Layout:** the layout parser also collects `@web` blocks with their
  tab and machine.
- **Spaces:** rows show a globe icon and the page's host and port.
- **Web pane screen (`#/w/<machine>/<block id>`):** it gets a ticket,
  then shows an iframe full screen under a slim bar with Back, Reload
  and "Open in Safari". A failed ticket shows the reason (403 not in
  layout, 409 web port unavailable, 502 machine down).
- **Public pages:** a public `https://` page goes in the iframe
  directly; a site that refuses framing gets "Open in Safari".
- **Demo:** a fake `@web` block that serves a small page with an SSE
  clock.

## Risks / Trade-offs

- **Shared cookie jar:** two pages in Safari tabs at once → the older one
  starts loading the newer page's port. Mitigation: the in-app view shows
  one page at a time. A per-page subdomain isn't available on one tailnet
  name.
- **Sites that refuse framing** (`X-Frame-Options`, CSP `frame-ancestors`)
  → the iframe stays blank. Mitigation: the proxy may drop those two
  headers on localhost targets only, since the page is the person's own
  server. Public pages get "Open in Safari".
- **Long-lived SSE through Tailscale and iOS** → iOS suspends the app in
  the background, and the stream reconnects on return. mdp's `EventSource`
  reconnects on its own.
- **Remote bridges** depend on python3, nc or bash on the machine. That's
  the same dependency the desktop has.
- **A port in the layout serving something sensitive** → only the person's
  own layout names ports, the person's own device asks, and the
  `tailscale serve` entry is tailnet-only.

## Migration Plan

New listener, routes and serve entry; nothing existing changes. A host
started before this change keeps working, and web panes show as
unavailable until it restarts. Rollback: stop the host, which removes
both serve entries, and run the previous build.

## Open Questions

- Should the web port also be offered to the desktop browser (a link from
  `herdr-mobile status`)? Not needed for the phone; leave out unless
  asked.
