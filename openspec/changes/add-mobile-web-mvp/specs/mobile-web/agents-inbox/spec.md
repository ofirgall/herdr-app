# Spec Delta

## Purpose

Shows every agent on every connected machine in one list, sorted by what needs the person first. Seen and pinned state is shared with the desktop and other Herdr clients.

## ADDED Requirements

### Requirement: The inbox lists agents from every connected machine
The app SHALL subscribe to each connected machine's events and keep its terminal list current. It SHALL apply the snapshot, then events in `seq` order, and replace the list on `missed`. Terminals with an agent status SHALL appear in the inbox.

#### Scenario: New agent appears
- **WHEN** an agent starts on any connected machine
- **THEN** it appears in the inbox without a manual refresh

#### Scenario: Agent ends
- **WHEN** the core sends `removed` for an agent's terminal
- **THEN** the agent leaves the inbox

### Requirement: Agents are grouped as the shared labels define
Each agent SHALL be put in a group. Status `blocked` or `error` means needs you, and `working` means working. Any other status means done when `turn` is greater than `herdr.seen`, and idle otherwise. With no `herdr.seen` label, a finished turn counts as done.

#### Scenario: Agent asks a question
- **WHEN** an agent's status becomes `blocked`
- **THEN** it moves to Needs you at the top of the inbox

#### Scenario: Seen on the desktop
- **WHEN** another client raises `herdr.seen` to the agent's current turn
- **THEN** the agent moves from Done to Idle on the phone

### Requirement: Each row shows enough to decide
Each agent row SHALL show the program (claude, codex, ...), the space or folder it runs in, the machine, how long it has been in its current status, and its terminal title when the core has one.

#### Scenario: Row content
- **WHEN** an agent is working on machine vps in folder ~/code/api
- **THEN** its row shows the program, "api", "vps" and the time since it started working

### Requirement: Looking at an agent marks it seen
While an agent's terminal is open and the app is in the foreground, the app SHALL write `herdr.seen=<turn>` once per turn. It SHALL only raise the value, never lower it, except for mark unread. It SHALL decide on the `turn` event.

#### Scenario: Open a done agent
- **WHEN** a person opens an agent in Done and the app is in the foreground
- **THEN** the app writes `herdr.seen` equal to its turn, and the desktop stops showing it as done

#### Scenario: App in background
- **WHEN** a turn ends while the app is in the background with that terminal open
- **THEN** the app writes nothing until it returns to the foreground with the terminal on screen

### Requirement: Mark unread
The app SHALL offer Mark unread on an agent whose turn is above 0. Mark unread SHALL write `herdr.seen=<turn - 1>`.

#### Scenario: Mark unread
- **WHEN** a person chooses Mark unread on an idle agent at turn 5
- **THEN** the app writes `herdr.seen=4` and the agent shows as done on every client

### Requirement: Pin an agent
The app SHALL let a person pin an agent by writing `herdr.pinned=1`, and unpin it by writing an empty `herdr.pinned`. Pinned agents SHALL come first within their group.

#### Scenario: Pin from the phone
- **WHEN** a person pins an agent on the phone
- **THEN** it is pinned on the desktop too

### Requirement: Filter by machine
The inbox SHALL offer a machine filter (All, or one machine). The filter SHALL be remembered on the device.

#### Scenario: One machine
- **WHEN** a person picks vps in the filter
- **THEN** only agents on vps are listed, and the choice survives an app restart
