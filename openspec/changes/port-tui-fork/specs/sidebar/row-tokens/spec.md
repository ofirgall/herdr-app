## Purpose

Rows in the tree sidebar mod are composed from configurable tokens with their own colors, focused styles and status glyphs (fork commits #3, #4, #15, #29, #30, #31, #32, #36, #38, #45, #50, #56).

## ADDED Requirements

### Requirement: Rows are built from token lists
Space rows and agent rows SHALL each be composed from an ordered token list prop. Supported tokens SHALL include `index`, `agent_index`, `name`, `tab`, `tab_stripped`, `status`, `spacer` and `branch`. Tokens SHALL be joined without a separator glyph.

#### Scenario: No dot separator
- **WHEN** a space row has tokens `index` and `name`
- **THEN** they render next to each other with no `·` between them

#### Scenario: Spacer
- **WHEN** a row has a `spacer` token between `name` and `status`
- **THEN** `status` is right-aligned to the panel edge

### Requirement: Index format
The `index` token SHALL use a format prop that MUST contain `{}` (default `{}`), replaced by the jump number. A format without `{}` SHALL fall back to the default and log a warning.

#### Scenario: Bracketed index
- **WHEN** the format is `[{}]` and the space has jump number 3
- **THEN** the token renders `[3]`

### Requirement: tab_stripped token
The `tab_stripped` token SHALL render the tab name without the tab's own number prefix (`1 name`, `1|name`, `[1] name`). An exact prefix override prop SHALL be used instead when set.

#### Scenario: Strip tab number
- **WHEN** tab 2 is named `2 server`
- **THEN** `tab_stripped` renders `server`

### Requirement: Status glyphs
The `status` token SHALL map each agent status (working, blocked, idle, done, unknown) to a glyph from a props map. A glyph value MAY be a list, which SHALL animate by cycling frames on a timer only while that status is visible.

#### Scenario: Animated working glyph
- **WHEN** the working glyph is `["⠋","⠙","⠹"]` and an agent is working
- **THEN** the glyph advances one frame per tick

#### Scenario: No animation when idle
- **WHEN** no visible agent has an animated status
- **THEN** the mod schedules no frame timer

### Requirement: Token colors
Each token SHALL accept a color prop; extra theme colors not present in herdr-app theme files (index, index_focused, tab, agent_index, agent_index_focused, shell, shell_focused) SHALL be props with defaults derived from `herdr.theme()`. A token's own color SHALL win over the theme default.

#### Scenario: Index color
- **WHEN** props set index color `#ff8800`
- **THEN** index tokens render in that color

### Requirement: Focused styles
Tokens on the focused space or agent row SHALL use focused colors and optional bold, including `index_focused`, `agent_index_focused`, and the focused agent's tab name color and bold.

#### Scenario: Focused agent tab bold
- **WHEN** an agent row is focused and focused tab bold is enabled
- **THEN** its `tab` token renders bold in the focused tab color
