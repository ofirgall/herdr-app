## Purpose

Keyboard navigation over the tree sidebar through mod commands bound in `keys.json`: space jump numbers with skipped spaces, agent numbering across the tree, and entry stepping and moving (fork commits #28, #51, #52, #53, #54).

## ADDED Requirements

### Requirement: Jump numbers skip flagged spaces
Each space SHALL have a skip-index flag persisted in the core document `ofir.space-meta`. Jump numbers SHALL be assigned to non-skipped spaces in sidebar order, `1` to `9` then `0` for the tenth. Skipped spaces SHALL render no index token.

#### Scenario: Skipped space
- **WHEN** the second space is flagged skip
- **THEN** the third space shows jump number 2 and the second shows none

#### Scenario: Tenth space
- **WHEN** ten spaces are not skipped
- **THEN** the tenth shows `0` and the `0` jump command selects it

### Requirement: Toggle skip
A mod command SHALL toggle the skip flag of the current space, and the flag SHALL be shared by all windows through the document.

#### Scenario: Toggle from keys
- **WHEN** the user runs `tree-sidebar.toggle-skip`
- **THEN** the current space's index disappears in every window

### Requirement: Jump commands select spaces
Mod commands `tree-sidebar.space-1` through `tree-sidebar.space-0` SHALL run `space.select` for the space holding that jump number. Tab number keys SHALL keep using `1` to `9`.

#### Scenario: Jump
- **WHEN** the user presses the key bound to `tree-sidebar.space-2`
- **THEN** the space showing jump number 2 is selected

### Requirement: Agents numbered across the tree
When agents are nested, agent numbers SHALL follow tree order across all spaces, and agent-number commands SHALL focus the agent showing that number. Next/previous agent commands SHALL follow tree order, wrap, and reveal an off-screen row.

#### Scenario: Agent in second space
- **WHEN** space 1 has two agents and space 2 has one
- **THEN** the space 2 agent shows agent number 3

### Requirement: Entry stepping
Previous/next entry commands SHALL step through spaces and agents in tree order. Stepping from a space SHALL start at that space's focused agent.

#### Scenario: Next entry from space
- **WHEN** a space whose second agent is focused is current and the user runs next entry
- **THEN** focus moves to the entry after that space's second agent, not to its first agent

### Requirement: Moving entries
Move up/down commands SHALL move the current space with `space.move`, or the current agent's tab with `tab.move`, keeping agents ordered by tab position.

#### Scenario: Move agent down
- **WHEN** the current agent is in tab 1 of 2 and the user runs move down
- **THEN** its tab moves to position 2 and the agent row moves below its sibling
