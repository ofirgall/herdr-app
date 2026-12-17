# Tasks

## 1. Host: web origin (spec: mobile-web/web-proxy, design D1, D4)

- [x] 1.1 Second listener on 127.0.0.1:8078 with a streaming reverse proxy to a granted `127.0.0.1:<port>`: headers forwarded as they arrive, bodies piped, WebSocket upgrades piped both ways, the `herdr-web` cookie and `Authorization` stripped, hop-by-hop headers dropped, and `X-Frame-Options` and CSP `frame-ancestors` dropped for localhost targets. Verify with vitest against a local test server: an SSE event arrives at the client before the response ends, a chunked body streams, a WebSocket echoes both ways, path and query are unchanged, and no cookie or authorization header reaches the target.
- [x] 1.2 `tailscale serve` entry for the web port (default 8444, `--web-port`), added and removed with the app's entry. A taken port is left alone with a message, and `funnel` is never used. `status` shows the web origin. Verify with vitest on serve fixtures, and live on this Mac: `start`, then `tailscale serve status` shows both entries, then `stop`, and the before and after diff is empty.

## 2. Host: tickets and grants (spec: mobile-web/web-proxy, design D2, D3)

- [x] 2.1 `POST /api/web/open {machine, url}` (device token): it checks the URL against that machine's layout (`doc.get {name: "herdr-app", on}`) and its host against localhost, 127.0.0.1 and ::1, then returns a ticket URL. The 60 s ticket is single use. Redeeming it at `/__herdr/open` sets the grant cookie and redirects. Grants live 12 h in memory and are dropped on revoke. Answers: 403 for a URL not in the layout, 409 when the web port is unavailable. Verify with vitest: a reused or expired ticket gets 401, a port not in the layout gets 403, a revoked device's cookie gets 401 at once, and another port by Host header is refused.

## 3. Host: other machines (spec: mobile-web/web-proxy, design D5)

- [x] 3.1 The upstream for a remote grant: route from `machine.list` (ssh target or `--via`), with the same bridge script as `src/tunnel.rs`. A 502 page names the machine when there are no bytes within 10 s. Verify with vitest using a fake `ssh` runner that execs the bridge locally against a test server (SSE and WebSocket through it), and a fake unreachable route that gives the 502 within the time limit.

## 4. App (spec: mobile-web/web-panes, design D6)

- [x] 4.1 Layout: collect `@web` blocks (url, block id, tab, machine) from each machine's layout, including other machines read through the host computer. Verify with vitest on layout fixtures: a block in a split, in a stack, and floating, plus a remote machine's ids qualified like terminals.
- [x] 4.2 Spaces rows for web panes, updated on layout change. Rows are disabled with a note on phones without a host, and on hand-added machines. Verify with vitest and a demo screenshot.
- [x] 4.3 Web pane screen `#/w/<machine>/<block>`: it gets a ticket, then shows an iframe with Back, Reload and "Open in Safari" (a fresh ticket each time). The 403, 409 and 502 errors each get their own message. `file://` and private non-localhost pages show "Open on your computer", and public https pages open directly. Verify with vitest for each case, and demo screenshots at 390×844.
- [x] 4.4 Demo: a fake web pane serving a page with an SSE clock through a fake host. Verify with a demo screenshot showing the clock updating.

## 5. End to end and docs

- [x] 5.1 Host e2e: pair a fake phone, start a local SSE server, put an `@web` block naming it in the fake core's layout, and open a ticket over HTTP. Then: events stream through the web listener, a second redeem fails, and after revoke the cookie gets 401. Verify by running it 3× in a row.
- [x] 5.2 Live on this Mac, with the user's go-ahead: open an mdp preview in a space and open it from the phone. Edit the file and see the page update. Check `tailscale serve status` before and after `stop`.
- [x] 5.3 Docs: `mobile-web/host/README.md` (web origin, `--web-port`, security notes) and `mobile-web/README.md` (web panes on the phone, limits). Verify by reading them against the commands.
