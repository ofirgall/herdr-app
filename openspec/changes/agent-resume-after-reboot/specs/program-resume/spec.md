# Spec Delta

## Purpose

Lets a program running in a kept herdr-core terminal register how to resume
itself, so that after a reboot, logout or core crash the terminal comes back
running that program instead of a bare shell.

## ADDED Requirements

### Requirement: Report a resume command from the terminal
`hc resume report -- ARGV...` SHALL send a signed OSC 7577 report naming ARGV as the resume command of the reporting process. It writes the report to the calling terminal, never to stdout, and exits 0 once it is written. ARGV follows the existing protocol rules: a plain command name or absolute path first, at most 64 words.

#### Scenario: Hook reports and the terminal resumes
- **WHEN** a process in a kept terminal runs `hc resume report --pid $AGENT_PID -- agent --resume 42` while the agent is running
- **AND** the terminal is then lost (core crash or host reboot)
- **THEN** core recovers the terminal by running `agent --resume 42` in the reported or last folder

#### Scenario: Stdout is captured
- **WHEN** the caller's stdout is a pipe (for example, a hook whose output the agent reads)
- **THEN** nothing is written to stdout and the report still reaches core

#### Scenario: Invalid resume command
- **WHEN** ARGV is empty, starts with `-`, has more than 64 words, or starts with a relative path
- **THEN** the command exits non-zero with a message and sends nothing

### Requirement: Report reaches the owner's terminal
When the caller has no controlling terminal, the report SHALL be written to the owner process's terminal instead, so hooks that agents run detached (Claude Code does) still reach core.

#### Scenario: Hook runs without a terminal
- **WHEN** Claude runs its `SessionStart` hook detached from the terminal, and the hook runs `hc resume report --owner claude -- claude --resume 42`
- **THEN** the report is written to Claude's terminal and core records it

### Requirement: Token from the owner's environment
When `OSC7577_TOKEN` is not in the caller's environment, `hc resume report` and `hc resume clear` SHALL use the owner process's `OSC7577_TOKEN` where the platform allows reading it (Linux, and macOS for programs that are not Apple's own), so hooks run with a cleaned environment still report.

#### Scenario: Codex hook without the token
- **WHEN** Codex runs its `SessionStart` hook with an environment that lacks `OSC7577_TOKEN`, and the hook runs `hc resume report --owner codex -- codex resume 42`
- **THEN** hc signs the report with the token from the Codex process's environment and core records it

### Requirement: Report outside a kept terminal is a no-op
`hc resume report` and `hc resume clear` SHALL exit 0 without writing anything when `OSC7577_TOKEN` is in neither the caller's nor the owner's environment (or the owner is not found and the caller has no token), or when neither has a terminal, so hooks are safe outside Herdr.

#### Scenario: Agent started in another terminal emulator
- **WHEN** a hook runs `hc resume report -- claude --resume 42` with no `OSC7577_TOKEN` in its environment
- **THEN** it exits 0, prints nothing, and writes nothing to the terminal

### Requirement: Choose the reporting process
The report SHALL name the process given by `--pid P`. With `--owner NAME`, it SHALL name the nearest ancestor of the caller whose executable name is NAME. Without either, it SHALL name the caller's parent. If the named process is not running, it SHALL exit non-zero and send nothing.

#### Scenario: Hook reports for the agent that ran it
- **WHEN** Claude runs a hook through a shell, and the hook runs `hc resume report --owner claude -- claude --resume 42`
- **THEN** the report names the Claude process, not the hook or its shell
- **AND** the record survives the hook exiting

#### Scenario: Owner not found
- **WHEN** `--owner codex` is given and no ancestor is named `codex`
- **THEN** the command exits non-zero with "no ancestor named codex" and sends nothing

### Requirement: Report a resume folder
`--cwd DIR` SHALL add DIR as the folder the resume command runs in. DIR MUST be absolute. Without it, core uses the reporting process's folder, as it does today.

#### Scenario: Agent moved into a worktree
- **WHEN** a hook reports with `--cwd /repo/.worktrees/x`
- **THEN** recovery runs the resume command in `/repo/.worktrees/x`

### Requirement: Clear a resume command
`hc resume clear` SHALL send a signed clear report for the chosen process (same `--owner`/`--pid` rules), so the terminal comes back as a shell after loss.

#### Scenario: Agent ends its session
- **WHEN** a hook runs `hc resume clear --owner claude` and the terminal is then lost
- **THEN** core recovers it as a shell

### Requirement: Wrap resume commands
Core SHALL run a resume command as `resume_prefix` + (`resume_executable[argv[0]]` in place of argv[0], or argv[0]) + the remaining words. This applies to every OSC 7577 report, including programs that report natively. Missing keys mean no wrapping.

#### Scenario: Agent run through an account switcher
- **WHEN** `config.toml` has `resume_executable = { claude = ["cswap", "run", "--"] }` and a terminal reported `claude --resume 42`
- **THEN** recovery runs `cswap run -- --resume 42`

#### Scenario: Global prefix
- **WHEN** `resume_prefix = ["kv", "--ai", "--"]` is set and a terminal reported `pi --session /s`
- **THEN** recovery runs `kv --ai -- pi --session /s`

#### Scenario: Report that sets environment variables
- **WHEN** a terminal reported `env CLAUDE_CONFIG_DIR=/c claude --resume 42` and `resume_executable.claude = ["cswap", "run", "--"]`
- **THEN** recovery runs `env CLAUDE_CONFIG_DIR=/c cswap run -- --resume 42`

#### Scenario: Invalid wrapper config
- **WHEN** a `resume_executable` entry is empty or its first word is not a plain command name or absolute path
- **THEN** core logs the error once and resumes that program unwrapped

### Requirement: Space out simultaneous resumes
When core recovers several kept terminals that have resume commands at once, it SHALL start their resume commands `resume_spacing` seconds apart (default 0.1; 0 starts them together). Terminals recovered as plain shells SHALL NOT wait.

#### Scenario: Reboot with five agents
- **WHEN** core starts after a reboot with five kept terminals, each with a resume record, and `resume_spacing = 2`
- **THEN** the resume commands start about 0, 2, 4, 6 and 8 seconds after recovery begins

#### Scenario: Shell terminals are not delayed
- **WHEN** recovery includes kept terminals without resume records
- **THEN** they get their shells at once, regardless of `resume_spacing`

#### Scenario: Stopping during spacing
- **WHEN** the core is stopping or the host is shutting down before a delayed resume starts
- **THEN** that resume does not start, and the terminal keeps its record for the next recovery
