## ADDED Requirements

### Requirement: Card strip
The shared model SHALL give, for a focused running chat, the card that holds its row and that card's strip: its running, online chats in row order with their index, title, status, terminal and whether their folder is a worktree of the card's repo. It SHALL give no strip when the focused terminal runs no listed chat. Desktop and phone SHALL use this one computation.

#### Scenario: Same members on both clients
- **WHEN** the desktop and the phone read the same machines' data with the same chat focused
- **THEN** both strips list the same chats in the same order with the same numbers

#### Scenario: Pinned chat
- **WHEN** the focused chat is pinned
- **THEN** its card is Pinned and the strip is Pinned's running chats
