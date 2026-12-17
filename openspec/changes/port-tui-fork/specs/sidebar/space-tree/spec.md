## Purpose

The tree sidebar mod shows spaces as a tree with their agents nested under them, replacing the shipped `spaces` and `agents` panels in a personal layout (fork commits #23, #35, #37, #39, #47, #49, #25, #61).

## ADDED Requirements

### Requirement: Agents are nested under their space
The tree sidebar mod SHALL render every space from `herdr.spaces()` as a row and render the agents returned by `herdr.agents()` for that space as child rows under it, ordered by tab position (`tab_index`) and then by pane order.

#### Scenario: Space with two agents
- **WHEN** a space has agents in tabs 1 and 2
- **THEN** the space row is followed by two agent rows, the tab 1 agent first

#### Scenario: Space without agents
- **WHEN** a space has no agents
- **THEN** only the space row is rendered for it

### Requirement: Agent children mode
The mod SHALL support an agent children mode prop with values `off`, `collapsed` and `expanded`, default `expanded`. A per-space expand toggle SHALL override the default for that space and persist across app restarts.

#### Scenario: Collapsed by default
- **WHEN** the mode prop is `collapsed`
- **THEN** no agent rows are rendered until a space is expanded by clicking its toggle

#### Scenario: Per-space toggle persists
- **WHEN** a space is collapsed and the app restarts
- **THEN** that space is still collapsed

### Requirement: Tree connectors are configurable
The mod SHALL draw connector glyphs before nested rows. The glyphs for middle child, last child and vertical continuation, and the connector width, SHALL be configurable through props with box-drawing defaults.

#### Scenario: Custom connectors
- **WHEN** props set the last-child connector to `\` and width 3
- **THEN** the last agent row of a space starts with `\` padded to 3 columns

### Requirement: Worktree spaces are grouped
Spaces whose folder is a git worktree of another space's repository SHALL render as a compact group under the main space when the compact tree prop is enabled.

#### Scenario: Two worktrees of one repo
- **WHEN** spaces `herdr` and `herdr-gui` share a repository and compact tree is on
- **THEN** `herdr-gui` is rendered as a subspace under `herdr`

### Requirement: Row gaps are configurable
The mod SHALL support props for a gap between spaces, a gap between subspaces (`subspace_row_gap`), a gap only after spaces that show agents (`row_gap_after_agents_only`), and a gap after a worktree group.

#### Scenario: Gap after agents only
- **WHEN** `row_gap_after_agents_only` is true
- **THEN** a blank row follows a space only if agent rows were drawn under it

### Requirement: Focus highlight
The focused space or agent row SHALL be highlighted from a configurable start column (row start, after the connector, or at the connector) and the highlight SHALL cover subagent rows under the focused agent.

#### Scenario: Highlight at connector
- **WHEN** the highlight start prop is `connector` and an agent row is focused
- **THEN** the highlight begins at the connector glyph column

### Requirement: Sections can be hidden
Space status and the separate agents section SHALL be hideable. Hiding the agents section is done by omitting that mod from the layout JSON; hiding space status is a prop.

#### Scenario: Agents section omitted
- **WHEN** the personal layout contains only the tree sidebar mod
- **THEN** agents are shown only nested in the tree

### Requirement: Clicking rows focuses
Clicking a space row SHALL run `space.select` for it and clicking an agent row SHALL run `agent.focus` (or `pane.focus`) for that agent.

#### Scenario: Click agent
- **WHEN** the user clicks an agent row in another space
- **THEN** that space is selected and the agent's pane is focused
