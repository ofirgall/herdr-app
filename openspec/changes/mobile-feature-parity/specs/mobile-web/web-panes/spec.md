# Spec Delta

## MODIFIED Requirements

### Requirement: Spaces lists web panes
The Space screen SHALL list each tab's web panes (`@web` blocks in the layout, with `props.url`) beside its terminals, on this computer and on machines reached through it, and the space sheet's Tabs block SHALL include them. Each row SHALL show the page's host and port, or its file name for a `file://` page, and the machine for a space on another machine.

#### Scenario: mdp preview in a space
- **WHEN** a space's tab holds a terminal and an `@web` block with url `http://127.0.0.1:5174/d/notes`
- **THEN** the Space screen shows the terminal and a web row labelled "127.0.0.1:5174" under that tab

#### Scenario: Layout changes
- **WHEN** a web pane is added or closed on the desktop
- **THEN** the Space screen shows the change without a manual refresh
