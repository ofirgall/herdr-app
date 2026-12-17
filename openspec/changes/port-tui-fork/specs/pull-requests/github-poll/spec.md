## Purpose

The pull requests mod polls GitHub through `gh` for the repositories of open spaces and publishes the result in a core document shared by all windows (fork commits #40, #46, #48).

## ADDED Requirements

### Requirement: Repositories come from spaces
The poller SHALL derive the GitHub repositories to poll from the git remotes of the folders of `herdr.spaces()`, deduplicated.

#### Scenario: Two worktrees of one repo
- **WHEN** two spaces are worktrees of `o/r`
- **THEN** `o/r` is polled once

### Requirement: Polling through gh
The poller SHALL query open pull requests, reviews, CI checks, unresolved threads, mergeability, merge queue state and recently merged pull requests with `herdr.exec("gh", ["api", "graphql", ...])`, with a timeout. A missing or unauthenticated `gh` SHALL disable polling and show a single notice.

#### Scenario: gh missing
- **WHEN** `gh` is not on PATH
- **THEN** the section shows "gh not available" and no poll is retried until the mod reloads

### Requirement: Single poller writes the document
Only one window SHALL poll at a time, holding a lease in the core document `ofir.pull-requests`; it SHALL write the poll result there with a timestamp. Other windows SHALL read the document and take over when the lease expires.

#### Scenario: Two windows
- **WHEN** two windows run the mod
- **THEN** only one issues `gh` calls and both show the same data

### Requirement: Rate limit budgeting
The poll interval SHALL adapt to the remaining GitHub GraphQL budget reported by the response, keeping a reserve so polling never exhausts the limit, and SHALL back off after errors.

#### Scenario: Low budget
- **WHEN** remaining points fall under the reserve
- **THEN** the next poll waits until the reset time

### Requirement: Document is the public API
The `ofir.pull-requests` document SHALL replace the TUI's `pull_request.list` method and `pull_requests.updated` event: clients read it with `doc.get` and follow changes through document events.

#### Scenario: Agent reads PRs
- **WHEN** a script runs `doc.get` for `ofir.pull-requests` over `hc connect`
- **THEN** it receives the latest poll per repository
