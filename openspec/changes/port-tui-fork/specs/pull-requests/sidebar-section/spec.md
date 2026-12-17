## Purpose

The pull requests panel renders the polled pull requests per repository with review, CI and merge state, expandable checks and configurable colors (fork commits #40, #41, #42, #43, #44).

## ADDED Requirements

### Requirement: Grouped by repository
The panel SHALL list open pull requests grouped under a repository header, showing number, title truncated to width, review state, CI state, unresolved thread count and conflict marker.

#### Scenario: Failing CI
- **WHEN** a pull request has a failing check
- **THEN** its row shows the failing CI glyph in the failure color

### Requirement: Collapsible checks
Each pull request SHALL have a checks toggle at the right edge of its row that expands its individual checks with their states; expansion SHALL be per pull request and not persisted.

#### Scenario: Expand checks
- **WHEN** the user clicks the toggle
- **THEN** the checks list appears under that row

### Requirement: Merge queue and recently merged
Pull requests in a merge queue SHALL show their queue state; pull requests merged recently (within a configurable window) SHALL be listed in a recently merged group.

#### Scenario: Merged
- **WHEN** a pull request merges
- **THEN** it moves to recently merged until the window passes

### Requirement: Opening a pull request
Clicking a pull request row SHALL open its URL through the system opener.

#### Scenario: Click
- **WHEN** the user clicks a pull request row
- **THEN** its GitHub page opens

### Requirement: Colors
Every state color (approved, changes requested, pending, success, failure, conflict, queued, merged, header) SHALL be a prop with a default derived from `herdr.theme()`.

#### Scenario: Custom approved color
- **WHEN** props set the approved color
- **THEN** approved review glyphs use it
