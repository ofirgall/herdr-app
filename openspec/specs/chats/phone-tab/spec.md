# chats/phone-tab Specification

## Purpose

Describes the phone app's Chats tab: where it sits, what it shows, and how the
user acts on conversations with touch.

## Requirements

### Requirement: Chats is its own tab
The phone's tab bar SHALL be Inbox, Chats, +, Spaces, PRs, Search. The Spaces tab SHALL keep the spaces tree unchanged. The app SHALL open on Chats.

#### Scenario: Launch
- **WHEN** the user opens the installed app
- **THEN** the Chats tab is shown and selected

### Requirement: Same cards as the desktop
The Chats tab SHALL show the shared model's cards and rows with the same groups, nesting, order, numbers, folded states of its own, and offline marks as the desktop for the same data.

#### Scenario: Group made on desktop
- **WHEN** the user makes a group on the desktop
- **THEN** the phone's Chats tab shows it after its next update

### Requirement: Long-press actions
Long-pressing a conversation SHALL open an action sheet: Details, Open terminal (running only), Pin, Rename, Move to group, Nest under, Archive. Archive SHALL state that it closes the pane, and SHALL ask first while the agent is working or blocked.

#### Scenario: Nest under
- **WHEN** the user picks Nest under and chooses "mobile parity"
- **THEN** the chat is drawn under "mobile parity" on the phone and on the desktop

### Requirement: Conversation sheet
Tapping a conversation SHALL open a sheet with its status, fork origin, group, machine, folder, branch and agent, its last prompt and reply, and Resume or Open plus the actions above. A closed chat whose folder is gone SHALL say so on the Resume button.

#### Scenario: Closed chat
- **WHEN** the user taps a closed chat
- **THEN** the sheet's main button is Resume and names where it will open

### Requirement: Group cards on the phone
Tapping a card header SHALL fold or unfold it; the card's menu (long-press on the header) SHALL offer rename, new group, reorder and delete.

#### Scenario: Fold
- **WHEN** the user taps the Archived card header
- **THEN** its archived chats are listed

### Requirement: Show less on the phone
A card showing a "Show less" row SHALL hide its revealed closed conversations when it is tapped.

#### Scenario: Collapse
- **WHEN** the user taps "Show less" on a card
- **THEN** the card is back to its running chats and "Show N more"

### Requirement: Search a card on the phone
Repo and user-group cards SHALL have a search button that opens Search › Past chats scoped to the card (its repo with worktrees, or a user group's repos), shown as a removable chip; results SHALL not be limited to the 14-day window.

#### Scenario: Repo search
- **WHEN** the user taps search on the drift card
- **THEN** Past chats opens with a "drift" chip and lists only drift conversations

#### Scenario: Remove the scope
- **WHEN** the user removes the chip
- **THEN** Past chats searches every conversation again

### Requirement: Pager across the card's chats
A running chat's screen on the phone (terminal or conversation) SHALL show its card's name, its position among the card's running chats ("2 of 3") and dots. A horizontal swipe on the screen's header bar, or its previous/next arrows, SHALL open the previous/next running chat of the card, wrapping at the ends, on the same kind of screen. Swipes on the terminal or conversation content SHALL keep their current behavior. With one running chat in the card, no pager SHALL be shown.

#### Scenario: Swipe to the next chat
- **WHEN** the phone shows chat 2 of a card with three running chats and the person swipes left on the header
- **THEN** chat 3 opens

#### Scenario: Single chat
- **WHEN** the card has only the open chat running
- **THEN** the header shows no pager
