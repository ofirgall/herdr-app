# Spec Delta

## Purpose

Shows what selecting or hovering a space, tab, group or machine shows on the desktop: the Space screen with every tab and pane, and the space, tab, group and machine sheets with their facts and actions.

## ADDED Requirements

### Requirement: The Space screen lists every tab and pane
The Space screen SHALL show the space's name, its branch with `↑N ↓N` and machine, the PR strip when the branch has a PR, and one block per tab in order: number, name, review progress, a bell when watched, "N of M panes hidden" when panes are minimized, "zoomed" when zoomed, and a "shown on <machine>" dot on the computer's active tab. Under each tab: terminals (mark, program, title, status or "ended", address) and web panes.

#### Scenario: Hidden panes are still listed
- **WHEN** a tab has 3 panes and 1 is minimized on the computer
- **THEN** the tab line says "1 of 3 panes hidden" and the minimized pane is still listed, dimmed, and can be opened

#### Scenario: Space closed while open
- **WHEN** the space is closed on the computer while its Space screen is open
- **THEN** the screen says "This space was closed on mbp" with Back

### Requirement: The space sheet carries the space hover card
The space sheet SHALL show: a worktree icon or the initial, the name (tap copies), "worktree of X" and the group; one pill per status with its count and "watching N commands"; while folded, up to 6 agents then "+N more"; the PR box; tabs without an agent (up to 6, "+N more"); links; branch with `↑N ↓N`, folder and machine (tap copies).

#### Scenario: Folded card
- **WHEN** the person long-presses a folded space with 8 agents
- **THEN** the sheet lists 6 agents and "+2 more"

### Requirement: Space sheet actions
The space sheet SHALL offer New agent (primary; "New tab" when the machine has no default agent), New worktree and Open worktree (git repos only), Arrange on this phone, Minimize on this phone / Restore, and Move to group (phone groups and computer groups as seen on the phone). Rename, Close and Remove worktree SHALL be offered only when the paired host reports it can carry them out, labelled as acting on the computer, with Close confirming "Close X on mbp? Its N terminals are stopped."

#### Scenario: Move to group is phone-only
- **WHEN** the person picks group work from "Move to group" in the space sheet
- **THEN** the space shows in group work on the phone and the computer's space-meta is unchanged

### Requirement: The tab sheet
Long-pressing a tab heading on the Space screen SHALL open a tab sheet with its number and name, "N panes", "pane zoomed" or "group zoomed", and "minimized: a, b". It SHALL offer New tab here, and, when the host reports it can, Rename, Close, and Let Herdr name this tab again (only for a hand-named tab).

#### Scenario: Zoomed tab
- **WHEN** a tab's layout has a zoomed pane
- **THEN** the tab sheet shows "pane zoomed"

### Requirement: The group sheet
Long-pressing a group header SHALL open a group sheet with the name, machine, "N spaces · N agents", status pills and a phone mark for a phone-only group. It SHALL offer New space in the group, Fold/Unfold, Move up/down, New group, Rename, Minimize/Restore and Delete, all acting on the phone only. On Ungrouped only New group SHALL be offered. Naming SHALL use a sheet with "group name" and the error "Type a name.".

#### Scenario: Delete
- **WHEN** the person deletes group work (3 spaces) and confirms "Delete group work? Its 3 spaces go to Ungrouped. Nothing is closed."
- **THEN** on the phone the 3 spaces show under Ungrouped and nothing changes on the computer

#### Scenario: Empty name
- **WHEN** the person taps OK in the New group sheet with an empty name
- **THEN** "Type a name." shows and no group is made

### Requirement: The machine sheet
Long-pressing a machine header SHALL open a sheet with the name, "This computer" or "through <host>", connection state and core version, and "N spaces · N agents · N blocked", offering New space there, Fold/Unfold, Retry when not connected, and Open in Machines.

#### Scenario: Retry
- **WHEN** devbox is unreachable and the person taps Retry in its sheet
- **THEN** the app tries to connect to devbox now
