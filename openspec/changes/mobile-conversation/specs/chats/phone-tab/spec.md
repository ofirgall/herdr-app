# Spec Delta

## MODIFIED Requirements

### Requirement: Conversation sheet
Tapping a running Claude conversation whose conversation screen is available SHALL open that conversation screen. Tapping any other conversation SHALL open a sheet with its status, fork origin, group, machine, folder, branch and agent, its last prompt and reply, and Resume or Open plus the actions above. The sheet's Open SHALL open the conversation screen when one is available, and the terminal otherwise. Details in the long-press actions SHALL open the sheet for every conversation. A closed chat whose folder is gone SHALL say so on the Resume button.

#### Scenario: Closed chat
- **WHEN** the user taps a closed chat
- **THEN** the sheet's main button is Resume and names where it will open

#### Scenario: Running Claude chat
- **WHEN** the user taps a running Claude chat whose machine has the viewer
- **THEN** the conversation screen of that chat's agent opens

#### Scenario: Details of a running chat
- **WHEN** the user long-presses a running Claude chat and picks Details
- **THEN** the conversation sheet opens with Open, which leads to the conversation screen
