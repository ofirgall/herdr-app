# Tasks

Core work happens in `../herdr-core` (fork) on a branch. App work happens in this repo
on a branch. Test against an isolated core (`HC_SESSION=herdr-dev`) and a scratch
`HERDR_APP_HOME`. Never stop, signal or restart the real core or app.

## 1. herdr-core: `hc resume report|clear`

- [x] 1.1 Add `platform::process_exe_name(pid)` (Linux `/proc/<pid>/exe` → `comm`, macOS `proc_pidpath`, Windows `QueryFullProcessImageNameW`, basename without `.exe`); verify with a unit test that names the test binary's own pid on each OS
- [x] 1.2 Add `resume/report.rs`: build the body (`pid`, `time`, base64 `argv`, optional `cwd`, or `clear=1`), sign it with `protocol::mac`, and frame it; verify with a test that `protocol::authenticate` accepts the output and rejects it under another token
- [x] 1.3 Add owner resolution: `--pid`, repeated `--owner NAME` (nearest ancestor, ≤ 64 levels), default parent; non-zero exit with "no ancestor named NAME"; verify with a test that spawns `sh -c` → child and finds the `sh` ancestor
- [x] 1.4 Add the `Resume { Report | Clear }` subcommand in `cli.rs`: argv validation per spec, a silent exit 0 without `OSC7577_TOKEN` or a controlling terminal, one write to `/dev/tty` / `CONOUT$`, and `--verbose` to explain no-ops; verify with `hc resume report -- x </dev/null` exiting 0 outside a terminal
- [x] 1.5 Add an integration test in `tests/resume.rs`: a kept terminal runs a fixture that calls `hc resume report --owner fixture-resume -- fixture-resume resumed` from a child shell with stdout piped, then simulates loss; verify the existing `verify_resume` proof passes
- [x] 1.6 Document `hc resume` in `src/SKILL.md` (near the `hc keep` paragraph) and regenerate `docs/commands.md`; verify the docs check in `cargo test` passes

## 2. herdr-core: resume wrappers

- [x] 2.1 Add `resume_prefix` and `resume_executable` to `config.rs`, with validation (non-empty; first word a plain command name or absolute path) that logs once and ignores bad entries; verify with config parse tests for valid, empty and invalid entries
- [x] 2.2 Apply the wrappers in `launch::prepare` (key = argv[0] basename without `.exe`/`.cmd`), leaving the stored record unchanged; verify with a unit test that `claude --resume 42` + `claude = ["cswap","run","--"]` launches `cswap run -- --resume 42`, and that the prefix is prepended after substitution
- [x] 2.3 Extend `tests/resume.rs` with a wrapped recovery (a wrapper fixture records its argv); verify that the wrapped command ran in the reported folder
- [x] 2.4 Document both keys in `config.rs` doc comments, `src/SKILL.md` and the config template; verify `hc` prints the documented keys in its config help, if it lists them

## 3. herdr-core: spaced resumes

- [x] 3.1 Add `resume_spacing` (seconds, default 0.1, via `seconds()`) to `config.rs`; verify with a parse test
- [x] 3.2 In `kept.rs::recover_kept`, spawn plain-shell recoveries at once and give each resuming terminal a `resume_at_ms` slot; keep its `resume` record until it spawns; schedule a re-run for the next due slot; verify with a unit test that five resuming terminals get slots 0, s, 2s, 3s, 4s and plain ones none
- [x] 3.3 Confirm the stop/restart/host-shutdown checks skip pending slots and keep their records; verify with a test that stops the core between slots and finds the remaining records intact on the next start
- [x] 3.4 Document `resume_spacing` in `src/SKILL.md`; verify the docs check passes
- [ ] 3.5 (Linux part skipped by decision, 2026-12-17: macOS suite passes) Run the full core suite (`cargo test` in `../herdr-core`) on macOS and Linux; verify that it passes

## 4. herdr-app: integration installer

- [x] 4.1 Port `claude_settings.rs` and `config_edit.rs` from `../herdr/src/integration/` into `src/integration/`, with their tests, and identify Herdr's entry by the hook script path; verify the ported tests pass with `just check`
- [x] 4.2 Write the hook assets `herdr-resume.sh` / `.ps1` for Claude (`--owner claude --owner node`, `claude --resume <id>`) and Codex (`--owner codex`, `codex resume <id>`): silent outside Herdr or without `hc`, `jq` → `python3 -I` fallback, `--cwd` from the hook input; verify with a shell test that pipes sample hook JSON with and without `OSC7577_TOKEN` and checks the exit code is 0 and nothing is printed
- [x] 4.3 Implement `install` / `uninstall` / `status [--json]` for `claude` (`~/.claude/settings.json`, `~/.claude/hooks/`) and `codex` (`~/.codex/hooks.json`, `config.toml` hooks flag), with idempotent reinstall, existing hooks kept in order, and named-file errors on bad JSON/TOML; verify with temp-home tests for each spec scenario (fresh, reinstall, existing hooks, unreadable, uninstall, outdated, agent missing)
- [x] 4.4 Route `herdr-app integration …` in `src/main.rs` before the window code and add it to `HELP`; verify that `herdr-app integration status` runs without opening a window
- [x] 4.5 Document the command in `docs/commands.md`, `src/SKILL.md` and `defaults/AGENTS.md`; verify the `cargo test` check that `AGENTS.md` names every command passes

## 5. herdr-app: agent guide on lost terminals

- [x] 5.1 Rewrite the lost-terminal paragraph in `defaults/AGENTS.md` (around line 151): a reported resume command runs again (pi natively, Claude/Codex with the integration), otherwise a shell; mention `resume_prefix`, `resume_executable`, `resume_spacing` in `~/.config/herdr-core/config.toml`; verify by reading it against the program-resume spec and with `just check`
- [x] 5.2 Align the README lines 61–62 and the `src/SKILL.md` wording with the same rules; verify no remaining text says the command is "never run again"

## 6. End-to-end check

- [x] 6.1 On macOS with the dev core and a scratch app home: install the Claude integration into a temporary `CLAUDE_CONFIG_DIR`, start Claude in a kept pane (ask before running a real Claude session), simulate loss by stopping the dev core's holder, and verify the pane comes back running `claude --resume <same id>` in the same folder
- [x] 6.2 Repeat with `resume_executable.claude = ["cswap","run","--"]` and three agent panes; verify that cswap launches them about `resume_spacing` apart
- [ ] 6.3 (skipped by decision, 2026-12-17: Linux not tested in this change) Verify on the Linux sandbox (`scripts/sandbox up`) with the same flow, then `scripts/sandbox down`

## 7. Gaps found end to end

- [x] 7.1 Report to the owner's terminal when the hook has none (Claude runs hooks detached); verify with the detached `via-hc` core test and a live Claude pane
- [x] 7.2 Hooks carry `CLAUDE_CONFIG_DIR` / `CODEX_HOME` as `env VAR=… agent …`, and core wrappers skip leading `env` assignments; verify with `keeps_the_config_folder_the_session_lives_in`, the `env` cases in `resume_wrappers_replace_the_program_then_get_the_prefix`, and a live resume with no wrapper
- [x] 7.3 Read `OSC7577_TOKEN` from the owner when the hook's environment lacks it (Codex), and drop the hooks' own token check on Unix; verify with `a_process_environment_is_read_from_outside`, `leaves_the_herdr_check_to_hc`, and a live Codex resume
- [x] 7.4 Document Codex's `--disable daemon_auto_start` requirement and the config-folder behavior in `defaults/AGENTS.md`, `src/SKILL.md` and the core `SKILL.md`; verify with the docs and skill checks

## Workflow follow-up

- Open PRs on both forks (core first) with lowercase conventional single-line commits, one per group.
- Decide whether to offer `hc resume` and the config keys upstream to Can.
- Archive the change once both forks are merged.
