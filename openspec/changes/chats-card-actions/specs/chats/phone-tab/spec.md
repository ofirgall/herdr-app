# Spec Delta

## ADDED Requirements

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
