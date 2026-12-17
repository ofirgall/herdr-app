# Spec Delta

## MODIFIED Requirements

### Requirement: Spaces come from the machine's layout document
For every connected machine, the app SHALL read the `herdr-app` layout document and the space-meta document (`herdr.space-meta`, else `ofir.space-meta`) with `doc.get`. It SHALL show one section per machine, in the computer's order, with its groups, spaces and worktree nesting as the computer has them, and SHALL read both documents again when the event stream reports a document change or `missed`.

#### Scenario: Desktop adds a space
- **WHEN** someone creates a space on the desktop
- **THEN** it appears in the phone's Spaces tree where the computer has it, without a manual refresh

#### Scenario: No layout yet
- **WHEN** the machine has no `herdr-app` document
- **THEN** its section says "No spaces on this machine yet"

#### Scenario: No space-meta
- **WHEN** neither `herdr.space-meta` nor `ofir.space-meta` exists
- **THEN** the tree renders from the layout alone, without groups and without nesting, and shows no error

#### Scenario: Legacy name only
- **WHEN** only `ofir.space-meta` exists
- **THEN** its groups and nesting are shown

### Requirement: Each tab lists its terminals with status
The Space screen SHALL show a space's tabs in the computer's order. Each tab SHALL list the terminals and web panes in its panes, in reading order, each terminal with its status mark (needs you, working, done, idle, plain shell) and "ended" for a finished one.

#### Scenario: Tab with an agent and a server
- **WHEN** a tab holds a claude pane and an npm dev pane
- **THEN** the Space screen lists both under that tab, the claude pane with its agent status and the npm pane as a plain terminal

### Requirement: Tapping a terminal opens it
Tapping an agent row in the tree, a review row, or a terminal on the Space screen SHALL open the Terminal screen for it. Tapping a space header SHALL open the Space screen.

#### Scenario: Open a server log
- **WHEN** a person taps the npm dev terminal on the Space screen
- **THEN** the Terminal screen attaches to it

#### Scenario: Open a space
- **WHEN** a person taps a space header
- **THEN** the Space screen for that space opens

### Requirement: The phone never writes the layout document
The app SHALL NOT call `doc.set` on the `herdr-app` layout document, on `herdr.space-meta` / `ofir.space-meta`, or on the pull-requests document. Arranging, grouping, pinning, minimizing and folding on the phone SHALL change only the phone's own state.

#### Scenario: Arranging changes nothing on the computer
- **WHEN** a person moves a space to another group and minimizes a group on the phone
- **THEN** the versions of the layout and space-meta documents do not change and the desktop sidebar is unchanged

## ADDED Requirements

### Requirement: Space cards show branch and PR state
Each space card header SHALL show the space's name (worktrees lighter), its branch (also when it is the default branch, hidden only when equal to the name), `↑N` ahead and `↓N` behind, a bell when a terminal in it is watched, and the PR tokens of its branch: at most three most urgent glyphs and `#N`.

#### Scenario: Red CI
- **WHEN** space mobile-tree is on branch mobile-tree with PR #412 whose checks failed and 2 commits ahead
- **THEN** its header shows `↑2`, the failed-checks glyph and `#412`

#### Scenario: Git unknown
- **WHEN** the host cannot report git state for the space
- **THEN** line 2 shows the folder instead of the branch and no ahead/behind

### Requirement: Worktrees nest up to two levels inline
Worktree spaces SHALL be drawn inside their parent's card, indented 12 px per level, up to depth 2. Deeper worktrees SHALL be summarized in the depth-2 card as one row "N worktrees nested deeper" with status counts; tapping it SHALL open a tree rooted at that worktree, where its children start again at depth 0.

#### Scenario: Depth 3
- **WHEN** a worktree of a worktree of a worktree exists
- **THEN** the depth-2 card shows "1 worktree nested deeper", and tapping it shows the deeper worktree as a full card

### Requirement: Agent rows show what the desktop row shows
An agent row SHALL show its status mark, its name (pane name, else named tab, else program), the terminal title when it adds information, the status and its age, the review progress `5/8` (or a check), its own checkout's PR tokens when that branch differs from its space's, and chips for running subagents and shells.

#### Scenario: Agent with subagents
- **WHEN** an agent runs 2 subagents and 1 background shell
- **THEN** its row shows a subagent chip "2" and a shell chip "1"

### Requirement: Subagent and shell lines unfold under an agent
Tapping a row's subagent or shell chip SHALL unfold up to 3 lines under it (state mark, description, kind when not general-purpose, timing), then "+N more" which opens the agent sheet at Activity. Finished items SHALL linger 30 s. A Spaces menu switch SHALL show these lines for every agent. Fold state is kept on the phone.

#### Scenario: More than three
- **WHEN** an agent has 5 running subagents and the person unfolds them
- **THEN** 3 lines and "+2 more" show

### Requirement: Blocked agents are never hidden by folding
A blocked agent SHALL have a pink bar, its question under the row and a pink border on its card. Every folded ancestor (space card, group header, "+N more" row, machine header), the Spaces subtitle ("7 agents · 1 blocked") and the Inbox badge SHALL count it.

#### Scenario: Blocked inside a folded group
- **WHEN** an agent in folded group work becomes blocked
- **THEN** the group header shows a blocked count of 1 and the Spaces subtitle says "1 blocked"

### Requirement: Groups show as on the desktop
On a machine with groups, each group SHALL have a header (name, `+`, chevron; folded: "N spaces" and a count for every status), "Ungrouped" SHALL come last and never fold, and an empty group SHALL keep its header with "empty". A machine without groups SHALL show no group headers.

#### Scenario: Folded group
- **WHEN** group work with 3 spaces (one working agent, one done) is folded
- **THEN** its header shows "3 spaces", a working count 1 and a done count 1

### Requirement: Minimized spaces and groups collapse into a more row
Spaces minimized on the computer or on the phone SHALL be summarized at the end of their sibling list as "+N more spaces" with status counts, and minimized groups as "+N more groups" at the end of the machine. Tapping the row SHALL open a sheet listing them with Restore. Restore SHALL only change the phone's view.

#### Scenario: Restore on the phone
- **WHEN** a space minimized on the computer is restored from the phone's sheet
- **THEN** the phone shows it in place and the computer still has it minimized

### Requirement: Review and creating rows
A terminal with `codediff.left`/`codediff.total` labels that is not an agent SHALL get a review row in its space's card showing `left/total` or a check. A running ez create job SHALL show as a dashed "creating…" row with its stage after the repo's worktrees, become the new space's card with a "new" mark when done, and turn pink with "failed" for 10 s when it fails.

#### Scenario: Job finishes
- **WHEN** an ez job creating inbox-swipe finishes
- **THEN** the creating row is replaced by the inbox-swipe card with a green "new" mark until it is opened

### Requirement: Phone-made spaces are marked new
A space whose terminals carry a non-empty `herdr.fresh` label SHALL show the green "new" mark until it is opened on the phone or the label is cleared (the computer clears it when the space is first viewed there). The phone SHALL NOT write `herdr.fresh`.

#### Scenario: Viewed on the computer first
- **WHEN** a phone-made space is marked new and the person selects it on the computer
- **THEN** the phone drops the "new" mark too

### Requirement: Spaces waiting for the desktop are shown as pending
A live terminal labeled `herdr.space=<id>` whose space id is not in the layout yet SHALL show as a pending space card (name from `herdr.space.name`, else its folder) with a "waiting for the computer" note and its agents, nested under `herdr.space.parent` when that space is shown. A `herdr.tab` id not yet in its space SHALL show as a pending tab on the Space screen. Once the layout has the id, the pending card SHALL be replaced in place.

#### Scenario: Desktop closed
- **WHEN** the phone starts an agent in a new space while no desktop window is open
- **THEN** Spaces shows a pending card for it with the agent row, and tapping the row opens its terminal

### Requirement: Link tokens are tappable
A row token that has a link (a terminal's `herdr.link.*` / `ofir.link.*` labels, a space's `links` in space-meta) SHALL be tappable by itself and open the link; a PR `#N` SHALL open the PR sheet.

#### Scenario: Custom link
- **WHEN** a terminal has label `herdr.link.DR-12=https://tracker/DR-12` and its row shows token DR-12
- **THEN** tapping DR-12 opens that URL and does not open the terminal

### Requirement: Machine sections show connection state
Each machine SHALL have a sticky section header. While reconnecting, its last rows SHALL stay at reduced opacity under a banner with how old they are, and writing actions SHALL be disabled. An unreachable machine SHALL fold to its header with the reason and Retry. When the phone is offline, one banner SHALL say what time the shown state is from.

#### Scenario: Reconnecting
- **WHEN** devbox drops its connection
- **THEN** its rows dim under "devbox · reconnecting… showing what it had 40s ago" and its `+` buttons are disabled

### Requirement: The computer's focus is shown as information
When the layout document names the computer's active space or a tab's focused terminal, the phone SHALL mark that card's border and that agent row's fill. This SHALL NOT change what the phone selects.

#### Scenario: Focused agent
- **WHEN** the desktop focuses terminal t4
- **THEN** t4's row on the phone has the focused fill
