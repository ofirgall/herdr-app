# Spec Delta

## Purpose

Gives the phone every piece of information the desktop's agent hover card shows (and what the row had to leave out), plus the agent's actions, in one long-press sheet shared by Inbox, Spaces, the Space screen, Search and the Terminal header.

## ADDED Requirements

### Requirement: The sheet opens from every agent surface
Long-pressing (or `⋯` on) an agent in Inbox, Spaces, the Space screen or Search results, and the Terminal screen's header `⋯`, SHALL open the same agent sheet. A plain shell SHALL get the same sheet without the transcript blocks.

#### Scenario: From the terminal
- **WHEN** the person taps `⋯` in the Terminal header of t7
- **THEN** the agent sheet for t7 opens

### Requirement: Transcript blocks show what the agent last did
For a Claude agent on a host-paired computer, the sheet SHALL show: the session's title (`/rename` title, else AI title, else row name, up to 3 lines); the last prompt in a bubble (4 lines, tap expands); the recap only when it is newer than the last reply; the last reply (8 lines and "Show more"; folded under "Last turn ›" when a recap shows); "Reading the transcript…" while loading with nothing cached.

#### Scenario: Recap newer than reply
- **WHEN** the transcript's recap is newer than its last reply
- **THEN** the recap shows open and the last reply is folded under "Last turn ›"

#### Scenario: Loading
- **WHEN** the sheet opens and no transcript data is cached
- **THEN** "Reading the transcript…" shows until it arrives

### Requirement: Lineage links show forks
The sheet SHALL show "⑂ Forked from" with one link to the parent chat and "⑂ N forks" with up to 8 links (newest first) then "+N more". Each link SHALL show a running dot and the chat's title, else the start of its last prompt, else a short id. Tapping a running chat SHALL open its terminal; tapping a stopped one SHALL ask to resume it in a new space in its folder.

#### Scenario: Stopped parent
- **WHEN** the person taps a Forked-from link whose chat is not running
- **THEN** a confirm sheet says it resumes in a new space in that chat's folder on that machine

### Requirement: Footer facts are always shown
For every agent the sheet SHALL show: a status pill with its age; model and context size when known; branch and folder (tap copies, folder copies the full path); where it is (machine · space · tab and the terminal id, tap copies); its own checkout's PR (tokens and title, tap opens the PR sheet); review progress as "N of T files left to review"; links; and "Watching a command" when its terminal is watched.

#### Scenario: Codex agent
- **WHEN** the person opens the sheet of a codex agent (no transcript)
- **THEN** the sheet shows the row name as title, then status, branch, folder, where, PR, review, links and watching, with a line saying agent text is only read for Claude chats

### Requirement: Activity lists subagents and shells
The sheet SHALL show running subagent and shell counts, a Current / History switch, the full subagent tree (up to 6 levels; kind, description, state, timing) and shells (`$`/`~`, description or command, state, timing), with "+N more" / "show fewer" at 10. Tapping a shell line SHALL show its full command.

#### Scenario: History
- **WHEN** the person switches Activity to History
- **THEN** finished subagents and shells are listed with "2m·5m ago" timing

### Requirement: Hide agent text blanks transcript text
When the device's "Hide agent text" setting is on, the sheet SHALL NOT show the transcript title, last prompt, recap, last reply or lineage titles; lineage links SHALL show short ids; Copy last reply SHALL be absent.

#### Scenario: Private phone
- **WHEN** Hide agent text is on and the person opens a Claude agent's sheet
- **THEN** no prompt, reply or recap text is shown and the title is the row's name

### Requirement: Agent actions
The sheet SHALL offer Open (primary), Fork chat (Claude chats with a transcript on a host-paired computer only), Pin/Unpin, and while needs-you the replies y / n / continue; under More: Mark seen / Mark unread, Show in Spaces (from Inbox and Search), Notify when its command finishes / Stop watching, Copy terminal id, Copy last reply, Details (the raw terminal fields with Copy all), and Close pane with a confirm naming what stops.

#### Scenario: Reply from the sheet
- **WHEN** a blocked agent's sheet is open and the person taps y
- **THEN** "y\r" is sent to its terminal and the sheet closes

#### Scenario: Close pane
- **WHEN** the person confirms "Close fix pairing race? Its program is stopped."
- **THEN** the terminal is killed and its row leaves the tree

### Requirement: Actions that change the computer's layout need the host
Rename, Move to another space, Move to the detected worktree, and Send back to parent change the computer's layout and SHALL be offered only when the paired host reports that it can carry them out; their labels SHALL say they act on the computer ("Moves its tab on mbp"). Otherwise they SHALL be absent.

#### Scenario: Host without actions
- **WHEN** the host does not report the move action
- **THEN** the sheet has no "Move to another space…" item

### Requirement: Watching a command
"Notify when its command finishes" SHALL mark the terminal as watched so the computer notifies when its command ends, and "Stop watching" SHALL clear it; the bell on its row, tab and space SHALL follow. It SHALL be offered only for terminals on the paired computer, when its host lists `watch` among the actions it serves; the phone SHALL ask the host, which sets the `herdr.watch` label, and SHALL NOT write that label itself.

#### Scenario: Watch
- **WHEN** the person taps Notify when its command finishes on t14
- **THEN** a toast says "Watching t14: you'll be told when its command finishes." and a bell shows on its space
