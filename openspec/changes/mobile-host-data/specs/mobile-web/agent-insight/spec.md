# Spec Delta

## Purpose

Gives the phone the agent facts that the desktop's tree-sidebar reads from files on the computer: what an agent last said and was asked, its model and context, its subagents and background shells, and the chats it was forked from or into.

## ADDED Requirements

### Requirement: Peek reads the agent's own transcript tail
`GET /api/agents/:machine/:address/peek` SHALL apply the shared model's peek parse to the tail (512 KiB) of the transcript named by the terminal's `claude.transcript` label. When that file has moved to a sibling project folder, it SHALL read the newest file with the same name. A terminal with no such label SHALL answer `{available: false, reason: "no-transcript"}`.

#### Scenario: Claude agent
- **WHEN** the phone asks for the peek of local `t4`, a Claude terminal with a transcript label
- **THEN** it gets the fields `title`, `prompt`, `reply`, `recap`, `model`, `modelName`, `context`, `contextText`, `cwd`, `branch`, `replyAt`, `recapAt` and `readAt`, each null when absent

#### Scenario: Relocated transcript
- **WHEN** the labeled transcript path no longer exists because Claude Code entered a worktree
- **THEN** the host reads the newest same-named transcript in a sibling project folder

#### Scenario: Codex agent
- **WHEN** the terminal has no `claude.transcript` label
- **THEN** the answer is 200 with `{available: false, reason: "no-transcript"}`

### Requirement: A stale recap is left out
The peek SHALL omit the recap when it is older than the last reply. Reply and recap text SHALL be reduced to plain text by the shared model.

#### Scenario: Recap before the last reply
- **WHEN** the newest away summary is older than the newest assistant reply
- **THEN** `recap` is null

### Requirement: Agent summaries are streamed for local Claude agents
For each live local agent with a transcript label, the host SHALL keep a summary current and stream it as an `agent` event. The summary SHALL hold:
- title, model and context;
- branch and folder;
- subagents: kind, description, state, started, ended;
- background shells: kind, description or command, state, started, ended;
- running counts, and parent and fork counts.

It SHALL be updated within 5 s of the terminal's turn or status changing.

#### Scenario: Subagent starts
- **WHEN** a Claude agent starts a subagent and its meta file appears
- **THEN** within 5 s the stream carries an `agent` event whose subagents list includes it as running

#### Scenario: Agent ends
- **WHEN** the terminal ends or loses its transcript label
- **THEN** the stream carries `agent-gone` for that address and the host stops reading its transcript

### Requirement: Transcripts are read incrementally
The host SHALL read each transcript from the byte offset it last reached. When a file shrinks, it SHALL read the file again from the top. It SHALL never hold more than one read chunk of a transcript in memory per agent.

#### Scenario: Large transcript
- **WHEN** a transcript of 40 MB is first tracked
- **THEN** the host reads it in chunks of at most 4 MiB and keeps only the parsed activity state

#### Scenario: Rewritten transcript
- **WHEN** the file is shorter than the saved offset
- **THEN** the host drops that agent's activity state and reads the file again from the start

### Requirement: Fork lineage comes from the forks record
The peek and summary SHALL include lineage from the computer's fork record (`claude-forks.tsv`, under the shared model's state folder). Lineage SHALL hold the parent and at most 8 forks, newest first, with a `more` count. Each link SHALL carry its session id, label, and running terminal address or null. The record SHALL be read again only when its modification time changes.

#### Scenario: Forked chat
- **WHEN** session B was forked from session A, and A runs in `t2`
- **THEN** B's peek has `forkedFrom: {id: A, label, terminal: "t2"}` and A's has B in `forks`

#### Scenario: Parent not running
- **WHEN** the parent chat runs in no terminal
- **THEN** the parent link has `terminal: null`, and its label is the parent's title, else the start of its last prompt, else a short id

### Requirement: Insight is local and read-only
Agent insight SHALL read files only on this computer, and SHALL only read them. It SHALL never write a transcript, a meta file or the forks record.

#### Scenario: Remote agent summary
- **WHEN** a remote agent's status changes
- **THEN** the host streams no `agent` summary for it
