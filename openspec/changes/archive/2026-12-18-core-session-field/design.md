# Design

## Context

- A terminal's resume state lives in `Resume` (`../herdr-core/crates/herdr-core/src/resume.rs`):
  one `Word` per reporting pid, each holding an optional `Record { owner, ancestors,
  argv, reported_cwd, … }`. `apply` (:138) accepts signed frames, `choice` (:181)
  picks the outermost record (one whose owner is no other record's ancestor,
  newest offset wins), and `check_exit` (:219) drops a record 2 s after its owner
  exits. Recovery (`kept.rs`) gives the terminal a fresh `Resume`.
- The frame (`resume/report.rs`, parsed by `resume/protocol.rs` `parse` :248) is
  `pid=…:time=…:argv=b64,…[:cwd=b64]:mac=…`; unknown keys are ignored.
- `terminals.rs` hides `resume` through `PRIVATE` (:434), and a test
  (`terminal_projection_never_serializes_resume_data`) guards it.
- Clients apply incremental events by kind in three places: the core's remote
  mirror (`remote.rs`), the app (`src/hc.rs` `apply`, ~:193) and the phone
  (`mobile-web/app/src/core/events.ts` ~:200). Unknown kinds are ignored there.
- The Claude hook (`src/integration/assets/claude/herdr-resume.sh`) already reads
  `session_id` from the hook input before calling `hc resume report`.

## Goals / Non-Goals

**Goals:** one public identity per terminal, computed by the core, agent-neutral,
cheap to read on every client, and stable across recovery.

**Non-Goals:** exposing the resume command; tracking several conversations per
terminal (subagents stay a Claude-transcript concern); reading transcripts in
the core; any fr integration (that is `chats-view`).

## Decisions

1. **A derived field, not a label.** `Terminal.session: Option<Session>` is set by
   the core from `choice()` and is public (not in `PRIVATE`). Labels are writable
   by any client and per-agent (`claude.transcript`), so they cannot be the key.
   *Alternative:* a reserved label `herdr.session` written by hooks: no core
   change, but forgeable and needs every agent to cooperate.
2. **Explicit key in the frame, derivation as fallback.** `Record` gains
   `session: Option<Session>`, filled from a new `session=<b64 agent:id>` frame key,
   else from `derive(argv, owner name)`. Derivation lives in one small pure
   function with a table of forms (`claude --resume`, `codex resume`, `pi
   --session`, skipping `env` assignments/options and `cswap run <acct> --`, where
   the owner name supplies the agent when argv[0] is a wrapper).
   *Alternative:* derivation only: breaks whenever an agent changes its CLI.
3. **Recompute on every change of the chosen record.** After `apply`,
   `check_exit` and `clear`, the terminal compares `choice().session` with
   `t.session`; on a difference it stores it and emits a `session` event with
   `{ "session": … }` (`null` when gone). One code path covers /clear, resume,
   exit and clear.
4. **Sticky across recovery.** `t.session` is a terminal field, not part of the
   fresh `Resume`, so recovery keeps it; it changes only when the recovered
   `Resume` next yields a different choice (the agent's next report) or the
   resume fails and the terminal falls back to a shell (cleared then).
5. **Event name `session`.** Clients add one line each:
   `"session" => set(&["session"])`. Snapshots need nothing.
6. **Hooks pass it; status checks it.** The shipped hooks add `--session
   claude:$session` / `codex:$session`. `integration status` already compares the
   installed script with the asset (`State::Outdated`), so updating the asset is
   enough.

## Risks / Trade-offs

- [A wrapper hides the agent, e.g. `kv --ai -- claude …`] → the hook passes
  `--session` explicitly; derivation also strips known wrappers via the owner
  name.
- [Two conversations in one terminal (agent inside agent)] → `choice()` already
  picks the outermost; the field follows it. Inner ones stay invisible by design.
- [Session id shown to any client of the core] → an id is not a secret; the
  command and token stay private. The privacy test is extended to assert the new
  field holds only `agent` and `id`.
- [Old cores] → ignore `session=`; Chats then falls back to "no session".

## Migration Plan

1. Land and release the core change (fork). 2. Land the app change (event
handling, hooks, docs); users run `herdr-app integration install claude|codex`
(status shows outdated). 3. Refresh the dotfiles hook copy. Rollback: hooks without
`--session` keep working; derivation still fills the field.
