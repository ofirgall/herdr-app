# Proposal

## Why

Agents in Herdr often wait for a person (a y/n question, a permission
prompt), and that person is often away from the desk. The official phone
app is closed source. We want an open, installable web app (PWA) that
reaches the same herdr-core the desktop uses, over the same SSH access, so
anyone can check agents, answer them and start new ones from a phone.

## What Changes

- New `mobile-web/` folder in this repo: a Vite + TypeScript PWA and a
  small WebSocket-to-TCP relay. Nothing in the desktop app (`src/`,
  `crates/`, `defaults/`) changes.
- The phone keeps an SSH key it generated itself and opens SSH from the
  browser. The relay only forwards encrypted bytes to the machine's SSH
  port.
- Over SSH it runs `hc connect` on the machine and speaks the same framed
  protocol as the desktop: JSON-RPC on channel 0, terminal streams on
  their own channels (`src/hc.rs`).
- MVP screens: Machines and Add machine, Agents inbox, Terminal, Spaces
  (read-only) and New agent.
- Seen and pinned state is shared with the desktop and other clients
  through the `herdr.seen` and `herdr.pinned` terminal labels
  (`docs/labels.md`).
- Out of scope for the MVP: push notifications, writing layout documents
  (creating, renaming or closing spaces and tabs), web panes and tunnels,
  scrollback search, and several keys per device.

## Capabilities

### New Capabilities
- `mobile-web/ssh-relay`: The relay that bridges a browser WebSocket to one machine's SSH port. It never sees plain text and refuses targets it isn't allowed to reach.
- `mobile-web/machine-connection`: Adding a machine, the phone's SSH key, connecting over SSH, running `hc connect`, the hello check, and reconnecting.
- `mobile-web/agents-inbox`: The list of agents across machines, grouped into needs you, working, done and idle, plus shared seen and pinned state.
- `mobile-web/terminal-view`: Attaching to a terminal, drawing it, typing into it, the extra key bar and quick replies, resize, and flow control.
- `mobile-web/spaces-browser`: A read-only view of each machine's spaces, tabs and terminals from its layout document.
- `mobile-web/agent-launch`: Starting a new agent on a chosen machine and folder.

### Modified Capabilities
None.

## Impact

- **Code:** new `mobile-web/app/` (PWA) and `mobile-web/relay/`, each
  with its own `package.json` and tests, plus a `just` recipe that runs
  their tests. The Rust build, `defaults/` and the window manual are
  untouched.
- **Core API used:** `hello`, `events.subscribe`, `terminal.attach`,
  `terminal.run`, `terminal.label` and `doc.get`. All of these exist in
  the oldest core the app supports (`distribution/core-version`, 0.1.11).
  Nothing new is asked of herdr-core.
- **Dependencies:** a browser SSH client library, xterm.js, Vite and a
  WebSocket server library for the relay.
- **Operations:** someone has to host the relay somewhere the phone can
  reach (the VPS itself, or a Tailscale node). Machines must allow
  public-key SSH for the phone's key.
- **Process:** AGENTS.md asks for Can's agreement before adding to this
  repo. This folder adds a Node toolchain beside the Rust one, so it
  needs his go-ahead before the PR.

- **Approval (task 0.1), 2026-12-17:** `mobile-web/` lives on the fork (`ofirgall/herdr-app`) only. Upstream approval was not sought; nothing is proposed to `herdrdev/herdr-app`.
