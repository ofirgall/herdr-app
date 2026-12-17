# Spec Delta

## Purpose

Lets the person start new work from the phone as the desktop's new-space dialog and ez-worktree mod do: a new space in a project (optionally on a new branch through ez), and new, open and remove worktree flows. What the phone creates appears on the computer because the desktop adopts it.

## ADDED Requirements

### Requirement: The New sheet lists ways to start
Tapping `+` in the tab bar SHALL open a sheet with New space (primary), New agent in an open space, Resume a past chat, New worktree of…, Open an existing worktree…, and Add a machine. Items that need the host SHALL be absent without one.

#### Scenario: Without host
- **WHEN** the phone is not paired with a host
- **THEN** the sheet offers New agent in an open space and Add a machine only

### Requirement: Step 1 chooses what to run
New space step 1 SHALL show tiles in the desktop's order: the default (named after the computer's `on_new_space` command, tagged "default"), Terminal, then each other installed agent on the chosen machine, with an optional first-message field. If installed agents cannot be checked it SHALL say "Could not check installed agents." and still offer Terminal.

#### Scenario: Check fails
- **WHEN** the installed-agent check fails
- **THEN** step 1 says "Could not check installed agents." and offers Terminal

### Requirement: The first message is disabled where it cannot apply
The first-message field SHALL be disabled for Terminal with "A terminal takes no first message: it's a plain shell." and for a command-line default with "AI runs a command line, which can't take a first message. Pick an agent to give it one.".

#### Scenario: Terminal chosen
- **WHEN** the person picks Terminal
- **THEN** the first-message field is disabled with the terminal reason

### Requirement: Step 2 chooses where
Step 2 SHALL show machine chips (a disconnected one dimmed, saying "<name> is not connected" with Open Machines) and project cards in the desktop's order: "here", ez repos most recent first ("open" when a space is inside), folders of open and recent spaces ez does not know, home when ez lists nothing. Searching SHALL add unregistered projects ("not opened yet") and a typed existing path ("use this folder"). Each card's Start ▸ creates at once.

#### Scenario: Paste a path
- **WHEN** the person types `~/code/scratch` and that folder exists on the machine
- **THEN** the first card is that folder tagged "use this folder"

#### Scenario: ez missing
- **WHEN** ez is not installed on the machine
- **THEN** step 2 says "ez is not installed here: showing open and recent spaces." and lists those

### Requirement: Step 3 chooses branch and options
Step 3 SHALL be skipped when the folder is not in git. It SHALL offer "Work on a new branch" with a branch field prefilled `wip-MMDD` "from <base>", up to 10 recent branches as chips marked "open", "has a folder" or "on origin", and More options: space name and first tab name. There SHALL be no background or foreground choice (see Create). Branch names SHALL be validated with the desktop's messages.

#### Scenario: Invalid branch
- **WHEN** the person types "x y" as branch
- **THEN** "'x y' is not a valid branch name: no spaces." shows and Create is disabled

### Requirement: Create makes the space and the computer shows it
Create SHALL ask the host to make the space (through ez for a new branch). Without a branch, the phone SHALL open the new space's first terminal. With an ez branch it SHALL toast "Creating <name> · Its space opens when the worktree is ready.", go to Spaces scrolled to the creating row, and open nothing. Errors SHALL show in a red bar with the desktop's six messages, keeping every choice. The new space SHALL appear on the computer.

#### Scenario: Branch through ez
- **WHEN** the person creates herdr-app on new branch inbox-swipe
- **THEN** the toast shows, Spaces shows a creating row for inbox-swipe, and when ez finishes the space is on the phone and the computer

#### Scenario: Started from a group
- **WHEN** the flow was opened from group work's `+`
- **THEN** the new space shows in group work on the phone only

### Requirement: The computer shows phone-made spaces without losing focus
A space created from the phone SHALL appear on the computer at once, marked new until it is viewed there, without changing the computer's selected space, tab or keyboard focus.

#### Scenario: The computer is in use
- **WHEN** the person creates a space from the phone while someone types on the computer
- **THEN** the space appears on the computer marked new, and the computer's selected space, tab and keyboard focus do not change

### Requirement: New worktree
New worktree (space sheet, PR sheet's Create workspace, New sheet) SHALL show "New worktree of <repo>", the desktop's explanation (ez or git wording), a branch field and Create. A branch that already has a checkout SHALL open its space instead and say so. Errors SHALL be "Type a branch name." or ez's or git's last error line. Success SHALL show the creating row. A worktree made from a space's sheet SHALL ask the computer to nest it under that space.

#### Scenario: Worktree from a space
- **WHEN** the person makes worktree fix-b from space herdr-app's sheet
- **THEN** once the computer adopts it, fix-b is nested under herdr-app on the computer and on the phone

#### Scenario: Branch already checked out
- **WHEN** the person asks for a worktree of a branch that has a space open
- **THEN** the phone opens that space and says it already exists

### Requirement: Open worktree
Open worktree SHALL list the repo's checkouts with a filter: branch (or "detached"), "main checkout", "open" when a space shows it else last-commit age, and the `~` path. Tapping SHALL go to the space that shows it, or ask the host to make a space on it. Empty and non-git states SHALL say "No matching worktrees." and "… is not in a git repository.".

#### Scenario: Open a closed checkout
- **WHEN** the person taps a checkout no space shows
- **THEN** a space is made on it and appears on the phone and the computer

### Requirement: Remove worktree
Remove worktree SHALL be offered only when the paired host reports it can remove worktrees. It SHALL show a confirm sheet with the desktop's sentence and warnings (uncommitted changes, unpushed submodule commits); with warnings the button SHALL be hold-to-confirm for 0.8 s. Blocking states (main checkout, locked, child sessions, changed since opened, terminals not stopped) SHALL replace the button with the reason and, where the desktop has one, Remove anyway or Check again.

#### Scenario: Uncommitted changes
- **WHEN** the worktree has uncommitted changes
- **THEN** a pink warning shows and Remove needs a 0.8 s hold

#### Scenario: Host cannot remove
- **WHEN** the host does not report worktree removal
- **THEN** no Remove worktree item is offered anywhere

#### Scenario: Main checkout
- **WHEN** the person tries to remove the main checkout
- **THEN** the sheet says "This is the repository's main checkout, not a worktree." and offers no Remove
