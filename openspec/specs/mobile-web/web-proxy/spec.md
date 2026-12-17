# mobile-web/web-proxy Specification

## Purpose

Lets the phone load pages that live on `localhost` of this computer or of a machine reached through it, without exposing the app's device token to those pages or opening arbitrary ports.

## Requirements

### Requirement: Pages are served from a separate origin
The host SHALL serve proxied pages on a second HTTPS port of its tailnet name (default 8444), published with `tailscale serve` on start and removed on stop like the app's entry, and never with `funnel`. The app's origin SHALL never proxy pages. Responses from the web origin SHALL never carry the app's cookies or tokens.

#### Scenario: Start and stop
- **WHEN** `herdr-mobile start` runs and the port is free
- **THEN** `tailscale serve status` shows the web port proxied to the host, and after `stop` the serve configuration is as it was before

#### Scenario: Port taken
- **WHEN** the web port is already served by something else
- **THEN** start leaves it alone, prints which port to set with `--web-port`, and the app shows web panes as unavailable

### Requirement: Tickets grant one page
`POST /api/web/open {machine, url}` with a device token SHALL return a URL on the web origin carrying a ticket. A ticket SHALL be single use and expire after 60 s. Opening it SHALL set a cookie, scoped to the web origin, that grants access to that machine and port only, for at most 12 hours or until the device is revoked. A request without a valid cookie or ticket SHALL get 401.

#### Scenario: Reused ticket
- **WHEN** a ticket URL is opened a second time
- **THEN** the host answers 401 and nothing is proxied

#### Scenario: Revoked device
- **WHEN** the device that asked for a page is revoked
- **THEN** its web cookies stop working at once

### Requirement: Only ports the layout names
The host SHALL grant a ticket only for a machine and `localhost` port that a web pane in that machine's layout currently names (`localhost`, `127.0.0.1` or `::1`). Other ports SHALL be refused with 403.

#### Scenario: Port not in a web pane
- **WHEN** the app asks for `http://localhost:22/`
- **THEN** the host answers 403

### Requirement: Streams and WebSockets pass through
The proxy SHALL pass response bodies through as they arrive, without buffering. That covers server-sent events and chunked responses. It SHALL pass WebSocket upgrades through in both directions. It SHALL keep the request path and query unchanged, so pages that use absolute paths work.

#### Scenario: mdp live update
- **WHEN** an open mdp page listens on its `/events` stream and the Markdown file changes on the computer
- **THEN** the event reaches the phone within a second and the page updates

#### Scenario: Dev server hot reload
- **WHEN** a page uses a WebSocket to its own server for hot reload
- **THEN** the WebSocket connects through the proxy and reloads the page on change

### Requirement: Other machines through this computer
A web pane in a space on another machine SHALL be reached through this computer, using the route `machine.list` gives for that machine (ssh target, or its `--via` command) and a bridge on that machine to its `localhost` port. An unreachable machine SHALL give a page that says so, not a hang.

#### Scenario: Preview on mb-air
- **WHEN** the person opens a web pane in a space on mb-air with url `http://127.0.0.1:5174/`
- **THEN** the page is mb-air's port 5174, as the desktop app shows it

#### Scenario: Machine down
- **WHEN** mb-air is unreachable
- **THEN** the web view shows "mb-air can't be reached" within 10 s
