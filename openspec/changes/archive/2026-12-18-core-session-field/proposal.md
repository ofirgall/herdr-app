# Proposal

## Why

The coming Chats view (`chats-view`) lists conversations, not terminals. A
running conversation must be the same row as the closed session fr indexes, and
its groups, pins and archive state are kept by session id. Today a client can
only tell which session a terminal runs for Claude (the `claude.transcript`
label from a dotfiles hook), and any client can overwrite a label. herdr-core
already receives each agent's resume command with its session id (OSC 7577,
`hc resume report`) but keeps that record private on purpose, because it holds a
command and a MAC token. We own the core fork, so the core should publish just
the identity: one public, agent-neutral session field per terminal.

## What Changes

- **herdr-core: a public `session` on the terminal record**: `{ "agent": "claude",
  "id": "<session id>" }`, or absent. It is saved with the record, shown by `hc ls`
  / `hc get`, sent in snapshots, and changes arrive as a new `session` event.
  The resume command and token stay private (`PRIVATE` in `terminals.rs`
  unchanged).
- **herdr-core: `hc resume report --session <agent>:<id>`** puts the identity in
  the signed OSC 7577 frame as a new `session=` key. Older cores ignore unknown
  keys, so new hooks keep working against them.
- **herdr-core: derived identity.** A report without `session=` gets one derived
  from its argv when the command is a known resume form: `claude … --resume <id>`
  (also behind `cswap run <account> --` or `env …`), `codex resume <id>`, `pi
  --session <id>`. That covers pi, which sends 7577 natively, and older hooks.
- **herdr-core: lifecycle.** The field follows the terminal's chosen resume
  record: a newer report (Claude `/clear`, a resume) replaces it, `hc resume
  clear` and the owner's exit remove it. After a lost terminal is recovered, the
  old identity is kept until the resumed agent reports again, so it never
  flickers to "closed".
- **herdr-core: remote machines.** The field travels with mirrored terminals, and
  the mirror applies `session` events.
- **herdr-app: clients read it.** `src/hc.rs` and the phone's `core/events.ts`
  apply the `session` event; mods get it through `terminals()`; `docs/labels.md`
  (or its terminal-record section) and `defaults/AGENTS.md` document it.
- **herdr-app: integrations pass it.** The shipped `herdr-resume.sh` / `.ps1`
  hooks for Claude and Codex call `hc resume report --session`; `herdr-app
  integration status` reports a hook without it as outdated. The dotfiles copy of
  `hooks/herdr-resume.sh` is reinstalled from the app.

## Capabilities

### New Capabilities

- `agent-session`: which agent conversation a terminal runs: how herdr-core
  learns it (explicit report or derived from a resume command), how long it holds,
  and how every client (app, mods, phone, remote mirrors) reads it.

### Modified Capabilities

None in `openspec/specs/`. The in-flight `agent-resume-after-reboot` change
defines `program-resume` and `agent-integrations`; this change builds on them and
does not alter their requirements (a report without `--session` behaves as
before).

## Impact

- `../herdr-core`: `crates/herdr-core/src/cli/resume.rs`,
  `src/resume/{report,protocol}.rs`, `src/resume.rs`, `src/terminals.rs`,
  `src/remote.rs`, event emission, `tests/resume.rs`, `src/SKILL.md`,
  `docs/commands.md`. Needs a core release before the Chats view relies on it.
- `herdr-app`: `src/hc.rs`, `src/integration/assets/{claude,codex}/herdr-resume.*`,
  integration status check, `mobile-web/app/src/core/events.ts` and its record
  type, `docs/labels.md`, `defaults/AGENTS.md`, `src/SKILL.md`.
- `~/dotfiles`: `packages/herdr/herdr-app/hooks/herdr-resume.sh` refreshed by
  `herdr-app integration install claude`.
- Compatibility: additive. Old clients ignore the field and the unknown event
  kind; old cores ignore `session=`.
