# mobile-web/web-panes Specification

## Purpose

Shows the web panes of a space on the phone, so pages that agents and tools open on the desktop (Markdown previews, conversations, dev servers) can be read away from the desk.

## Requirements

### Requirement: Spaces lists web panes
Spaces SHALL list each tab's web panes (`@web` blocks in the layout, with `props.url`) beside its terminals, on this computer and on machines reached through it. Each row SHALL show the page's host and port, or its file name for a `file://` page, and the machine for a space on another machine.

#### Scenario: mdp preview in a space
- **WHEN** a space's tab holds a terminal and an `@web` block with url `http://127.0.0.1:5174/d/notes`
- **THEN** Spaces shows the terminal and a web row labelled "127.0.0.1:5174" under that tab

#### Scenario: Layout changes
- **WHEN** a web pane is added or closed on the desktop
- **THEN** Spaces shows the change without a manual refresh

### Requirement: A web pane opens full screen
Tapping a web pane row SHALL open the page full screen inside the app, with Back, Reload and "Open in Safari". The page SHALL load from the host's web origin, never from the app's origin.

#### Scenario: Open an mdp preview
- **WHEN** the person taps the mdp row
- **THEN** the page loads in the app and shows the Markdown, and it updates live when the file changes on the computer

#### Scenario: Open in Safari
- **WHEN** the person taps "Open in Safari"
- **THEN** Safari opens the same page on the web origin with a fresh ticket

### Requirement: Pages the phone can't show say so
A `file://` page, or an http page on an address other than `localhost`, `127.0.0.1` or `::1` that isn't public `https://`, SHALL show "Open on your computer" with the URL instead of a broken page. A public `https://` page SHALL open directly, without the proxy.

#### Scenario: File page
- **WHEN** the person taps a web pane whose url is `file:///Users/me/report.html`
- **THEN** the app shows "Open on your computer" and the path

#### Scenario: Public page
- **WHEN** the web pane's url is `https://docs.example.com/guide`
- **THEN** the page opens directly in the app's web view

### Requirement: The web view needs a host
On a phone without a host service, and for spaces on hand-added machines, web pane rows that need the proxy (`localhost` pages) SHALL be shown but disabled, with "Needs the Herdr host on your computer". Rows that don't need it (public `https://`, `file://`, private addresses) keep their own handling. When the host says its web origin is unavailable, proxied rows SHALL be disabled with the host's reason.

#### Scenario: Hand-added machine
- **WHEN** a space on a hand-added machine has a web pane
- **THEN** its row is disabled with that note
