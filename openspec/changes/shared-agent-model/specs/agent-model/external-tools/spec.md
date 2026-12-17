# agent-model/external-tools Specification

## Purpose

Declares ez (repos, workspaces, worktree sessions, background jobs) and fr (past conversation search) as dependencies of Herdr's agent features on the desktop and the phone, with one way to find them, check their versions, and behave well when they are missing.

## ADDED Requirements

### Requirement: Declared tools and minimum versions
Herdr SHALL declare `ez` (minimum 1.0.0) and `fr` (minimum 2.17.0) in one table in the package, and list them with what needs them in `defaults/AGENTS.md` and `mobile-web/README.md`. Raising a minimum SHALL be a change to that table only.

#### Scenario: Requirements are discoverable
- **WHEN** a person or agent reads `defaults/AGENTS.md`
- **THEN** it names ez and fr, their minimum versions, and the features each one enables

### Requirement: Detection per machine
A client SHALL find a tool on a given machine by running `<tool> --version` from the PATH, then from `~/.cargo/bin/<tool>`, and SHALL report one of: available (path and version), missing, too old (found version and minimum), or broken (runs but its version can't be read). The result SHALL be kept per machine and tool, never shared between machines.

#### Scenario: Installed under cargo only
- **WHEN** `ez` is not on the PATH of the mod's environment but `~/.cargo/bin/ez --version` prints `ez 1.0.0`
- **THEN** detection reports ez available at `~/.cargo/bin/ez`, version 1.0.0

#### Scenario: Remote machine without fr
- **WHEN** fr is installed on the computer but not on machine `vps`
- **THEN** fr is available for the computer and missing for `vps`

#### Scenario: Cargo install on a remote machine
- **WHEN** fr is only at `~/.cargo/bin/fr` on machine `vps`, whose home is `/home/me`
- **THEN** detection for `vps` reports fr available at `/home/me/.cargo/bin/fr`, found through `vps`'s core, not this computer's home

#### Scenario: Old version
- **WHEN** `fr --version` prints `fr 2.9.0`
- **THEN** detection reports fr too old, found 2.9.0, minimum 2.17.0

### Requirement: Graceful absence
When a tool is missing, too old or broken on a machine, the features that need it SHALL be hidden or disabled there with one short hint naming the tool and what to do (install, or update to the minimum), and every other feature SHALL keep working. A client SHALL show that hint at most once per session as a notice, not on every attempt.

#### Scenario: No ez
- **WHEN** ez is missing on the computer
- **THEN** the project list and worktree creation say "needs ez" with an install hint, and spaces, agents, PRs and past chats still work

#### Scenario: No fr
- **WHEN** fr is missing
- **THEN** past-chat search is unavailable with an install hint, and search among open agents still works

#### Scenario: fr missing on one machine of several
- **WHEN** fr is available on the computer and missing on machine `vps`
- **THEN** past-chat search still covers the computer, leaves `vps` out, and says once that fr is not installed on `vps`

### Requirement: Re-detection
A client SHALL detect again when a call to a tool it believed available fails to start, and SHALL retry detection of a missing tool no more often than once every 5 minutes, so installing a tool takes effect without restarting the app.

#### Scenario: Installed while running
- **WHEN** ez was missing and the person installs it
- **THEN** within 5 minutes the ez features appear without a restart

### Requirement: Tool output is parsed defensively
Parsers of ez and fr output SHALL ignore unknown fields and lines that are not valid JSON, and SHALL return an empty result plus an error text, never throw, when the output can't be read.

#### Scenario: Extra field from a newer ez
- **WHEN** `ez repo list --json` returns repos with a field the parser doesn't know
- **THEN** the repos are listed as before

#### Scenario: Garbage output
- **WHEN** `fr --json` prints a non-JSON error line
- **THEN** the search shows no results and the error text, and the client does not crash
