# Spec Delta

## MODIFIED Requirements

### Requirement: New chat
In Chats mode, the header's + and a card's + SHALL open the New space dialog in chat mode: titled "New chat", the "What should it do?" box first and focused, agent tiles only (no plain terminal), the project preselected from the focused conversation (header) or the card's repo (card). Create SHALL start the agent as a new tab in the open space for the chosen folder, or a new space when none matches; with the branch switch on it SHALL make the worktree and its space as the dialog does today.

#### Scenario: Card plus
- **WHEN** the user clicks + on the drift-api card, types "fix the flaky test" and clicks Create
- **THEN** the agent starts with that message as a new tab in the open drift-api space and appears in the drift-api card

#### Scenario: No open space
- **WHEN** the chosen project has no open space
- **THEN** Create makes a new space for it running the agent

#### Scenario: New branch
- **WHEN** the user turns the branch switch on with name `fix-flaky`
- **THEN** a worktree and its space are made, as in the New space dialog, and the agent runs there

#### Scenario: Spaces mode unchanged
- **WHEN** the sidebar is in Spaces mode and the user clicks the header's +
- **THEN** the usual New space dialog opens

## ADDED Requirements

### Requirement: Show less on desktop
A card showing a "Show less" row SHALL hide its revealed closed conversations when it is clicked.

#### Scenario: Collapse
- **WHEN** the user clicks "Show less" on the herdr-app card
- **THEN** the card is back to its running chats and "Show N more"

### Requirement: Search a card on desktop
Repo and user-group cards SHALL have a search button that opens the chat search dialog scoped to the card: a repo card to its repo (worktrees included), a user group to the repos of its chats. The scope SHALL show as a removable chip, and results SHALL not be limited to the 14-day window.

#### Scenario: Repo search
- **WHEN** the user clicks search on the drift card and types "login"
- **THEN** only drift conversations (main checkout and its worktrees) matching "login" are listed, including ones older than 14 days

#### Scenario: Remove the scope
- **WHEN** the user removes the scope chip
- **THEN** the search covers every conversation again

### Requirement: Next and previous chat keys
In Chats mode, `tree-sidebar.next-agent` / `prev-agent` (ctrl+. / ctrl+, by default) and `next-entry` / `prev-entry` SHALL focus the next or previous running conversation of an online machine in Chats order, wrapping at the ends. When no running conversation is focused, next SHALL focus the first and previous the last. In Spaces mode they SHALL behave as before.

#### Scenario: Step forward
- **WHEN** Chats mode shows running chats 1, 2 and 3, chat 2 is focused, and the user presses ctrl+.
- **THEN** chat 3's terminal is focused

#### Scenario: Wrap
- **WHEN** chat 3 (the last running one) is focused and the user presses ctrl+.
- **THEN** chat 1 is focused

#### Scenario: Spaces mode unchanged
- **WHEN** the sidebar is in Spaces mode and the user presses ctrl+.
- **THEN** the next agent in the spaces tree is focused, as today
