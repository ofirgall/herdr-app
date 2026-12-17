# Spec Delta

## MODIFIED Requirements

### Requirement: Opening a terminal attaches to it live
Opening a terminal SHALL attach to it with the size that fits the screen and up to 2000 lines of history. The app SHALL draw the stream as a VT terminal that supports 256 colors and truecolor. An agent with an available conversation opens its conversation first; its terminal opens from the conversation's Terminal action.

#### Scenario: Open an agent without a conversation
- **WHEN** a person taps a Codex agent in the inbox
- **THEN** the Terminal screen shows its current screen and recent history, and keeps updating as the program writes

#### Scenario: Terminal of a Claude agent
- **WHEN** a person taps Terminal on a Claude agent's conversation screen
- **THEN** the Terminal screen attaches to that agent's terminal, live, with its recent history

## ADDED Requirements

### Requirement: The header switches back to the conversation
The Terminal screen of an agent whose conversation is available SHALL show a Conversation action in its header, which opens that agent's conversation screen.

#### Scenario: Back to reading
- **WHEN** a person taps Conversation in the Terminal header of a Claude agent
- **THEN** the conversation screen of that agent opens
