# Spec Delta

## MODIFIED Requirements

### Requirement: Tapping a terminal opens it
Tapping an agent row in the tree, a review row, or a terminal on the Space screen SHALL open the conversation screen when the agent's conversation is available, and the Terminal screen otherwise. Tapping a space header SHALL open the Space screen.

#### Scenario: Open a server log
- **WHEN** a person taps the npm dev terminal on the Space screen
- **THEN** the Terminal screen attaches to it

#### Scenario: Open a Claude agent
- **WHEN** a person taps a Claude agent row whose conversation is available
- **THEN** the conversation screen of that agent opens

#### Scenario: Open a space
- **WHEN** a person taps a space header
- **THEN** the Space screen for that space opens
