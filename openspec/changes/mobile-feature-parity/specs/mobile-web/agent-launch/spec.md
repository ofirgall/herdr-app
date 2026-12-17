# Spec Delta

## ADDED Requirements

### Requirement: A space's plus starts the default agent after one confirm
Tapping `+` on a space header SHALL open New agent prefilled with that space's machine, space, folder and the computer's default agent, so one tap on Start agent starts it. It SHALL NOT start anything without that tap.

#### Scenario: Plus on a space
- **WHEN** the person taps `+` on space herdr-app and then Start agent
- **THEN** the default agent starts in herdr-app's folder with `herdr.space` set to that space, and the phone opens its terminal

#### Scenario: Mistaken tap
- **WHEN** the person taps `+` on a space and then Back
- **THEN** nothing is started

### Requirement: New agent is reachable from the New sheet
The New sheet's "New agent in an open space" SHALL open New agent with the last used machine chosen.

#### Scenario: From the New sheet
- **WHEN** the person taps `+` then New agent in an open space
- **THEN** the New agent screen opens
