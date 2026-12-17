# Spec Delta

## Purpose

Makes a space that another client (the phone, through its host) created show up on the desktop right away, visibly marked as new until the person looks at it, without taking the desktop's selection or keyboard focus.

## ADDED Requirements

### Requirement: A phone-made space appears at once, marked new
A space adopted from a terminal labeled with a non-empty `herdr.fresh` SHALL be shown in the desktop sidebar as soon as it is adopted, with the sidebar's "new" mark (green border and "new" tag, as for an unseen ez checkout). A space SHALL be marked new while any of its terminals carries a non-empty `herdr.fresh`. The mark SHALL be shown by the desktop sidebar mod; the app core SHALL NOT read the label.

#### Scenario: Desktop running
- **WHEN** the host starts a kept terminal labeled with a new `herdr.space` id and `herdr.fresh=phone` while the desktop is open
- **THEN** within one terminal listing the space appears in the sidebar with the "new" mark

#### Scenario: Desktop closed
- **WHEN** the terminal was started while no desktop ran, and the desktop starts later
- **THEN** the space appears after the first listing at startup, with the "new" mark

#### Scenario: Terminal joins an existing space
- **WHEN** a terminal without `herdr.fresh` is adopted as a new tab of an existing space
- **THEN** that space gets no "new" mark

### Requirement: Showing a phone-made space never takes focus
Adopting and marking a phone-made space SHALL NOT change the desktop's selected space, any space's selected tab, or the pane with keyboard focus, in any window.

#### Scenario: Selection and focus unchanged
- **WHEN** the person works in space `s1`, tab 2, with focus in its left pane, and a phone-made space is adopted and marked new
- **THEN** `s1`, tab 2 and the left pane are still selected and focused, and typing continues there

### Requirement: The mark clears on first view
When a marked space becomes the selected space in any desktop window, the sidebar mod SHALL write `herdr.fresh` empty on every terminal of that space that carries it. Every window, every app home and the phone SHALL then stop marking the space new. The mark SHALL NOT come back for that space.

#### Scenario: First view
- **WHEN** the person selects the marked space in one window
- **THEN** its terminals' `herdr.fresh` labels become empty, and the "new" mark disappears in that window, in other windows and app homes on the same core, and on the phone

#### Scenario: Selected again later
- **WHEN** the person selects another space and then the formerly marked one again
- **THEN** no "new" mark is shown

### Requirement: The mark works on remote machines
A marked space on a remote machine SHALL be shown and cleared the same way. Clearing SHALL write the label on the remote terminal through the computer's core.

#### Scenario: Remote space from the phone
- **WHEN** the phone resumes a chat on machine `devbox` into a new space, and the desktop is open
- **THEN** the space `devbox/<id>` appears marked new without being selected, and selecting it clears `herdr.fresh` on `devbox`'s terminal

### Requirement: Clients mark only spaces they made
A client other than the desktop app SHALL set `herdr.fresh=<who>` only on terminals that make a new space (a newly minted `herdr.space` id), never on a terminal that joins an existing space, and the contract in `docs/labels.md` SHALL say so.

#### Scenario: Fork tab from the phone
- **WHEN** the host forks a chat into a new tab of an existing space
- **THEN** the fork's terminal has no `herdr.fresh`, and the space gets no "new" mark

### Requirement: Missing mod is harmless
Without a sidebar mod that shows the mark, a phone-made space SHALL still be adopted at once, unfocused, and unmarked; the label SHALL have no other effect.

#### Scenario: Stock desktop
- **WHEN** a desktop without the mod adopts a terminal labeled `herdr.fresh=phone`
- **THEN** the space appears unmarked, selection and focus unchanged, and nothing else differs
