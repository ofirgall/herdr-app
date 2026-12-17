# Spec Delta

## Purpose

Lets a person arrange the Spaces tree for the phone (order, groups, pins, minimize) without ever changing the computer's sidebar: the phone stores a list of changes applied on top of the computer's layout, and can drop them with "Reset to PC layout".

## ADDED Requirements

### Requirement: The phone tree is the PC layout plus phone changes
The Spaces tree SHALL be computed from the computer's layout and space-meta (order, groups, nesting, minimized) with the phone's stored changes applied on top. The phone SHALL store changes, not a copy of the tree.

#### Scenario: Computer adds a space
- **WHEN** the phone moved dotfiles to the top and the computer then adds space notes
- **THEN** dotfiles stays at the top on the phone and notes appears where the computer put it relative to its neighbors

### Requirement: Phone-only changes cover order, groups, pins and minimize
A person SHALL be able to, on the phone only: reorder spaces within a machine and groups within a machine; move a space (with its worktrees) to another group or to Ungrouped; create, rename and delete phone groups; rename or delete a computer group as seen on the phone; minimize and restore a space or group; pin a space into a "Pinned on this phone" section. Folding SHALL be kept on the phone but SHALL NOT count as a change.

#### Scenario: Delete a computer group on the phone
- **WHEN** the person deletes computer group work on the phone
- **THEN** its spaces show under Ungrouped on the phone, and the computer still has group work

#### Scenario: Worktree moves with its root
- **WHEN** the person moves herdr-app to group later
- **THEN** its worktree spaces move with it

### Requirement: Changes are kept per machine on the device
Changes SHALL be stored on the device, per stored machine (and per machine reached through it), and SHALL survive an app restart. Forgetting a machine SHALL delete its changes.

#### Scenario: Restart
- **WHEN** the person pins a space and restarts the app
- **THEN** the space is still pinned on the phone

### Requirement: Changes whose target is gone are dropped
When a change names a space or group that the computer's layout no longer has, the change SHALL be dropped silently. It SHALL be dropped only while the machine is connected and its documents were read, never because a document was briefly unreadable.

#### Scenario: Space closed on the computer
- **WHEN** a pinned space is closed on the computer
- **THEN** the pin disappears and is not counted as a change

#### Scenario: Reconnecting
- **WHEN** the machine is reconnecting and its layout is unavailable
- **THEN** no stored change is dropped

### Requirement: The Arrange screen edits phone changes
Arrange SHALL show one line per machine, group and space with a grip; dragging by the grip SHALL reorder or regroup within a machine; a pin and a minimize toggle SHALL be on each space line; "New group on this phone" SHALL add a group. A banner SHALL say once that changes stay on this phone. Arrange is reached from the Spaces menu, from a sheet's "Arrange on this phone", and from the phone-layout pill.

#### Scenario: Drag to a group
- **WHEN** the person drags dotfiles onto group work in Arrange and taps Done
- **THEN** dotfiles shows in group work on the phone's Spaces tree

### Requirement: Differences are shown only by a pill and phone marks
When the phone's changes differ from the computer's layout, Spaces SHALL show a "Phone layout · Reset" pill; phone-only groups and "+N more" rows that include phone-minimized items SHALL carry a phone mark. Nothing else in the tree SHALL mark phone changes.

#### Scenario: No changes
- **WHEN** the phone has no stored changes for any machine
- **THEN** Spaces shows no pill and no phone marks

### Requirement: Reset to PC layout
"Reset to PC layout" SHALL list every change in words ("dotfiles: back to Ungrouped", "herdr-core: unpinned"), each with its own Undo, and Reset all SHALL drop every change for that machine after confirmation. It SHALL be offered from the pill, the Spaces menu, Arrange and Settings with the number of changes.

#### Scenario: Reset all
- **WHEN** the person confirms Reset all with 3 changes stored
- **THEN** the phone's tree equals the computer's layout and the pill is gone

#### Scenario: Undo one
- **WHEN** the person taps Undo on "herdr-core: unpinned"
- **THEN** only that change is removed and the other two stay
