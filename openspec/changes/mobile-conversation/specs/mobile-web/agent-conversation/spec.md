# Spec Delta

## Purpose

The phone's conversation screen for an agent: Claude's conversation rendered by the markdown viewer's embedded view, with prompt editing and answers to Claude's asks, and a switch to the agent's terminal.

## ADDED Requirements

### Requirement: The conversation screen shows the agent's conversation
`#/c/<machine>/<address>` SHALL show the agent's Claude conversation in the viewer's phone layout, live, with all data loaded through the host proxy. The screen SHALL show the agent's status and machine in its header.

#### Scenario: Open a working agent
- **WHEN** the person opens the conversation of a Claude agent that is writing an answer
- **THEN** the newest turn shows and grows as Claude writes, following the end

#### Scenario: Only data crosses the network
- **WHEN** the conversation screen loads in an installed app that has been opened before
- **THEN** no HTML page and no script is fetched from the host or the daemon for it, only the session's data

### Requirement: Switch between conversation and terminal
The conversation screen's header SHALL have a Terminal action that opens the Terminal screen of the same agent. The Terminal screen of an agent with an available conversation SHALL have a Conversation action back. Switching SHALL keep each screen's place: the conversation's scroll position, and the terminal's scrollback position.

#### Scenario: Peek at the terminal and back
- **WHEN** the person reads an older turn, taps Terminal, then taps Conversation
- **THEN** the conversation is at the same older turn

### Requirement: The agent sheet stays reachable
The conversation screen's `⋯` and a long-press on its header SHALL open the agent sheet for the agent, as on the Terminal screen.

#### Scenario: Fork from the conversation
- **WHEN** the person taps `⋯` on the conversation screen
- **THEN** the agent sheet opens, with Fork, Pin, Notify and Show in Spaces as on the Terminal screen

### Requirement: Opening an ask from outside the screen
`#/c/<machine>/<address>?ask=<id>` SHALL open the conversation with that ask's form on top. When the ask has already closed, the screen SHALL show the conversation with a toast saying where it was answered or that it was cancelled.

#### Scenario: Ask already answered on the computer
- **WHEN** the person opens an ask link after answering the same question in the terminal
- **THEN** the conversation shows with the toast "Answered on the computer", and no form opens

### Requirement: Unavailable conversations fall back to the terminal
When an agent's conversation becomes unavailable while its screen is open, the screen SHALL say why, keeping the last content readable, and offer the Terminal action. Opening an unavailable conversation directly SHALL open the Terminal screen instead.

#### Scenario: Machine drops
- **WHEN** the machine of an open conversation disconnects
- **THEN** the conversation stays readable, says "devbox is not reachable", and resumes live updates when the machine is back

#### Scenario: Viewer too new or too old
- **WHEN** the machine's daemon speaks a protocol version the app's embedded viewer does not support
- **THEN** the screen shows the viewer's update notice and the Terminal action
