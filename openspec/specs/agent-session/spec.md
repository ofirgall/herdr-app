# agent-session Specification

## Purpose

Tells every Herdr client which agent conversation (agent name and session id) a
terminal is running, so a live terminal and the same conversation in session
history can be recognised as one, on any machine.

## Requirements

### Requirement: Public session on the terminal record
A terminal record SHALL carry `session: { agent, id }` while herdr-core knows which conversation runs in it, and no `session` key otherwise. `hc ls`, `hc get`, snapshots and the created/restarted events SHALL include it. The resume command, cwd and token SHALL stay out of every public record.

#### Scenario: Reported session is public
- **WHEN** a Claude Code hook in terminal t5 runs `hc resume report --session claude:abc --owner claude -- claude --resume abc`
- **THEN** `hc get t5` shows `"session": {"agent": "claude", "id": "abc"}`
- **AND** no public output of the core contains the resume argv or the token

#### Scenario: Plain shell has no session
- **WHEN** a terminal never received a resume report
- **THEN** its record has no `session` key

### Requirement: Report a session explicitly
`hc resume report` SHALL accept `--session <agent>:<id>`, where agent and id are non-empty and contain no `:` in the agent part. It SHALL be carried in the signed report. A malformed value SHALL exit non-zero and send nothing.

#### Scenario: Malformed value
- **WHEN** the user runs `hc resume report --session claude -- claude --resume abc`
- **THEN** the command exits non-zero naming the expected `<agent>:<id>` form and the terminal's record is unchanged

#### Scenario: Older core
- **WHEN** a hook passes `--session` to a terminal whose core predates this change
- **THEN** that core accepts the report as a plain resume report and resume still works

### Requirement: Derive a session from a known resume command
When a report has no explicit session, herdr-core SHALL derive one from its argv for known resume forms and leave `session` absent otherwise. Known forms: `claude … --resume <id>`, `codex resume <id>`, `pi --session <id>`, also when wrapped by `env …` or `cswap run <account> --`.

#### Scenario: Wrapped Claude command
- **WHEN** a report's argv is `cswap run me@x.com -- --resume abc` with owner `claude`, or `env -u CLAUDE_CONFIG_DIR claude --resume abc`
- **THEN** the terminal's session is `{agent: "claude", id: "abc"}`

#### Scenario: pi native report
- **WHEN** pi reports itself over OSC 7577 with argv `pi --session s1`
- **THEN** the terminal's session is `{agent: "pi", id: "s1"}`

#### Scenario: Unknown program
- **WHEN** a report's argv is `nvim notes.md`
- **THEN** the terminal has no session

#### Scenario: Explicit beats derived
- **WHEN** a report carries `--session codex:x` and argv `codex resume y`
- **THEN** the session id is `x`

### Requirement: Session follows the current conversation
The session SHALL always describe the terminal's current resume record. A newer report SHALL replace it, `hc resume clear` SHALL remove it, and it SHALL be removed when the reporting program exits and its record is dropped. Every change SHALL be sent to clients as a `session` event.

#### Scenario: Claude /clear
- **WHEN** a terminal with session `claude:a` receives a new report for `claude:b`
- **THEN** its session becomes `claude:b` and subscribers receive one `session` event

#### Scenario: Agent quits
- **WHEN** the agent that reported the session exits and the shell remains
- **THEN** after the existing exit grace the session is removed and a `session` event with no session is sent

### Requirement: Session survives terminal recovery
When a lost terminal is recovered by resuming its conversation, the terminal SHALL keep its last session until the resumed program reports again.

#### Scenario: Reboot
- **WHEN** the core restarts and resumes kept terminal t5 that had session `claude:abc`
- **THEN** `hc get t5` shows session `claude:abc` immediately after recovery, before the agent's next report

### Requirement: Sessions reach remote clients
A machine's terminals mirrored through another core SHALL carry the same `session`, and `session` events SHALL be forwarded and applied by the mirror.

#### Scenario: Remote terminal
- **WHEN** a client connected to core A watches terminal t9 on machine B and t9 reports `codex:z`
- **THEN** the client sees t9's session `codex:z`

### Requirement: Herdr clients expose the session
The desktop app SHALL apply `session` events so mods see `session` on `terminals()` records, and the phone app SHALL apply them to its terminal records.

#### Scenario: Mod reads it
- **WHEN** a terminal's session changes while a mod renders
- **THEN** the mod's next `terminals()` call returns the new `session`

### Requirement: Shipped integrations report the session
The Claude and Codex hooks installed by `herdr-app integration install` SHALL pass `--session <agent>:<session id>`. `herdr-app integration status` SHALL report an installed hook without it as outdated.

#### Scenario: Agent installed as a versioned symlink
- **WHEN** Claude runs as `~/.local/bin/claude`, a symlink to `~/.local/share/claude/versions/2.1.352`, and its hook reports with `--owner claude`
- **THEN** the report is accepted and the terminal's session is set

#### Scenario: Status of an old hook
- **WHEN** the installed Claude hook predates this change
- **THEN** `herdr-app integration status` lists claude as outdated, and `integration install claude` replaces the hook
