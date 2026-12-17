# agent-model/shared-package Specification

## Purpose

One package of pure logic about agents, spaces and their shared data, used unchanged by the desktop mods, the phone app and the phone app's host, so every client derives the same information from the same data.

## ADDED Requirements

### Requirement: One package, one source
The agent model SHALL live in herdr-app as the package `@herdr/agent-model` at `shared/agent-model/`. Every client that shows or changes agent, space, PR, lineage, ez or fr information covered by the package SHALL use the package's code for it, not a copy edited by hand or a port to another language.

#### Scenario: Phone groups match the desktop
- **WHEN** the same `herdr.space-meta` value and space list are given to the desktop sidebar and to the phone app
- **THEN** both compute the same groups, in the same order, with the same spaces in each

#### Scenario: A fix reaches every client
- **WHEN** a parser in the package is fixed
- **THEN** the desktop mods, the PWA and the host get the fix from that one change once their copy or dependency is refreshed

### Requirement: Modules run anywhere
Every module SHALL be a plain JavaScript ES module that runs unchanged in the desktop mod runtime (QuickJS), in browsers and in Node. A module SHALL import only other modules of the package, by relative path, and never `herdr`, `gpui-kit`, `fs`, Node or DOM APIs. Anything that runs a program, reads a file, waits or reads the clock SHALL be passed in by the caller.

#### Scenario: Loaded by a mod
- **WHEN** a desktop mod imports any module of its vendored copy
- **THEN** it loads without a module resolution error and without touching the app or the system at import time

#### Scenario: Injected exec
- **WHEN** a caller builds an ez project list with a fake `exec` that returns fixed output
- **THEN** the result is computed from that output alone and no process is started

### Requirement: Module list
The package SHALL provide at least these modules, each owning the concern design.md D5 gives it: `docs`, `hc-doc`, `space-meta`, `space-tree`, `links`, `status`, `notify`, `lineage`, `peek`, `subagents`, `shells`, `reader`, `timing`, `pull-requests`, `pr-peek`, `pr-poller`, `github`, `pr-budget`, `ez`, `new-space`, `worktrees`, `adoption`, `fr`, `resume`, `fork`, `tools`.

#### Scenario: Host polls and places terminals with package code
- **WHEN** the phone's host polls GitHub as a fallback or starts a terminal for the desktop to adopt
- **THEN** it uses `pr-poller` for the poll cycle and `adoption` for the label names and new ids, not its own copies

#### Scenario: Importing by name
- **WHEN** a client imports `@herdr/agent-model/space-meta.js` (PWA, host) or `./agent-model/space-meta.js` (desktop mod)
- **THEN** it gets the same exports in both places

### Requirement: Types for TypeScript clients
The package SHALL ship TypeScript declarations for every module, generated from its JSDoc, and its checks SHALL fail when the declarations are out of date with the source.

#### Scenario: Typed import in the PWA
- **WHEN** the PWA calls a package function with an argument of the wrong type
- **THEN** `tsc --noEmit` in `mobile-web/app` reports the error

#### Scenario: Stale declarations
- **WHEN** a module's exported function gains a parameter and the declarations are not regenerated
- **THEN** the package's check fails

### Requirement: Desktop mods use a vendored copy
A desktop mod SHALL use the package through a copy at `<mod>/agent-model/` made by the package's vendor command, because mods can import only files inside their own folder. The copy SHALL carry a manifest of the package version and each file's hash, and the check command SHALL fail when any file differs from the manifest.

#### Scenario: Vendoring into a mod
- **WHEN** the vendor command is run for a mod folder
- **THEN** the folder gets `agent-model/` with every module and the manifest, and files of the mod outside that folder are left untouched

#### Scenario: Edited copy
- **WHEN** a file in a mod's `agent-model/` is edited by hand
- **THEN** the check command for that mod fails and names the file

### Requirement: Web clients use a package dependency
`mobile-web/app` and `mobile-web/host` SHALL depend on the package through a local file dependency, so their builds, tests and type checks use the package source in the same checkout, with no copy.

#### Scenario: Clean install
- **WHEN** `npm ci` runs in `mobile-web/app` and `mobile-web/host`
- **THEN** `@herdr/agent-model` resolves to `shared/agent-model/` and the app build, the host start and both test suites succeed

### Requirement: Tested where it lives
Every module SHALL have tests in the package, and the package tests SHALL run in CI with the other herdr-app tests. Tests that existed for the moved code in the dotfiles mods SHALL move with it.

#### Scenario: CI
- **WHEN** a change breaks a package module
- **THEN** CI for herdr-app fails on the package tests

### Requirement: Compatible changes
A change to an exported function SHALL keep existing call sites working (new parameters optional, new result fields added, none removed) unless the package's major version is raised; the package version SHALL follow semver and the vendored manifest SHALL record it.

#### Scenario: Older vendored copy
- **WHEN** a mod still carries a copy of an older minor version
- **THEN** it keeps working against data written by clients using the newer version
