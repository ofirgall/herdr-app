# Design

## Context

The desktop reaches herdr-core by starting `hc connect` and speaking a
framed protocol over its stdin and stdout (`src/hc.rs`). It first sends one
JSON line, `hello` with `framed: true`, and gets one JSON line back. After
that, every message is a frame with a 9-byte header: channel u32 LE, kind
u8, length u32 LE. Channel 0 carries JSON-RPC. Each `events.subscribe` and
`terminal.attach` returns its own channel, which carries DATA, CREDIT,
CLOSE, RESIZE, FOCUS, FACTS and AUTOMATIC_INPUT frames.

The desktop reaches other machines through its local core, which runs
ssh or a `--via` command (`src/tunnel.rs`). The phone can't run a
local core, so it connects to each machine's core on its own. Each
machine's layout lives in that machine's `herdr-app` document
(`src/mirror.rs`). Seen and pinned state lives in terminal labels
(`docs/labels.md`). Both are visible to any client with a core
connection.

See proposal.md for the motivation and specs/mobile-web/* for the
required behavior.

## Goals / Non-Goals

**Goals:**
- End-to-end SSH from the phone to each machine. The relay is untrusted.
- Reuse the core API exactly as the desktop uses it, so the core needs no
  changes and any supported core version works.
- A PWA that installs to the iOS and Android home screens and works in
  portrait with the on-screen keyboard open.

**Non-Goals:**
- Writing layout documents, which the desktop owns in this version.
- Background connections or notifications (iOS suspends PWAs).
- Reaching machines through the desktop's core: each machine is dialed
  directly.
- Sharing code with the Rust app. The protocol is small, so it is
  written again in TypeScript, with fixtures taken from `src/hc.rs` tests.

## Decisions

### D1. SSH runs in the browser; the relay only forwards bytes
```
phone (SSH client) ──wss──► relay ──tcp──► sshd ──► hc connect ──► herdr-core
```
- **Chosen:** an SSH client in the page, carried over a WebSocket to a
  relay that copies bytes to TCP.
- **Alternative:** the relay terminates SSH and exposes JSON over
  WebSocket. It is simpler on the phone, but the relay would hold keys
  and see every keystroke. Rejected.
- **Alternative:** a small HTTP server next to the core on each
  machine. That adds a process to install and keep alive per machine,
  and gives up the SSH access people already have. Rejected.

### D2. SSH library: `@microsoft/dev-tunnels-ssh`, checked by a spike
It is a TypeScript SSH library that is described as working in browsers,
using WebCrypto there. It is expected to provide public-key auth, exec
channels and a custom stream as its transport; the spike confirms each
of these. The fallback is a WASM build of a Rust client
(russh). Task 2 is a time-boxed spike that proves the full chain on iOS
Safari before anything else is built on it.

Spike result (date 2026-12-16): automated proof in Node 26 with the
library's WebCrypto code path forced on (the library picks it when `self`
exists, as in a browser), against an in-process ssh2 server behind a
ws-to-tcp bridge (`test/ssh/ssh.test.ts`). (a) Custom stream: works with
the library's `WebSocketStream` over our WebSocket (global `WebSocket` and
`ws` both tested). (b) The library has no ed25519 at all (RSA and ECDSA
only), so `src/ssh/ed25519.ts` adds a `PublicKeyAlgorithm` named
`ssh-ed25519` plus a `KeyPair` that wraps the CryptoKey pair. It is put
first in `SshSessionConfiguration.publicKeyAlgorithms`; signing goes
through `crypto.subtle.sign` on a non-extractable key, and the same
algorithm verifies servers' ed25519 host keys. No fallback was needed.
(c) Host key: the `onAuthenticating` event with
`SshAuthenticationType.serverPublicKey` gives the host `KeyPair`;
its wire blob hashed with SHA-256 equals the ssh-keygen fingerprint (and
ssh2's). (d) `openChannel("session")` plus `CommandRequestMessage`: stdin
via `channel.send`, stdout via `onDataReceived`, stderr via
`onExtendedDataReceived` (both handlers must call `adjustWindow`), exit
status via `onClosed`. Build note: Vite fails on the library's
node-only requires (`node-rsa`), so the bundler config needs the small
stub plugin in `spike/vite.config.ts`; the spike page builds with
`npx vite build spike --outDir ../dist-spike`. Still to do by hand: run
`spike/` on a real iPhone (Safari and home-screen PWA) and Android Chrome;
no browser was available to load the bundle here.

### D3. Keys: WebCrypto ed25519, non-extractable, in IndexedDB
The key is generated with `crypto.subtle.generateKey('Ed25519', false,
['sign'])`. Only the public key is exported, as an `ssh-ed25519` line.
The SSH library signs through a key-provider callback. If the spike
finds the library needs raw private key bytes, the plan falls back to an
extractable key wrapped by a WebAuthn-derived key, and the security note
in the README changes to match.

Spike result (date 2026-12-16): no fallback. The library does not ask for
private key bytes: client auth only calls `Signer.sign(data)`, so a custom
`KeyPair` holding the non-extractable CryptoKey signs with
`crypto.subtle.sign({name:'Ed25519'})`. `exportKey` on the private key
rejects (tested). Only the public key is exported (`raw`, 32 bytes) and
written as the `ssh-ed25519` line. Whether iOS Safari and Android Chrome
accept non-extractable Ed25519 in WebCrypto is still to be checked by
hand on the devices.

### D4. Running `hc connect`
Herdr's core installer puts `hc` in `~/.local/bin` (`HC_INSTALL_DIR`;
`src/core_bin.rs`, `src/setup.rs` "Install it for me"). The app itself
finds it on the login shell's PATH, then in a list of usual directories
(`~/.local/bin`, Homebrew, mise, Nix, cargo), because a login PATH often
lacks `~/.local/bin`. On the author's Mac, `sh -lc 'command -v hc'` and
`zsh -lc 'command -v hc'` both give `~/.local/bin/hc` (dotfiles add it);
a stock Linux login shell may not.
The command exec'd over SSH is
`sh -c '"${SHELL:-sh}" -lc "exec hc connect"; s=$?; [ "$s" = 127 ] && [ -x "$HOME/.local/bin/hc" ] && exec "$HOME/.local/bin/hc" connect; exit "$s"'`
(`HC_CONNECT_COMMAND` in `src/ssh/ssh.ts`). The user's login shell loads
the profile PATH (the same reason `src/remote_shell.rs` loads login
profiles); on "command not found" (127) the fallback `~/.local/bin/hc` is
tried. The whole thing is one single-quoted word so any remote login
shell passes it through. Cost: when the fallback is used, the shell's
"hc: not found" line has already gone to stderr. Task 4.1's Linux and
macOS ssh checks are still to be done by hand. stderr is read so the JSON
error and hint that `hc` prints show up as the machine's error, the same
way `connect_error` in `src/hc.rs` handles it.

### D5. Protocol layer mirrors `src/hc.rs`
`core.ts` does the following:
- Frames bytes and tracks the RPC ids it is waiting on.
- Routes channels, keeping frames that arrive before their attach reply
  in an "early" buffer, as the Rust code does.
- Grants credit: 1 MiB at subscribe, and the bytes drawn for terminals.
- Checks the hello against generation 1, the version in
  `distribution/core-version` (copied at build time) and the method list.

`events.ts` ports `EventLines`. It splits lines across frames, applies
the `seq` rule, resyncs on `missed`, and handles the per-type changes,
including `agent_since`. Unit tests replay the same cases as the Rust
tests (`the_event_stream_keeps_the_terminals_as_the_core_has_them` and
others).

### D6. UI: Preact + xterm.js, no router library
- Five screens, matching the Herdr mobile canvas mockups.
- Preact with signals keeps the bundle small for phones.
- xterm.js draws terminals, with its fit addon for size.
- Navigation is a hash route per screen.
- State is held per machine: `{connection, terminals, layout}`.

### D7. Seen writes follow `docs/labels.md`
A small state machine for each open terminal: it writes on the `turn`
event, once per turn, only while visible and in the foreground, and
only to raise the value. Page Visibility API events decide whether the
app is in the foreground.

### D8. Relay: Node + `ws`, one file, configured by env
- `RELAY_TOKEN` and `RELAY_ALLOW` (a list of `host:port` pairs).
- Path `/ssh?host=..&port=..`. The token goes in the
  `Sec-WebSocket-Protocol` header, so it stays out of URLs and logs.
- Ships with a systemd unit and Dockerfile examples. Put TLS in front
  with Caddy or Tailscale Serve; the relay has no TLS of its own.

### D9. Where it lives and how it's tested
```
mobile-web/
  app/     Vite PWA (src/{ssh,core,events,labels,ui}/, tests with vitest)
  relay/   relay.ts, tests with vitest + a local TCP echo server
  README.md
```
`just mobile-test` runs both test suites. CI picks it up only after Can
agrees, so the Rust CI stays as it is until then.

## Risks / Trade-offs

- [The SSH library can't do ed25519 with a non-extractable key on iOS
  Safari] → The spike (task 2) checks this first. Fallback order:
  library key provider → russh WASM → wrapped extractable key.
- [iOS kills WebSockets in the background] → Reconnect on
  `visibilitychange` and resubscribe from scratch. That is cheap,
  because snapshots carry full state.
- [The relay is open to the internet] → It needs a token and an allow
  list. It only ever reaches sshd, which still requires the phone's key.
- [`hc` not on the login PATH] → The fallback path, plus an error that
  names the fix.
- [Older cores without `automatic_input`] → Plain DATA is used then, as
  the desktop does.
- [Phone resizes the desktop's terminal] → The phone resizes only while
  in front. The desktop already takes its size back on click
  (CHANGELOG, "another device (your phone)").
- [A Node toolchain in a Rust repo] → It is isolated under
  `mobile-web/`. Can's go-ahead is needed before the PR (proposal,
  Impact).

## Migration Plan

This is new and opt-in: nothing existing changes. To deploy:
1. Run the relay on a host the phone can reach, with TLS.
2. Host the built PWA as static files, on the same origin as the relay
   or a different one.
3. Add the phone's public key to each machine.

To roll back, stop the relay. Machines and cores are not touched.

## Open Questions

- Does pi accept a first prompt as a plain argument, as claude and codex
  do? If not, New agent starts pi without one.
- Should the PWA and the relay come from one origin by default? This only
  changes the deploy docs.
