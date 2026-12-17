# Tasks

Core work happens in `../herdr-core` (fork) on a branch; app work in this repo on a
branch. Test against an isolated core (`HC_SESSION=herdr-dev`) and a scratch
`HERDR_APP_HOME`. Never stop, signal or restart the real core or app.

## 1. herdr-core: session in the report

- [x] 1.1 Add `Session { agent, id }` and parse/format `agent:id` (non-empty parts, no `:` in agent); verify with unit tests for valid, empty and colon-less values
- [x] 1.2 Add `--session` to `hc resume report` (`cli/resume.rs`), rejecting a malformed value with a non-zero exit that names `<agent>:<id>`; verify with a CLI test and `hc resume report --help`
- [x] 1.3 Add the optional `session=` key to the frame (`resume/report.rs`) and to `protocol::parse`; verify that a framed report round-trips, that a frame without it still parses, and that a tampered `session=` fails the MAC
- [x] 1.4 Add `derive(argv, owner_name)` for `claude … --resume <id>`, `codex resume <id>`, `pi --session <id>`, skipping `env` assignments/options and `cswap run <acct> --`; verify with a table test covering every spec scenario including `nvim notes.md` → none
- [x] 1.5 Store `session` on `Record` (explicit, else derived); verify that explicit beats derived in a unit test

## 2. herdr-core: public field and events

- [x] 2.1 Add `Terminal.session` (saved, public); recompute from `choice()` after `apply`, `check_exit` and clear, emitting a `session` event on change; verify with `tests/resume.rs` cases for report, newer report (/clear), `hc resume clear` and owner exit
- [x] 2.2 Keep `session` across kept-terminal recovery and clear it when recovery falls back to a shell; verify with a recovery test asserting `hc get` shows the old session right after restart
- [x] 2.3 Extend `terminal_projection_never_serializes_resume_data` to assert the public record has `session` with only `agent` and `id`, and no argv/cwd/token; verify the test passes
- [x] 2.4 Mirror the field and apply `session` events in `remote.rs`; verify with a `tests/remote.rs` case where a remote terminal's session reaches a client of the local core
- [x] 2.5 Document `--session`, derivation and the `session` field in `src/SKILL.md` and regenerate `docs/commands.md`; verify the docs check in `cargo test` passes and the full core suite passes on macOS
- [x] 2.6 Owner lookup (`--owner NAME`) also matches a process's argv[0] basename (and the name it was launched by), not only its executable file name, so an agent installed as a versioned symlink (`~/.local/bin/claude` → `versions/2.1.352`) is found on macOS and Linux; verify with a test that runs a fixture through a symlink with a different target name and finds it by the link name

## 3. herdr-app: clients and integrations

- [x] 3.1 Apply `"session"` in `src/hc.rs` `apply`; verify with a unit test that a `session` event updates the record mods get from `terminals()`
- [x] 3.2 Apply `session` in `mobile-web/app/src/core/events.ts` and add `session?: { agent: string; id: string }` to the terminal record type; verify with an events test and `npm run typecheck` in `mobile-web/app`
- [x] 3.3 Pass `--session claude:$session` / `codex:$session` in `src/integration/assets/{claude,codex}/herdr-resume.{sh,ps1}`; verify the integration tests and that `herdr-app integration status` reports an older installed hook as outdated
- [x] 3.4 Document the field in `docs/labels.md` (terminal record) and `defaults/AGENTS.md`, and `--session` in `src/SKILL.md`; verify `cargo test` (the AGENTS.md checks) passes
- [x] 3.5 End to end on a dev core: install the Claude integration into a scratch home, start Claude in a kept terminal, run `/clear`; verify `hc get` shows the session, that it changes after `/clear`, and that the app's dev window and the phone sandbox show the same value

## Workflow follow-up

- Release the core fork, then reinstall the Claude integration so `~/dotfiles/packages/herdr/herdr-app/hooks/herdr-resume.sh` gets the new hook (`herdr-app integration install claude`).
- `chats-view` depends on this change.
