# chats/resume Specification

## Purpose

Defines what opening a conversation does from the Chats view on either client:
focusing a running one, or resuming a closed one in the right place.

## Requirements

### Requirement: Open a running conversation
Opening a running conversation SHALL focus its terminal: on the desktop its space and tab are shown, on the phone its terminal screen opens.

#### Scenario: Desktop
- **WHEN** the user clicks a running chat in another space
- **THEN** that space is shown with the chat's pane focused

### Requirement: Resume into the matching space
Resuming a closed conversation SHALL open it as a new tab in an open space on its machine whose folder is the conversation's folder, and in a new space for that folder when none matches. It SHALL use the conversation's recorded launch mode, account and agent command.

#### Scenario: Space open
- **WHEN** the user resumes a herdr-app chat and a space for `~/workspace/personal/herdr-app` is open
- **THEN** a new tab in that space runs the resumed chat

#### Scenario: No space
- **WHEN** no open space matches the folder
- **THEN** a new space for the folder is created and runs the resumed chat

### Requirement: Recreate a deleted worktree
When a closed conversation's folder no longer exists and it was a worktree of a repo, Resume SHALL ask where its branch should point and recreate the worktree before resuming there. The choices SHALL be the existing local branch, its remote branch, a new branch from the default branch, or another ref the user types, offering only those that exist.

#### Scenario: Local branch still exists
- **WHEN** the user resumes a chat whose worktree `.ez/herdr-app/sqlite-store` is gone and branch `sqlite-store` exists
- **THEN** a dialog offers "Local branch sqlite-store", "origin/sqlite-store" (if pushed), "New branch from master" and "Another ref…"
- **AND** after the choice the worktree is recreated and the chat resumes in a new space nested under the repo's space

#### Scenario: Cancel
- **WHEN** the user cancels the dialog
- **THEN** nothing is created or started

#### Scenario: Not a worktree
- **WHEN** the gone folder belonged to no known repo
- **THEN** Resume opens the chat in the home folder and says the original folder is gone

### Requirement: Resume clears archive
Resuming an archived conversation SHALL clear its archive mark.

#### Scenario: From Archived
- **WHEN** the user resumes a chat from the Archived card
- **THEN** it moves back to its group, running
