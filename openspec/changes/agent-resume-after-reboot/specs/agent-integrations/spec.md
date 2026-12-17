# Spec Delta

## Purpose

Lets a user connect a coding agent (Claude Code, Codex) to Herdr with one
command, so each agent pane registers its conversation and comes back into it
after a reboot, logout or core crash.

## ADDED Requirements

### Requirement: Install an agent integration
`herdr-app integration install <agent>` SHALL, for `claude` and `codex`, write Herdr's hook script into the agent's config folder and register it for the agent's `SessionStart` event. It prints the files it changed. Nothing is installed without this command.

#### Scenario: Install Claude
- **WHEN** the user runs `herdr-app integration install claude` and `~/.claude` exists
- **THEN** `~/.claude/hooks/herdr-resume.sh` exists and is executable
- **AND** `~/.claude/settings.json` has a `SessionStart` command hook running it
- **AND** the command prints both paths

#### Scenario: Install Codex
- **WHEN** the user runs `herdr-app integration install codex` and `~/.codex` exists
- **THEN** the hook script is in `~/.codex`, registered for `SessionStart` in `~/.codex/hooks.json`, with hooks enabled in `~/.codex/config.toml`

#### Scenario: Agent not installed
- **WHEN** the agent's config folder does not exist
- **THEN** the command exits non-zero with "<agent> config directory not found" and changes nothing

#### Scenario: Unknown agent
- **WHEN** the user runs `herdr-app integration install foo`
- **THEN** the command exits non-zero and lists the supported agents

### Requirement: Preserve the user's agent settings
Install and uninstall SHALL change only Herdr's own hook entries. Other hooks, keys, comments and formatting in the agent's settings files stay as they were. Running install twice SHALL leave one Herdr entry.

#### Scenario: Existing hooks kept
- **WHEN** `~/.claude/settings.json` already has other `SessionStart` hooks (such as `herdr-transcript.sh`)
- **THEN** after install they are still there, unchanged and in order, and Herdr's entry is added after them

#### Scenario: Reinstall
- **WHEN** install runs twice
- **THEN** the settings file has exactly one Herdr hook entry and the script is the current version

#### Scenario: Unreadable settings
- **WHEN** the settings file is not valid JSON (or TOML for Codex config)
- **THEN** the command exits non-zero, names the file, and changes nothing

### Requirement: Uninstall an agent integration
`herdr-app integration uninstall <agent>` SHALL remove Herdr's hook entry and script and leave everything else in the settings file as it was. If the integration is not installed, it exits 0 and says so.

#### Scenario: Uninstall Claude
- **WHEN** the Claude integration is installed and the user runs `herdr-app integration uninstall claude`
- **THEN** `herdr-resume.sh` is gone, its `SessionStart` entry is removed, and other hooks remain

### Requirement: Show integration status
`herdr-app integration status` SHALL list each supported agent with one of: `installed`, `outdated` (hook script differs from this version's), `not installed`, or `agent missing`. `--json` prints the same as JSON.

#### Scenario: Outdated hook after an update
- **WHEN** the installed script differs from the script built into the running app
- **THEN** status shows `outdated` for that agent, and `install` updates it

### Requirement: Hooks register the agent's conversation
On `SessionStart`, the installed hook SHALL report the agent's resume command for the current session (`claude --resume <session_id>`, `codex resume <session_id>`) for the agent's own process, with the session's folder, through `hc resume report`. It reports again whenever the session changes (`/clear`, resume, compact).

#### Scenario: Claude resumes after reboot
- **WHEN** Claude with session `abc` runs in a Herdr pane with the integration installed, and the machine reboots
- **THEN** after Herdr starts, that pane runs `claude --resume abc` in its folder

#### Scenario: New session in the same pane
- **WHEN** the user runs `/clear` in Claude (new session `def`) and the terminal is then lost
- **THEN** recovery resumes `def`, not `abc`

#### Scenario: Agent's config folder is kept
- **WHEN** Claude runs with `CLAUDE_CONFIG_DIR=/x` (or Codex with `CODEX_HOME=/y`), an absolute path
- **THEN** the reported resume command is `env CLAUDE_CONFIG_DIR=/x claude --resume <id>` (`env CODEX_HOME=/y codex resume <id>`), so the resumed agent finds its session although it starts with the core's environment

#### Scenario: Codex with its shared daemon
- **WHEN** Codex runs hooks from its shared app-server daemon (the default, `daemon_auto_start`)
- **THEN** the hook cannot tell which pane it came from, reports nothing, and the pane comes back as a shell; run Codex as `codex --disable daemon_auto_start` for resume

#### Scenario: Agent quit normally
- **WHEN** the user quits Claude and the pane returns to its shell, then the machine reboots
- **THEN** the pane comes back as a shell, not resuming Claude

### Requirement: Hooks never break the agent
The hook SHALL exit 0 with no output on stdout or stderr in every case: outside Herdr, without `hc` on PATH, with malformed hook input, or when the report fails. Whether it is inside Herdr is left to `hc`, since an agent may hide `OSC7577_TOKEN` from its hooks.

#### Scenario: Agent started outside Herdr
- **WHEN** Claude runs in another terminal emulator with the integration installed
- **THEN** the hook exits 0 silently and Claude starts normally

#### Scenario: hc missing
- **WHEN** no `hc` is found on PATH or in the known install locations
- **THEN** the hook exits 0 silently

### Requirement: Agent guide documents resume
`defaults/AGENTS.md` and `src/SKILL.md` SHALL describe how a lost terminal comes back (resume command when one was reported, otherwise a shell), the `integration` command, and the core keys `resume_prefix`, `resume_executable` and `resume_spacing`.

#### Scenario: Guide matches behavior
- **WHEN** an agent reads `~/.config/herdr-app/AGENTS.md`
- **THEN** it learns that panes running pi, or agents with an installed integration, resume their conversation after loss, and that other programs come back as a shell
- **AND** `cargo test` passes its check that every command is named
