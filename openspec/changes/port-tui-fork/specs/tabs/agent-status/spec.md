## Purpose

A personal tabs mod, cloned from the shipped `tabs` mod, shows each tab's agent status with configurable glyphs in the tab label (fork commit #17).

## ADDED Requirements

### Requirement: Tab label shows agent status
Each tab label SHALL show the status glyph of the most urgent agent in that tab (blocked over working over done over idle), from a props glyph map shared in format with the tree sidebar's status glyphs.

#### Scenario: Blocked agent in tab
- **WHEN** one agent in a tab is blocked and another is working
- **THEN** the tab label shows the blocked glyph

#### Scenario: No agent
- **WHEN** a tab has no agent
- **THEN** the label shows no glyph

### Requirement: Glyph placement and colors
A prop SHALL place the glyph before or after the tab name, and glyph colors SHALL be props with theme defaults. Animated glyph lists SHALL animate as in the tree sidebar.

#### Scenario: Glyph after name
- **WHEN** placement is `after`
- **THEN** the label renders `name ●`

### Requirement: Shipped behavior kept
The mod SHALL keep the shipped `tabs` mod behavior (selection, close, rename, drag order) apart from the label content.

#### Scenario: Click tab
- **WHEN** the user clicks a tab
- **THEN** it is selected as with the shipped mod
