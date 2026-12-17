# Spec Delta

## Purpose

Keeps the shared pull-request doc fresh while no desktop window is polling GitHub. The phone reads PR data from that doc over its own core connection, so it sees fresh PRs even when the desktop app is closed.

## ADDED Requirements

### Requirement: The phone reads PR data from the shared doc
PR data for the phone SHALL be the `herdr.pull-requests` doc as shared-agent-model names it, read directly by the phone with `doc.get` and doc events. The host SHALL add no PR endpoint that copies the doc.

#### Scenario: Desktop polling
- **WHEN** a desktop window holds the lease and polls
- **THEN** the host does not poll, and the phone shows what that window wrote

### Requirement: The host polls only when the desktop has stopped
The host SHALL poll GitHub only when the doc's lease is held by no one, or has been expired for at least one more lease period. It SHALL take the lease under its own owner id, `host-<machine name>`, renew it while it polls, and write the doc as the desktop poller writes it. A desktop window SHALL be able to take the lease back once the host's lease expires.

#### Scenario: Desktop closed
- **WHEN** the desktop app quits and its lease has been expired for one more lease period
- **THEN** the host takes the lease and the doc's `polled_at` keeps advancing

#### Scenario: Desktop reopens
- **WHEN** a desktop window starts while the host holds a live lease
- **THEN** the window reads the doc and does not poll; there is never more than one poller

### Requirement: The host polls the repos the doc already has
The host's poller SHALL be the shared model's poller cycle. It SHALL poll the repos already present in the doc, with the desktop poller's default settings (the doc records no settings; a settings field added later SHALL be read when present). It SHALL never discover new repos on its own.

#### Scenario: No doc yet
- **WHEN** the doc does not exist
- **THEN** the host does not poll, and says so in `status` (`prPoller: "no repos yet"`)

### Requirement: The host does not poll without gh
When gh is missing or not logged in, the host SHALL not take the lease. It SHALL report the reason in `status` and in the snapshot's tool availability.

#### Scenario: gh not logged in
- **WHEN** `gh` exists but its token is missing
- **THEN** the host leaves the lease alone and `status` shows `prPoller: "gh is not logged in"`

### Requirement: Polling respects the rate budget
The host's poller SHALL use the shared model's interval, budget and backoff rules. It SHALL keep the doc under the core's 1 MiB limit by the shared model's fitting rule.

#### Scenario: Low rate budget
- **WHEN** GitHub reports fewer remaining points than the shared low-budget mark
- **THEN** the next poll waits until the budget refills, as the desktop poller does
