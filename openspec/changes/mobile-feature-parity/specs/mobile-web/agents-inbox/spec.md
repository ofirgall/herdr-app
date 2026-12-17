# Spec Delta

## MODIFIED Requirements

### Requirement: Each row shows enough to decide
The screen SHALL be titled Inbox. Each agent row SHALL show its status mark, its name as the tree names it, its place ("space › worktree" or folder), program, machine and how long it has been in its status, running subagent and shell counts, its branch's PR tokens and review progress when present. A needs-you row SHALL show the question (status message, else terminal title) in a mono box.

#### Scenario: Row content
- **WHEN** an agent is working on machine vps in space api with 2 subagents running
- **THEN** its row shows its name, "api", the program, "vps", the time since it started working and a subagent count of 2

#### Scenario: Needs you
- **WHEN** an agent is blocked with terminal title "Allow edit to main.rs?"
- **THEN** its row shows that question under the name

## ADDED Requirements

### Requirement: Quick replies from the row
A needs-you row SHALL offer y, n and continue, which send their text and Return to that terminal without leaving the Inbox. They SHALL be disabled while the machine is not connected.

#### Scenario: Reply y
- **WHEN** the person taps y on a blocked agent's row
- **THEN** the terminal receives "y\r" and the Inbox stays open

### Requirement: Swipe actions
Swiping a row left SHALL pin or unpin it. Swiping right SHALL mark a done agent seen (write `herdr.seen` = its turn) or mark an idle agent unread. The `⋯` and long-press sheet SHALL stay.

#### Scenario: Swipe right on done
- **WHEN** the person swipes right on a done agent at turn 7
- **THEN** the app writes `herdr.seen=7` and the agent moves to Idle on every client

### Requirement: Failed jobs and commands are Inbox rows
Under Needs you, the Inbox SHALL show a row for each failed ez create job ("Couldn't create <name>", the error line, View log, Dismiss) and each watched command that ended with a non-zero exit ("<space>|<tab> · <cmd> finished (exit N)", Open, Dismiss). A watched command with exit 0 SHALL show under Done until seen. Dismissed rows SHALL stay dismissed on the device.

#### Scenario: Failed job
- **WHEN** an ez job creating push-retry fails
- **THEN** a Needs-you row "Couldn't create push-retry" shows with View log until dismissed

### Requirement: Show in Spaces
The agent sheet opened from the Inbox SHALL offer Show in Spaces, which opens Spaces scrolled to that agent and flashes its row, without unfolding a folded group.

#### Scenario: Agent in a folded card
- **WHEN** the person taps Show in Spaces for an agent in a folded space card
- **THEN** Spaces scrolls to that card and unfolds the card, not its group
