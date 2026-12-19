## ADDED Requirements

### Requirement: Pager across the card's chats
A running chat's screen on the phone (terminal or conversation) SHALL show its card's name, its position among the card's running chats ("2 of 3") and dots. A horizontal swipe on the screen's header bar, or its previous/next arrows, SHALL open the previous/next running chat of the card, wrapping at the ends, on the same kind of screen. Swipes on the terminal or conversation content SHALL keep their current behavior. With one running chat in the card, no pager SHALL be shown.

#### Scenario: Swipe to the next chat
- **WHEN** the phone shows chat 2 of a card with three running chats and the person swipes left on the header
- **THEN** chat 3 opens

#### Scenario: Single chat
- **WHEN** the card has only the open chat running
- **THEN** the header shows no pager
