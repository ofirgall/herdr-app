# Spec Delta

## ADDED Requirements

### Requirement: The header carries branch, PR and the agent sheet
The Terminal header's second line SHALL show the agent's branch and its PR `#N` when known (tap `#N` opens the PR sheet), and a `⋯` button SHALL open the agent sheet.

#### Scenario: Branch and PR
- **WHEN** the terminal's agent works on branch mobile-tree with PR #412
- **THEN** the header shows "mobile-tree · #412"

### Requirement: The header bell toggles watching
For a terminal on the paired computer, the header SHALL show a bell that is lit while the terminal is watched; tapping it SHALL toggle "Notify when its command finishes".

#### Scenario: Toggle
- **WHEN** the person taps the unlit bell
- **THEN** the bell lights and the toast "Watching t14: you'll be told when its command finishes." shows

### Requirement: Long-press on text lists what can be opened
Long-pressing terminal text SHALL open a sheet listing the URLs, paths and words found on the visible screen, each with Open (URL: the browser; a known web pane's URL: the Web screen), Copy and Paste into the prompt.

#### Scenario: Open a URL
- **WHEN** the screen shows `https://github.com/o/r/pull/412` and the person long-presses the text and taps Open on it
- **THEN** the URL opens in the browser
