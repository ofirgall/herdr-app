# Spec Delta

## MODIFIED Requirements

### Requirement: Closed conversations window
Closed conversations SHALL come from fr on each machine: those with a last turn in the past 14 days. In repo and user-group cards they SHALL start hidden behind a "Show N more" row (N is all of them), and each "Show more" SHALL reveal 10 more, newest first; running conversations are always shown. While any closed conversations are revealed, the card SHALL also end with a "Show less" row that hides them all again. A pinned closed conversation SHALL still show in Pinned and an archived one in Archived. No agent, folder or temporary location SHALL be filtered out.

#### Scenario: Busy repo
- **WHEN** a repo group has a running conversation and 25 closed conversations from the last 14 days
- **THEN** its card shows only the running one and "Show 25 more"; the first "Show more" reveals the 10 newest, leaving "Show 15 more"

#### Scenario: Show less
- **WHEN** the user has revealed 20 closed conversations in a card and clicks "Show less"
- **THEN** the card shows only its running conversations and "Show 25 more", and no "Show less"

#### Scenario: Nothing revealed
- **WHEN** a card shows no closed conversations
- **THEN** it has no "Show less" row

#### Scenario: User group with only closed conversations
- **WHEN** a user group has only closed conversations
- **THEN** its card is still drawn, with "Show N more" and no conversations until it is clicked

#### Scenario: Pinned closed conversation
- **WHEN** a closed conversation is pinned
- **THEN** it shows in Pinned without any "Show more"

#### Scenario: Scratch folders
- **WHEN** fr lists a session started in a temporary folder
- **THEN** it appears in the group for that folder like any other
