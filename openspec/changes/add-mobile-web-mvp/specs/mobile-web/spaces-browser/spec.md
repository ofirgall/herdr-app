# Spec Delta

## Purpose

Shows each machine's spaces, tabs and terminals as the desktop arranges them, so a person can find any terminal, not just agents. The view is read-only in the MVP.

## ADDED Requirements

### Requirement: Spaces come from the machine's layout document
For the chosen machine, the app SHALL read the `herdr-app` layout document with `doc.get`. It SHALL list its spaces in order, with each space's name and tabs, and SHALL read it again when the event stream reports a document change or `missed`.

#### Scenario: Desktop adds a space
- **WHEN** someone creates a space on the desktop
- **THEN** it appears in the phone's Spaces list without a manual refresh

#### Scenario: No layout yet
- **WHEN** the machine has no `herdr-app` document
- **THEN** the screen says no spaces exist on that machine yet

### Requirement: Each tab lists its terminals with status
Expanding a space SHALL show its tabs. Each tab SHALL list the terminals in its panes, by title or program, each with its status mark (needs you, working, done, idle or plain shell).

#### Scenario: Tab with an agent and a server
- **WHEN** a tab holds a claude pane and an npm dev pane
- **THEN** both are listed, the claude pane with its agent status and the npm pane as a plain terminal

### Requirement: Tapping a terminal opens it
Tapping a terminal in Spaces SHALL open the Terminal screen for it.

#### Scenario: Open a server log
- **WHEN** a person taps the npm dev terminal
- **THEN** the Terminal screen attaches to it

### Requirement: The phone never writes the layout document
In this version the app SHALL NOT call `doc.set` and SHALL NOT change spaces, tabs, focus or zoom.

#### Scenario: Browsing changes nothing
- **WHEN** a person expands spaces and opens terminals on the phone
- **THEN** the machine's layout document version does not change
