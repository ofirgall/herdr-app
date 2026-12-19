# chats/card-window Specification

## Purpose
Defines what the desktop window's tab strip shows while the sidebar is in Chats mode, so the window counts the same unit as the sidebar: the focused card's running chats.

## Requirements

### Requirement: The strip shows the focused card
While the sidebar is in Chats mode and the focused terminal runs a listed chat, the tab strip SHALL show one pill per running, online chat of the card that holds that chat's row, in the card's row order (nested chats in their drawn order). The focused chat's pill SHALL be selected. Closed chats SHALL NOT get pills.

#### Scenario: Chats in two spaces of one card
- **WHEN** chats 1 and 2 run in the repo's main space, chat 3 runs in a worktree space of the same repo, and the person moves from chat 2 to chat 3
- **THEN** the strip keeps the same three pills and only the selection moves

#### Scenario: Another card
- **WHEN** the person opens a chat in a different card
- **THEN** the strip shows that card's running chats

#### Scenario: Pinned or user group
- **WHEN** the focused chat's row is in Pinned or in a user group
- **THEN** the strip shows that card's running chats, even when they come from several repos

### Requirement: Chat pills
Each chat pill SHALL show the chat's index (the same number as its row and its ctrl+N key, or none past ten), its agent's status mark as the tab strip draws it today, and its title. A chat whose folder is a worktree of the card's repo SHALL carry a worktree mark. Clicking a pill SHALL open that chat as clicking its row does. A chat running in two terminals SHALL get one pill.

#### Scenario: Pill click
- **WHEN** the person clicks the pill of a chat in another space
- **THEN** that chat's terminal is focused and its space becomes active, and the strip still shows the same card

### Requirement: Shells pill
In the card strip, the active space's tabs that hold no pane running a chat of that card SHALL fold into one pill after the chat pills, labelled with their count. Clicking it SHALL open a menu listing those tabs; choosing one SHALL select that tab. With no such tabs the pill SHALL NOT be drawn.

#### Scenario: Shell selected
- **WHEN** the person picks a shell tab from the shells pill's menu
- **THEN** that tab is shown and, as it runs no chat, the strip shows the active space's tabs

### Requirement: Fallback to space tabs
The strip SHALL show the active space's tabs, exactly as in Spaces mode, when the sidebar is in Spaces mode, or when the focused terminal runs no listed chat, or when the focused chat's card has no running chats online.

#### Scenario: Spaces mode
- **WHEN** the sidebar is switched to Spaces mode
- **THEN** the strip shows the active space's tabs without changing focus

### Requirement: Tab keys follow the strip
The next and previous tab keys SHALL step through the chat pills (wrapping at the ends) while the strip shows a card, and through the space's tabs otherwise. The ctrl+N keys and the next/previous chat keys SHALL keep stepping through all running chats in sidebar order.

#### Scenario: Next tab in a card
- **WHEN** the strip shows chats 1, 2 and 3 with 3 selected and the person presses the next tab key
- **THEN** chat 1 is opened

#### Scenario: Next tab on a shell
- **WHEN** a shell tab is focused in Chats mode and the person presses the next tab key
- **THEN** the space's next tab is selected, as today

### Requirement: Placement unchanged
Opening, New chat, Resume and Archive SHALL keep their rules for which space and tab a chat runs in; a chat started or resumed in the focused card SHALL appear as a pill at its row's position.

#### Scenario: New chat in the card
- **WHEN** the person starts a new chat from the card's +
- **THEN** it runs where the New chat rules put it and its pill appears in the strip
