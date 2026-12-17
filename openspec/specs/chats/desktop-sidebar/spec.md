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
In Chats mode, the header's + SHALL start a new chat in the focused conversation's repo, and a card's + in that card's repo. A user group spanning several repos SHALL ask which folder.

#### Scenario: Card plus
- **WHEN** the user clicks + on the drift-api card
- **THEN** a new agent starts in drift-api and appears in that card

### Requirement: Search in Chats
The header's search button SHALL open chat search (fr across machines) in Chats mode.

#### Scenario: Search
- **WHEN** the user clicks search in Chats mode
- **THEN** the chat search opens with no filters applied
