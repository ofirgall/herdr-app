# Spec Delta

## Purpose

Runs everything the phone needs on the computer that runs Herdr: the app, the relay, pairing and push, from one command and on one tailnet-only HTTPS address.

## ADDED Requirements

### Requirement: One process serves app, relay and APIs on one origin
`herdr-mobile start` SHALL run one process. It serves the built app at `/`, the relay at `/ssh`, and the pairing and push APIs under `/api`, all on one local port bound to 127.0.0.1.

#### Scenario: Same origin
- **WHEN** the host service runs and the phone opens its URL
- **THEN** the app, the relay WebSocket and the API answer on that one origin, and the app needs no relay URL typed in

### Requirement: Start publishes on the tailnet only
`start` SHALL publish the local port with `tailscale serve` over HTTPS and print the resulting `https://<machine>.<tailnet>.ts.net` URL and a QR code of it. It SHALL never use `tailscale funnel`.

#### Scenario: First start
- **WHEN** a person runs `herdr-mobile start` on a computer with Tailscale up and HTTPS certificates enabled
- **THEN** the service is reachable at the printed ts.net URL from devices on the tailnet, and not from the internet

#### Scenario: Path already served
- **WHEN** `tailscale serve` already serves something else at `/` on port 443
- **THEN** `start` changes nothing in Tailscale and prints how to serve on another HTTPS port, and the command it would run

#### Scenario: Funnel on
- **WHEN** Tailscale Funnel is on for the port the service would use
- **THEN** `start` refuses and says why

### Requirement: Start checks what the phone will need
`start` SHALL check, and report each problem with its fix: Tailscale is running and logged in, HTTPS certificates are available, herdr-core answers `hc connect` with a supported version, sshd accepts connections on 127.0.0.1:22, and the built app exists.

#### Scenario: Remote Login off on macOS
- **WHEN** nothing listens on 127.0.0.1:22 on macOS
- **THEN** `start` says to turn on System Settings → General → Sharing → Remote Login, and keeps running the parts that don't need it

### Requirement: Runs as a user service on request
`start --service` SHALL install and start a per-user service (launchd LaunchAgent on macOS, systemd user unit on Linux) that runs the host service at login, and `stop --service` SHALL remove it. No step needs root.

#### Scenario: Survives a reboot
- **WHEN** a person ran `start --service` and then restarts the computer and logs in
- **THEN** the host service is running again without any command

### Requirement: Status, stop and logs
The CLI SHALL offer `status` (URL, uptime, core version, paired devices count, push on or off, last error), `stop`, and `logs`. `stop` SHALL remove the `tailscale serve` entry it created, and nothing else.

#### Scenario: Stop cleans up its own entry
- **WHEN** a person runs `herdr-mobile stop`
- **THEN** the process exits and only the serve entry that `start` added is removed

### Requirement: State lives in one private folder
The host service SHALL keep its state (VAPID keys, device records, push subscriptions, settings) in `~/.config/herdr-mobile/`, with files readable only by the user (mode 600, folder 700).

#### Scenario: Permissions
- **WHEN** the host service creates its state for the first time
- **THEN** the folder is mode 700 and every file in it is mode 600
