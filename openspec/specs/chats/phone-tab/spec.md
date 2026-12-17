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
