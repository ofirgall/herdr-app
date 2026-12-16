# Herdr mobile relay

A tiny WebSocket-to-TCP relay. A browser cannot open a raw TCP connection, so
the Herdr mobile web app opens a WebSocket to this relay, and the relay opens
one TCP connection to a machine's SSH port and copies bytes both ways. SSH
runs end to end between the browser and the machine: the relay never holds
keys and only sees encrypted SSH bytes. It never parses or logs them.

## Configuration (env)

| Variable | Default | Meaning |
| --- | --- | --- |
| `RELAY_TOKEN` | required | Shared secret. The relay refuses to start without it. |
| `RELAY_ALLOW` | required | Comma-separated `host:port` pairs the relay may connect to. |
| `RELAY_PORT` | `8022` | Listen port. |
| `RELAY_HOST` | `127.0.0.1` | Listen address. |
| `RELAY_CONNECT_TIMEOUT_MS` | `10000` | TCP connect timeout. |

Endpoint: `/ssh?host=<h>&port=<p>`. The client offers the WebSocket
subprotocols `herdr-relay` and `token.<TOKEN>`; the relay selects
`herdr-relay` and never echoes the token. Wrong or missing token gives 401, a
target off the allow list gives 403, before any TCP connection is opened.

Each finished session logs one JSON line to stdout (time, target, duration,
byte counts, close reason). Nothing else is logged.

## Embedding (host service)

`startRelay` can also be used as a library by the Herdr mobile host:

- `authorize(token) => boolean | Promise<boolean>` replaces the shared
  `token` check (`token` becomes optional). A missing token is 401 without
  calling it; a throw is 401. It is awaited before any TCP connect.
- `allow` may be a function returning `string[]`; it is evaluated per
  connection, so changes apply to the next connection and existing sessions
  are untouched.
- Mount mode: `startRelay({ server, path: '/ssh', ... })` attaches to an
  existing `http.Server` without listening. Only upgrades whose pathname equals
  `path` are handled; others are left for other handlers. `close()` detaches
  the handler and ends its sessions but does not close the server.

## Run

```sh
npm ci
RELAY_TOKEN=change-me RELAY_ALLOW=vps.example.com:22,10.0.0.5:22 npm start
```

## systemd

```ini
# /etc/systemd/system/herdr-relay.service
[Unit]
Description=Herdr mobile relay
After=network.target

[Service]
WorkingDirectory=/opt/herdr-relay
Environment=RELAY_ALLOW=vps.example.com:22
EnvironmentFile=/etc/herdr-relay.env   # contains RELAY_TOKEN=...
ExecStart=/usr/bin/npx tsx src/relay.ts
Restart=on-failure
User=herdr-relay
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

## Docker

```sh
docker build -t herdr-relay .
docker run -d -p 127.0.0.1:8022:8022 \
  -e RELAY_TOKEN=change-me -e RELAY_ALLOW=vps.example.com:22 herdr-relay
```

The image listens on `0.0.0.0` inside the container; publish it on
`127.0.0.1` only, as above.

## TLS

The relay has no TLS. Browsers on https pages need `wss://`, so put a proxy in front.

Caddy:

```
relay.example.com {
    reverse_proxy 127.0.0.1:8022
}
```

Tailscale (tailnet only):

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8022
```

## Security notes

- Keep `RELAY_ALLOW` tight: list only the exact SSH hosts and ports you use.
  It is the only thing stopping the relay from being a general TCP proxy.
- Use a long random `RELAY_TOKEN` (`openssl rand -hex 32`).
- Bind to `127.0.0.1` and expose it only through the TLS proxy.
