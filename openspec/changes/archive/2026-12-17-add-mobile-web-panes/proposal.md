# Proposal

## Why

Spaces on the desktop hold web panes as well as terminals: `mdp` shows a
live Markdown preview or a Claude conversation in one, and people keep dev
servers, dashboards and docs there. The phone shows terminals only, so a
space that is half web pane looks half empty, and the preview an agent
just opened can't be read away from the desk. The page can't simply be
loaded on the phone either: most web panes name `localhost` on the
computer (mdp serves on `127.0.0.1:<port>`), which the phone can't reach.

## What Changes

- **Web panes in the app:** Spaces lists each tab's web panes (`@web`
  blocks in the layout) next to its terminals, with the page's title or
  host and port. Tapping one opens it full screen in the app, with a back
  button, a reload button and "Open in Safari".
- **Web proxy on the host:** the host service serves web pages from a
  second origin on the tailnet name (its own HTTPS port, default 8444,
  set up with `tailscale serve` like the app's port). It proxies to a
  `localhost` port on this computer, streaming responses as they come
  (server-sent events, chunked bodies) and passing WebSocket upgrades
  through. So mdp's live updates, and dev servers' hot reload, work.
- **Access:** the app asks the host for a short-lived, single-use ticket
  for one page with its device token. Opening the ticket on the web
  origin sets a cookie for that page only. Pages never run on the app's
  origin, so a proxied page can't read the device token or call the
  host's API.
- **Other machines:** a web pane in a space on another machine (its
  `localhost` is that machine's) is reached through this computer, as the
  desktop app does it (`src/tunnel.rs`): the host runs the machine's own
  transport from `machine.list` with a small bridge there.
- **Pages that aren't `localhost`:** a public `https://` page opens
  directly; a `file://` page or a private address that isn't `localhost`
  shows "Open on your computer" instead.
- Out of scope: editing, splitting or opening new web panes from the
  phone, `file://` pages, proxying arbitrary ports the layout doesn't
  name, and a web view outside the installed app.

## Capabilities

### New Capabilities
- `mobile-web/web-panes`: The app's view of web panes. It lists them in Spaces, opens one full screen, gets a ticket from the host, and handles pages it can't show.
- `mobile-web/web-proxy`: The host's web origin. It covers tickets and cookies, the ports and machines it proxies to, streaming and WebSocket pass-through, the `tailscale serve` entry for the second port, and the isolation from the app's origin.

### Modified Capabilities
None. `mobile-web/host-service` and `mobile-web/spaces-browser` come from
unarchived changes (`add-mobile-onboarding-and-push`, `add-mobile-web-mvp`).
This change only adds new capabilities, so those changes can be archived
before or after it.

## Impact

- `mobile-web/host`: a second HTTP listener (127.0.0.1:8078) for the
  proxy, ticket API routes on the main listener, a second
  `tailscale serve` entry, a bridge for other machines, and status and
  README updates.
- `mobile-web/app`: layout parsing for `@web` blocks, Spaces rows, a web
  pane screen with an iframe, and the demo.
- `src/` (the desktop app): no change. The layout document is read-only
  here.
- Security: pages are proxied only for ports named by a web pane in the
  layout, and only on a separate origin. Tickets are single use and
  expire after 60 s, and cookies are scoped to the web origin.
