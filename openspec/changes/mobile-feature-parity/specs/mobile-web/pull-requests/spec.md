# Spec Delta

## Purpose

Shows the desktop's pull-requests panel and its PR hover card, checks and reviewer-thread popups on the phone, read from the pull-requests document the computer keeps; the computer stays the only poller of GitHub.

## ADDED Requirements

### Requirement: Pull requests come from the computer's document
The Pull requests tab SHALL read the pull-requests document (`herdr.pull-requests`, else `ofir.pull-requests`) from the paired computer's core with `doc.get`, re-read it on its document-change event, and SHALL NOT call GitHub or write the document. The subtitle SHALL say "N open · checked Ns ago", and "your computer is not polling" when the last check is older than 15 minutes.

#### Scenario: Computer app closed
- **WHEN** the document's last check is 3 hours old
- **THEN** the subtitle says "checked 3h ago · your computer is not polling"

#### Scenario: No document
- **WHEN** neither document exists
- **THEN** the tab says "No watched repos" and "Open a space in a git repository on your computer."

### Requirement: Repos and rows as on the desktop
The tab SHALL show one block per repo (name, `owner/name` when two share a name; open count, or a warning mark on error; tap opens its pulls page), then open PRs newest first and PRs merged within the computer's window, dimmed. Each row SHALL show `#N` (`◌#N` for a draft), title, branch, and the desktop's glyphs in its order: conflict, review state, human threads with count, bot threads with count, queued, merged, CI rollup (running pulses).

#### Scenario: Draft with failing CI
- **WHEN** draft PR #88 has failed checks and 2 human threads
- **THEN** its row shows `◌#88`, the threads glyph with 2 and the failed-CI glyph

### Requirement: Checks unfold under a row
A row whose PR has checks SHALL have a chevron that unfolds failing then running checks (glyph and name, tap opens the run) and the summary "N passed – N skipped +N more" (tap opens the checks page).

#### Scenario: Unfold
- **WHEN** the person taps the chevron of a PR with 1 failing and 14 passing checks
- **THEN** the failing check and "14 passed" show under the row

### Requirement: Errors use the desktop's wording
A document-level error SHALL show as a yellow banner with the desktop's wording (gh not found, rate limit with its resume time, gh's first error line). A per-repo error SHALL show under its heading while that repo keeps its previous rows dimmed. An unreadable document SHALL show "Pull requests could not be shown" with Copy details.

#### Scenario: Rate limited
- **WHEN** the document reports a rate limit until 14:05 UTC
- **THEN** the banner says "GitHub rate limit reached; polling resumes at 14:05 UTC"

### Requirement: The PR sheet carries the hover card and popups
Tapping or long-pressing a PR SHALL open a sheet with: state and title (ticket keys linked); `#N`, state pill, author, "+A −D · N files", age; the description excerpt (280 chars); checks summary and up to 8 failing/running checks; review word and "Conflicts"; reviewer chips (bots last as "bot") with the newest open thread; agents on its branch (or spaces, or "Create workspace · branch"). A merged PR SHALL show only state, title and meta line.

#### Scenario: Agents on the branch
- **WHEN** PR #412's branch has an agent in space mobile-tree
- **THEN** the sheet lists that agent with its status and space, and tapping it opens its terminal

#### Scenario: No space for the branch
- **WHEN** no space is on PR #300's branch and it is open
- **THEN** the sheet offers "Create workspace · fix-x", which opens New worktree with the branch filled in

### Requirement: Reviewer threads sheet
Tapping a reviewer chip SHALL open that reviewer's threads (header "login · N unresolved", up to 8 threads with author, last two path segments, "N replies", age, the opening comment up to 320 characters, then "N more"); tapping a thread SHALL open the comment on GitHub. Without per-thread data the sheet SHALL show "N threads" and "N bot".

#### Scenario: Open a thread
- **WHEN** the person taps a thread in ogulcancelik's threads sheet
- **THEN** the comment's GitHub URL opens in the browser

### Requirement: PR actions
The PR sheet SHALL offer Open PR, Checks, Threads (first open thread), Copy link, and under More Copy branch name and Open the repo's pull requests. Pull to refresh on the tab SHALL re-read the document; it SHALL NOT poll GitHub.

#### Scenario: Refresh
- **WHEN** the person pulls to refresh the Pull requests tab
- **THEN** the document is read again and the subtitle updates

### Requirement: Space headers and agent rows open the PR sheet
Tapping a `#N` token on a space header, agent row, or the Space screen's PR strip SHALL open that PR's sheet.

#### Scenario: From the tree
- **WHEN** the person taps `#412` on space mobile-tree's header
- **THEN** PR #412's sheet opens
