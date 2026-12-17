## Purpose

Row tokens can carry clickable links reported by programs or users, replacing the TUI's `report-metadata --link` with core terminal labels and documents (fork commits #26, #34).

## ADDED Requirements

### Requirement: Links come from labels and documents
An agent row token SHALL take its link from the terminal label `ofir.link.<token>`; a space row token SHALL take its link from `links.<token>` of that space in the core document `ofir.space-meta`.

#### Scenario: Pane link
- **WHEN** a program runs `hc label "$HC_TERMINAL_ID" ofir.link.branch=https://github.com/o/r/pull/1`
- **THEN** the `branch` token of that agent row becomes a link

### Requirement: Only http and https links
Links SHALL be accepted only with `http` or `https` schemes; any other value SHALL be ignored.

#### Scenario: File link ignored
- **WHEN** the label value is `file:///etc/passwd`
- **THEN** the token is not clickable

### Requirement: Link follows token lifecycle
A link SHALL be shown only while its token is rendered and SHALL disappear when the label or document entry is removed or the terminal is cleared.

#### Scenario: Label removed
- **WHEN** the label is cleared
- **THEN** the token renders as plain text

### Requirement: Click behavior
A click mode prop SHALL support `click` (plain click opens), `modifier` (click with the modifier opens, plain click focuses the row) and `off`. Only the token's visible text SHALL be clickable, and links SHALL open through the system opener.

#### Scenario: Modifier mode
- **WHEN** mode is `modifier` and the user plain-clicks a linked token
- **THEN** the row is focused and no URL opens

### Requirement: Link underline
Linked tokens SHALL be underlined when the `token_link_underline` prop is true (default true).

#### Scenario: Underline off
- **WHEN** `token_link_underline` is false
- **THEN** linked tokens render without underline
