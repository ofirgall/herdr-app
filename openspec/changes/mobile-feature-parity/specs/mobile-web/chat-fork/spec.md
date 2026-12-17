# Spec Delta

## Purpose

Lets the person fork a Claude chat from the phone, as the desktop's fork mod does: a new chat that starts from everything the original said, opened as a new tab next to it on the computer, never as a split.

## ADDED Requirements

### Requirement: Fork is offered only where it works
Fork chat SHALL be offered in the agent sheet only for a Claude agent with a transcript on a host-paired computer whose host reports forking available.

#### Scenario: Codex agent
- **WHEN** the person opens a codex agent's sheet
- **THEN** Fork chat is not offered

### Requirement: The fork sheet explains and asks for a first message
The fork sheet SHALL show the chat being forked (status, title, place, context size), the sentence "A new chat that starts from everything this one has said so far. This chat keeps going and is not changed.", an optional first message, and the name the new tab gets ("<parent name> ⑂") with "shows on <machine> too". It SHALL NOT offer a split.

#### Scenario: Sheet content
- **WHEN** the person taps Fork chat on "mobile design spec"
- **THEN** the sheet says the tab is named "mobile design spec ⑂" and offers no split choice

### Requirement: Forking opens the new tab
Fork SHALL ask the host to fork the chat into a new tab in the same space, show "Forking…" for up to 30 s, then open the fork's terminal. Both chats' sheets SHALL then show each other as lineage.

#### Scenario: Success
- **WHEN** the fork starts
- **THEN** the phone opens the fork's terminal and the original's sheet lists "⑂ 1 fork"

### Requirement: Fork errors use the desktop's wording
Failures SHALL show as toasts with the desktop's wording: "No Claude chat to fork here", "No session in …", "Not a Claude transcript: …", and "The fork did not start within 30 s: its message was not sent" with Open the new tab when a tab was made.

#### Scenario: Timeout
- **WHEN** the fork's tab appears but the chat does not start within 30 s
- **THEN** the toast says the message was not sent and offers Open the new tab
