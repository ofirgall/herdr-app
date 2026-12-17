# Design

## Context

The motivation is in proposal.md. This is the current state the design builds on.

- **herdr-core resume** (`crates/herdr-core/src/resume.rs`, `resume/protocol.rs`, `resume/launch.rs`, `kept.rs`):
  - Every kept terminal gets a random `OSC7577_TOKEN` in its environment.
  - Core scans the terminal's output for `ESC ]7577;pid=…:time=…:argv=…[:cwd=…]:mac=<sha256(body ":" token)> ST`.
  - A report is accepted only if:
    - the MAC is valid;
    - its time is within ±60 s;
    - `pid` is alive, belongs to the same user, and descends from the terminal's first process.
  - Records are keyed by pid. A record is dropped 2 s after its owner exits while the terminal is still healthy.
  - On recovery, `recover_kept` takes the newest outermost record. `launch::prepare` writes a private launch file, and the holder spawns `resume-helper`, which runs argv in the folder.
  - Every lost terminal is respawned in one loop, all at the same moment.
- **Platform helpers already exist:**
  - `platform::resume_process(pid)` returns the pid, start time, parent and user. It uses `/proc` on Linux, `proc_pidinfo` on macOS, and NtQuery on Windows.
  - `macos_bundle.rs` already calls `proc_pidpath`.
- **herdr-tui** (`../herdr/src/integration/`) already solves, with tests, the format-preserving edit of the agent settings files (`claude_settings.rs`, `config_edit.rs`) and the Codex `hooks.json` + `config.toml` handling (`targets.rs`). Its agent → resume-argv table is in `src/agent_resume.rs`.
- **herdr-app's CLI** is a hand-written match in `src/main.rs`: `do`/`status`/… go to `control::client`, and anything else is an error. `defaults/AGENTS.md` and `src/SKILL.md` are the agent-facing manuals.
- The user already has a personal Claude `SessionStart` hook, `~/.claude/hooks/herdr-transcript.sh`, that labels terminals. It must keep working beside ours.

## Goals / Non-Goals

**Goals:**
- One reporting tool (`hc resume`) that any hook, script or program can call, on Unix and Windows.
- Agent knowledge (which flag resumes which agent) lives in herdr-app's hook scripts. Core stays agent-agnostic.
- Wrappers and spacing apply to every resume, not only to agents.

**Non-Goals:**
- Agents beyond Claude and Codex. The design makes adding one a new hook asset plus a table row.
- Changing the OSC 7577 wire format or the record rules (owner, ancestry, grace).
- Resuming over SSH machines beyond what core already does per machine. Hooks report to the core that owns their terminal.
- Restoring screen content. `restore_screen` already exists.
- Auto-installing integrations on app start.

## Decisions

### 1. The report is a core subcommand, not a script

`hc resume report|clear` lives in herdr-core, in a new `resume/report.rs` that reuses `protocol.rs`'s `mac()` and encoding. This keeps the signing in the same module that verifies it.

- *Alternative:* shell code that pipes through `base64` and `shasum` in every hook. That needs PowerShell twins, the tool flags differ between platforms, and it duplicates the MAC rules. Rejected.
- *Alternative:* a socket API method (`terminal.set_resume`). That would bypass the protocol's provenance checks (ancestry is proven by the bytes arriving on that terminal's PTY) and would need a new trust model. Rejected.

### 2. Write to the controlling terminal, else the owner's

Unix opens `/dev/tty`; Windows opens `CONOUT$`. The whole frame goes out in one `write`, so it cannot interleave with the agent's own output. Hook stdout is a pipe the agent reads, so it cannot be used.

Claude Code runs hooks without a controlling terminal: this was found in the end-to-end test, where `/dev/tty` failed for every hook. So when the caller has none, `hc` writes to the owner's terminal instead:
- macOS: `proc_pidinfo` gives the owner's `e_tdev`, and `devname` turns it into `/dev/ttysNNN`.
- Linux: the first `/dev/pts/*` link among the owner's fds 0–2.

This keeps the trust model. The bytes still have to arrive on that terminal's PTY, and core still checks the MAC and that the owner descends from the terminal's first process. Opening another user's tty fails on permissions. If neither has a terminal, the command is a silent no-op.

### 2b. Token from the owner when the hook has none

Codex runs hooks with a cleaned environment, so `OSC7577_TOKEN` is missing there (found end to end). `hc` then reads the owner's environment: `/proc/<pid>/environ` on Linux, `sysctl KERN_PROCARGS2` on macOS (which hides it for Apple's own binaries; agents are not). Windows doesn't read it, so the `.ps1` hooks keep their own token check.

This weakens nothing. The token stops text that is merely printed in a pane from forging a report. Any process of the same user could read a pane's environment anyway. The Unix hooks therefore no longer check for the token themselves.

### 2c. Hooks carry the agent's config folder

A resume runs with the core's environment, not the pane's. A Claude session id is only valid in its `CLAUDE_CONFIG_DIR` (Codex: `CODEX_HOME`). Without it the end-to-end test got "No conversation found". The hooks therefore report `env VAR=/abs claude --resume <id>` when the variable is an absolute path. `ResumeWrap::apply` skips a leading `env` and its `VAR=value` words when choosing the `resume_executable` key, so wrappers still apply to the program.

### 3. `--owner NAME` walks ancestors by executable basename

From the caller, `hc` walks `resume_process(pid).parent` up to 64 levels until the executable's basename (`.exe` stripped) equals one of the `--owner` names. `--owner` may be repeated. The executable name comes from:
- Linux: `/proc/<pid>/exe`, falling back to `comm`;
- macOS: `proc_pidpath`;
- Windows: `QueryFullProcessImageNameW`.

This is a new small `platform::process_exe_name(pid)`.

The Claude hook passes `--owner claude --owner node`. A native install is named `claude`; an npm install runs under `node`, and the nearest `node` above the hook is Claude.

- *Alternative:* the hook's `$PPID`. Whether a shell sits in between depends on how the agent spawns hooks, and a wrong pid fails silently (the record drops 2 s after that pid exits). Rejected.
- *Alternative:* add the owner rule to core's acceptance check. Not needed: core already checks ancestry, and `hc` only chooses which pid to name.

### 4. Wrappers apply at launch time, in core

`config.toml` gets `resume_prefix: Vec<String>` and `resume_executable: BTreeMap<String, Vec<String>>`. `launch::prepare` reads them through `recover_kept`, which already loads the config, and rewrites `record.argv` before writing the launch file. The record itself stays as reported, so changing the config takes effect on the next recovery. The key is argv[0]'s basename (stripped of `.exe` / `.cmd`).

- *Alternative:* the hook bakes `cswap run --` into argv. That covers only hook-reported agents, not pi's native reports, and puts machine-specific config in an app asset. Rejected.
- *Alternative:* settings in herdr-app's `settings.json`. Core does the launching and the app is not running at recovery. Rejected.

### 5. Spacing holds the spawns that resume

`recover_kept` splits its ids into resuming (a launch file was prepared) and plain. Plain ones spawn at once, as today. Resuming ones each get `t.resume_at_ms = start + i × spacing` and are left pending; a timer task calls `recover_kept` again when the next one is due. The existing stop, restart and shutdown checks then cover the delayed ones without new code. A delayed terminal keeps its `resume` record until it actually spawns, so a shutdown during spacing does not lose it. `resume_spacing` is a float in seconds, default 0.1, parsed by the existing `seconds()` deserializer.

- *Alternative:* sleep inside the loop. It holds the state lock and blocks stop handling. Rejected.
- Default 0.1 s matches herdr-tui's `startup_per_agent_delay_ms = 100`.

### 6. App integration is a port of herdr-tui's installer

- A new `src/integration/` module in herdr-app with `install` / `uninstall` / `status` for `claude` and `codex`.
- `claude_settings.rs` and `config_edit.rs` are copied from herdr-tui (the CST-preserving JSON/TOML edits). Their tests come along.
- Hook assets (`herdr-resume.sh` + `.ps1`) are embedded with `include_str!` and are short. Each one:
  1. exits silently unless `OSC7577_TOKEN` is set;
  2. reads `session_id` and `cwd` with `jq` or `python3 -I`;
  3. runs `hc resume report --owner … --cwd "$cwd" -- <agent resume argv>`.
- The Herdr entry is recognized by the script path, so reinstall replaces it in place and other hooks keep their order.
- The routing in `main.rs` gains `Some("integration")`, before the window code.
- `hc` lookup in the hook follows `herdr-transcript.sh`: `command -v hc`, then `~/.local/bin/hc`, then `$HC_BIN`.
- *Alternative:* a mod. Mods cannot write files outside the app home or run at agent start. Rejected.

### 7. Resume argv per agent

- `claude --resume <session_id>` and `codex resume <session_id>`, matching herdr-tui's table.
- `SessionStart` fires for `startup`, `resume`, `clear` and `compact`, so each new session id replaces the record. Records are keyed by the owner pid, and the newest report wins.
- No `SessionEnd` clear is needed: when the agent exits, its pid goes away and core drops the record after the 2 s grace.

## Risks / Trade-offs

- **[A hook has no controlling terminal]** → Seen with Claude Code; handled by writing to the owner's terminal (decision 2). Verified end to end with Claude on macOS; Codex not yet run.
- **[The resumed agent gets the core's environment, not the pane's]** After a real core start, a resume runs with the core's login environment. Variables the user's shell or launcher set per terminal (e.g. `CLAUDE_CONFIG_DIR` from `cswap`) are missing, so the agent may not find its session ("No conversation found"). → Put the launcher in `resume_executable` (e.g. `claude = ["cswap", "run", "--"]`, or `["env", "CLAUDE_CONFIG_DIR=…", "claude"]`); the end-to-end test confirmed the env form.
- **[`--owner node` picks the wrong process]** when Claude runs inside another node process that is itself in the terminal. → Native `claude` is matched first since names are tried per level, and the nearest match wins. Accept the edge case.
- **[An agent resumes into a session that no longer exists]** (deleted or expired). → The agent prints its own error and the user is in a shell-less agent prompt. Same as herdr-tui; no mitigation in this change.
- **[Spacing delays the last of many agents]** (20 agents × 0.1 s = 2 s). → Configurable; 0 disables it.
- **[Upstream divergence]** Both forks drift from `herdrdev`. → All changes are additive modules and keys; keep them in separate commits so they can be offered upstream to Can.
- **[Hook script changes across app updates]** → `status` reports `outdated`; the guide tells agents to rerun `install`.

## Migration Plan

1. Ship the core fork first (`hc resume`, the keys, spacing). An app without it still works; its hooks find `hc resume` missing and exit silently.
2. Ship the app fork with `integration`, then run `herdr-app integration install claude` (and `codex`) once.
3. Optional: set `resume_executable.claude = ["cswap", "run", "--"]` in `~/.config/herdr-core/config.toml`.
4. Rollback: `herdr-app integration uninstall claude`. Records made by older builds are plain OSC 7577 records that upstream core understands.

## Open Questions

- Settled: `--owner codex` alone is enough. The Homebrew binary and the npm package's vendored binary are both named `codex`.
- **Codex's shared daemon.** By default (`daemon_auto_start`), Codex runs hooks in a shared `codex app-server` daemon, not under the pane's process. The hook then finds the daemon as owner (no terminal) and reports nothing. Resume works with `codex --disable daemon_auto_start`, where hooks run under the pane's Codex. This is documented. Whether `integration install codex` should set `[features] daemon_auto_start = false` is the user's call.
