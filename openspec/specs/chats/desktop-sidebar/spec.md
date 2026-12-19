# chats/desktop-sidebar Specification

## Purpose

Describes the desktop sidebar's Chats mode: how the user switches to it and how
conversations are shown, organised and acted on there.

## Requirements

### Requirement: Spaces / Chats toggle
The sidebar header SHALL show a Spaces / Chats switch that changes the tree-sidebar between its spaces tree and the Chats view. The choice SHALL be kept per window across restarts, and a `tree-sidebar.toggle-mode` command SHALL switch it from the keyboard.

#### Scenario: Switch
- **WHEN** the user clicks Chats in the sidebar header
- **THEN** the sidebar shows conversation cards, and after a restart it still does

### Requirement: Cards look like space cards
In Chats mode, every group, Pinned, Archived and offline card SHALL use the space card's look: header band with the group name and a kind tag (repo, mine, pins, fr, offline), connectors, status marks and index numbers on rows, and a fold control. A folded card SHALL show its running and closed counts.

#### Scenario: Folded card
- **WHEN** the user folds the herdr-app card holding 2 running and 3 closed chats
- **THEN** its header reads "2 running · 3 closed"

### Requirement: Running and closed rows
A running conversation row SHALL show a filled status mark in its status colour and its index. A closed one SHALL show a hollow mark, dimmed text and no index.

#### Scenario: Closed chat
- **WHEN** a conversation comes from fr only
- **THEN** its row has a hollow mark and no number

### Requirement: Hover card
Resting on a row SHALL open a card with title, index, status and how long, machine, space and tab (or "not running"), branch, folder, model or message count, fork origin, last prompt and reply, and actions Open or Resume, Pin, Rename, Move, Archive.

#### Scenario: Space only in the card
- **WHEN** the user hovers a running chat
- **THEN** the card names its space and tab, which the row itself does not show

### Requirement: Drag to move, nest and reorder
Dragging a row SHALL nest it when dropped on the right third of another row, reorder it (or unnest it) when dropped on the rest of a row, and move it into a group when dropped on a card header. A drop across machines SHALL be refused.

#### Scenario: Nest
- **WHEN** the user drops "phone push notifications" on the right third of "mobile parity"
- **THEN** it is drawn under "mobile parity" on the desktop and the phone

### Requirement: Group management
The user SHALL be able to create, rename, fold, reorder and delete groups from a card's menu. Deleting a group SHALL return its chats to their automatic groups.

#### Scenario: Delete group
- **WHEN** the user deletes the group "Side quests"
- **THEN** its chats appear in their repo cards

### Requirement: Archive a running chat
Archiving a running conversation SHALL close the pane it runs in, keeping the tab's other panes. While the agent is working or blocked, a confirmation SHALL be asked first; idle or done chats archive without asking.

#### Scenario: Busy agent
- **WHEN** the user archives "fix auth bug" while it is working
- **THEN** a dialog asks to "Archive and close", and Cancel changes nothing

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

### Requirement: Search in Chats
The header's search button SHALL open chat search (fr across machines) in Chats mode.

#### Scenario: Search
- **WHEN** the user clicks search in Chats mode
- **THEN** the chat search opens with no filters applied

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
