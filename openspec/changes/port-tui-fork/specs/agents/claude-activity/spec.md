## Purpose

Claude Code subagents and background shells are tracked from the session transcript and shown under their agent in the tree sidebar (fork commits #58, #59, #60, #61, #62, #63, #65, #66).

## ADDED Requirements

### Requirement: Transcript path is published as a label
A Claude Code `SessionStart` hook SHALL run `hc label "$HC_TERMINAL_ID" claude.transcript=<transcript_path>` when `HC_TERMINAL_ID` is set, and SHALL do nothing outside a herdr terminal. A resumed or cleared session SHALL overwrite the label.

#### Scenario: Claude starts in a herdr terminal
- **WHEN** Claude Code starts with `HC_TERMINAL_ID` set
- **THEN** the terminal record has label `claude.transcript` with the transcript path

#### Scenario: Outside herdr
- **WHEN** `HC_TERMINAL_ID` is unset
- **THEN** the hook exits 0 without running `hc`

### Requirement: Subagents discovered from session records
The mod SHALL read the subagent records next to the labeled transcript and list subagents of the current session run with type, description, start time and running or done state. Terminals without the label SHALL show no subagents.

#### Scenario: Subagent spawned
- **WHEN** the Claude session spawns a subagent
- **THEN** a running subagent row appears under that agent without user interaction

### Requirement: Discovery is change-driven and bounded
Discovery SHALL use `watchFolder` on the session directory when available, read only appended bytes of the transcript, and SHALL NOT re-read whole files on every render.

#### Scenario: Directory created later
- **WHEN** the subagents directory appears after session start
- **THEN** new subagents are still discovered

### Requirement: Done subagents linger
Finished subagents SHALL stay visible for a linger period, then move to history. History SHALL be shown when the per-agent list mode is switched to history; the mode SHALL not persist.

#### Scenario: Linger
- **WHEN** a subagent finishes
- **THEN** it shows as done and disappears from the current list after the linger period

### Requirement: Subagents need a live parent
Subagents SHALL be hidden when the parent terminal exits or its transcript label changes, and stale unfinished records from a resumed session SHALL show as interrupted in history only.

#### Scenario: Parent exits
- **WHEN** the Claude terminal exits with running subagents
- **THEN** its subagent rows disappear

### Requirement: Subagents form a tree
Subagents spawned by another subagent SHALL nest under it; unattributable ones SHALL nest under the agent.

#### Scenario: Nested subagent
- **WHEN** a subagent spawns another subagent
- **THEN** the second row is indented under the first

### Requirement: Subagents never change agent status
Subagent state SHALL NOT change the parent agent's status, which comes only from OSC 7501.

#### Scenario: Background subagent while idle
- **WHEN** the agent is idle with a running subagent
- **THEN** the agent row still shows idle

### Requirement: Background shells
Background shells started by the session SHALL be tracked from the transcript and shown beside subagent rows with a `$` prefix, in the `shell` and `shell_focused` colors, and removed when they end or the parent exits.

#### Scenario: Background shell running
- **WHEN** Claude starts `npm run dev` in the background
- **THEN** a `$ npm run dev` row shows under the agent

### Requirement: Subagent rows
Subagent rows SHALL show type, description truncated to width, state and timing (elapsed while running, duration when done), be expanded by default, toggle with a mod command, fold long lists behind a "+N more" row, and focus the parent pane on click.

#### Scenario: Fold long list
- **WHEN** an agent has more subagents than the fold limit
- **THEN** the rest are folded into one `+N more` row that expands on click

### Requirement: Unreadable records degrade safely
Malformed or partially written records SHALL be skipped and retried on the next change without errors shown in the sidebar.

#### Scenario: Record mid-write
- **WHEN** a record is read while being written
- **THEN** it is skipped and picked up on the next change
