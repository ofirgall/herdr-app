# Spec Delta

## ADDED Requirements

### Requirement: Command-finished pushes
When a local terminal gets a new `notify.done` value, the host SHALL push "Command finished" to devices that have `commandDone` on. A value is new when its sequence differs from the last one pushed for that terminal. The title SHALL be the notify model's `<space>|<tab>`. The body SHALL be `<command> finished (exit <code>)`. Tapping the push SHALL open that terminal.

#### Scenario: Watched test run ends
- **WHEN** a watched terminal in space herdr-app, tab 3 finishes `just test` with exit 0
- **THEN** devices with `commandDone` on get "herdr-app|3" / "just test finished (exit 0)", which opens that terminal

#### Scenario: Desktop clears the label
- **WHEN** the desktop's notify mod clears `notify.done` right after it was set
- **THEN** the host still pushes once, because it saw the label being set

#### Scenario: Host restart
- **WHEN** the host restarts while a terminal still carries a `notify.done` it already pushed
- **THEN** no second push goes out

### Requirement: Worktree-ready and worktree-failed pushes
When an ez create job finishes after the host first looked at ez's jobs, the host SHALL push to devices that have `ezJobs` on:
- a finished job: "<name> is ready" / "Its space is open on <machine>." When the host made the create, tapping opens that space's Space screen (`#/space/<machine>/<space>`); otherwise it opens Spaces.
- a failed job: "Couldn't create <name>" / ez's error, else "The ez job failed." Tapping opens the Inbox, which lists the failed job.

#### Scenario: Job failed
- **WHEN** the create job for `inbox-swipe` fails with "branch exists"
- **THEN** devices with `ezJobs` on get "Couldn't create inbox-swipe" / "branch exists"

#### Scenario: Old jobs
- **WHEN** the host starts while ez already lists finished jobs
- **THEN** none of them is pushed

### Requirement: New push kinds follow the existing push rules
The new kinds SHALL follow every existing push rule:
- the device's hide-text choice blanks the body, and the title names only the kind;
- one push per event, with a tag of `cmd/<machine>/<address>/<seq>` or `ez/<job id>`, so a push never repeats;
- the wait while someone uses the computer;
- the app badge count is unchanged.

#### Scenario: Hide text on
- **WHEN** a device has hide-text on and a watched command finishes
- **THEN** its push says "A command finished" with an empty body

### Requirement: Device preferences for the new kinds
The push preferences SHALL gain `commandDone` and `ezJobs`, both on by default. Devices whose stored preferences lack them SHALL be treated as having them on. `PUT` of the preferences SHALL accept them alongside the existing ones.

#### Scenario: Existing device
- **WHEN** a device paired before this change asks for its preferences
- **THEN** the answer includes `commandDone: true` and `ezJobs: true`
