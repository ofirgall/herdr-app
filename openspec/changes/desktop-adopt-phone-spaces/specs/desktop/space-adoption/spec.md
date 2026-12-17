# Spec Delta

## Purpose

Lets clients other than the desktop app (the phone's host service, scripts, agents) start terminals on a computer that show up in the desktop app's spaces and tabs, without those clients ever writing the app's layout document.

## ADDED Requirements

### Requirement: Labeled terminals are placed by the desktop
The desktop app SHALL show every live core terminal labeled `herdr.space=<space id>` that no pane shows, in that space. With `herdr.tab=<tab id>` it goes in that tab. It SHALL do this without any client writing the `herdr-app` layout document for it. The app writes the document itself.

#### Scenario: A phone-started agent appears on an open desktop
- **WHEN** the host runs a kept terminal labeled `herdr.space=s1`, `herdr.tab=t1`, and the desktop shows space `s1`
- **THEN** within one terminal listing the desktop shows it in tab `t1` of space `s1`, and the layout document is written only by the desktop

#### Scenario: Ids are local to the terminal's machine
- **WHEN** a terminal on machine `mac` is labeled `herdr.space=s1`
- **THEN** the desktop places it in the space the app shows as `mac/s1`, and never in a local space `s1`

### Requirement: Unknown ids create a space or tab
A `herdr.space` id that machine's layout doesn't have SHALL become a new space with that exact id. Its folder SHALL be where the terminal is. A `herdr.tab` id the space doesn't have SHALL become a new tab with that exact id, added unselected. Adoption SHALL NOT change which space is shown, which tab any space has selected, or which pane has keyboard focus.

#### Scenario: A new space from the phone
- **WHEN** a live terminal is labeled `herdr.space=phone-7k2` and no space `phone-7k2` exists
- **THEN** a space `phone-7k2` exists with that terminal as its only pane, and the space shown before is still shown

#### Scenario: Typing on the desktop while the phone makes a space
- **WHEN** the person is typing in a focused pane of space `s1` and a phone-made terminal with a new space id is adopted
- **THEN** `s1` stays shown with the same tab selected, the keystrokes keep going to the same pane, and the new space is only added to the list

#### Scenario: A fork opens as a tab, not a split
- **WHEN** a live terminal is labeled `herdr.space=<an existing space>`, `herdr.tab=<an id no tab has>`
- **THEN** that space gains one new tab holding only that terminal, its selected tab is unchanged, and no existing tab is split

#### Scenario: An existing tab id means a split
- **WHEN** a live terminal is labeled with an existing space and an existing tab id
- **THEN** the terminal is added to that tab as a split beside its last pane

### Requirement: Initial names on creation only
When adoption creates a space, it SHALL name it from a non-empty `herdr.space.name` label. When adoption creates a tab, it SHALL name it from a non-empty `herdr.tab.name` label. Without the label, the space or tab SHALL stay unnamed and use the app's default names. Adoption SHALL NOT rename a space or tab that already exists.

#### Scenario: A named fork tab
- **WHEN** a terminal labeled `herdr.tab=f1`, `herdr.tab.name=auth ⑂` is adopted into an existing space with no tab `f1`
- **THEN** the new tab is named `auth ⑂`

#### Scenario: A later terminal never renames
- **WHEN** a second terminal labeled with the same space id and a different `herdr.space.name` is adopted after the space exists, or after the user renamed it
- **THEN** the space keeps its current name

#### Scenario: An unnamed worktree space follows its checkout
- **WHEN** a terminal in an ez worktree folder is adopted into a new space without `herdr.space.name`
- **THEN** the space is unnamed (`named: false`) and is called after its repo or folder, as spaces nobody named are

### Requirement: Adoption is the same on every screen
Adopting a terminal SHALL produce the same layout document on every desktop window and app home that shares the core, names included. Ids and names come only from the terminal's address and labels. A terminal SHALL end up in one pane, even when several screens adopt it at once.

#### Scenario: Two app homes on one core
- **WHEN** two desktop app homes connected to the same core both see a new labeled terminal
- **THEN** after both write, the layout document holds exactly one pane for it, in one space, with one name

#### Scenario: Same result for local and remote ids
- **WHEN** the same labels are adopted once on this machine and once on a remote machine
- **THEN** both documents match, apart from the machine prefix

### Requirement: Adoption waits for the desktop
A labeled terminal started while no desktop was running, or while its machine's layout was unavailable, SHALL be adopted the first time a desktop has that machine's layout available and sees the terminal still live.

#### Scenario: Desktop closed at creation
- **WHEN** the host starts a labeled kept terminal while the desktop app is closed, and the desktop is opened later
- **THEN** the terminal appears in its space right after the first listing at startup

#### Scenario: Remote machine reconnects
- **WHEN** a labeled terminal was started on machine `mac` while the desktop had no connection to `mac`
- **THEN** it is adopted once `mac`'s layout becomes available

### Requirement: What is never adopted
The desktop SHALL NOT adopt:
- a terminal that is no longer live;
- a terminal whose labels changed since it was listed;
- a terminal on a temporary machine;
- a terminal without a non-empty `herdr.space` label.

Parking a terminal SHALL clear its `herdr.space`, `herdr.tab`, `herdr.space.name` and `herdr.tab.name` labels, so the desktop doesn't adopt it again.

#### Scenario: The agent ended before the desktop started
- **WHEN** a labeled terminal has finished by the time the desktop starts
- **THEN** no pane, tab or space is created for it

#### Scenario: Parked stays out
- **WHEN** the user parks an adopted terminal
- **THEN** the terminal keeps running, its adoption labels are cleared, and it is not placed again

### Requirement: Adoption runs nothing
Adopting a terminal SHALL NOT start any other terminal. It SHALL NOT run `on_new_space`, even when adoption creates the space.

#### Scenario: on_new_space is set
- **WHEN** `on_new_space` is `"claude"` and adoption creates a space for a phone-started agent
- **THEN** the space holds only that agent's terminal

### Requirement: The contract for other clients
The app SHALL document the following rules for clients other than the desktop app, in `docs/labels.md` and `defaults/AGENTS.md`:
- start the terminal kept;
- use fresh, unique ids for new spaces and tabs;
- never reuse a tab id unless a split is meant;
- never set `herdr.placed`;
- never write the layout document.

A terminal with `herdr.placed=1` that no window shows SHALL wait for a while before it is adopted.

#### Scenario: A client sets herdr.placed by mistake
- **WHEN** a labeled terminal also carries `herdr.placed=1` and no window shows it
- **THEN** it is still adopted once the grace period has passed
