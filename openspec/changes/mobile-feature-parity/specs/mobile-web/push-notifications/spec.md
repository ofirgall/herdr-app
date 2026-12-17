# Spec Delta

## ADDED Requirements

### Requirement: Settings shows a switch for each push kind
Settings' Notifications card SHALL show switches for Needs you, Finished, Command finished and Worktrees (ready and failed), read from and written to the host's device preferences. A switch whose preference the host does not report SHALL be absent. Pull request pushes SHALL NOT be offered.

#### Scenario: New host
- **WHEN** the host reports `commandDone` and `ezJobs` preferences
- **THEN** Settings shows Command finished and Worktrees switches with the host's values

#### Scenario: Old host
- **WHEN** the host's preferences have no `commandDone`
- **THEN** Settings shows only Needs you, Finished and Hide agent text

### Requirement: Tapping a new kind opens its target
Tapping a command-finished push SHALL open that terminal; a worktree-ready push SHALL open the new space's Space screen (or Spaces when the space is not in the layout yet); a worktree-failed push SHALL open the Inbox with the failed job's row.

#### Scenario: Worktree ready
- **WHEN** the person taps "inbox-swipe is ready"
- **THEN** the Space screen of inbox-swipe opens
