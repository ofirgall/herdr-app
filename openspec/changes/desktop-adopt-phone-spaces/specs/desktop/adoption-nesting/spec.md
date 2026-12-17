# Spec Delta

## Purpose

Lets a client that can't write `herdr.space-meta` (the phone) ask for a newly adopted space, such as a worktree made from a space, to hang under a parent space in the desktop's space tree.

## ADDED Requirements

### Requirement: A parent request nests a new space once
When a space's first terminal carries `herdr.space.parent=<space id>` and `herdr.space-meta` has no entry for that space, the desktop mod that owns nesting SHALL record `spaces[<space id>].parent` in `herdr.space-meta`, along with its worktree `folder` when the terminal is in a linked worktree. The parent id is local to the terminal's machine.

#### Scenario: A worktree made from a space on the phone
- **WHEN** the phone makes an ez worktree from space `s1`, and its terminal labeled `herdr.space=w9`, `herdr.space.parent=s1` is adopted
- **THEN** `herdr.space-meta` gets `spaces.w9.parent = "s1"`, and the desktop tree shows `w9` under `s1`

### Requirement: The user's nesting wins
The mod SHALL apply a parent request only while the space has no `herdr.space-meta` entry. Once the space has an entry, the request SHALL NOT change it, whether the entry came from this request, from a user drag (`root: true` or another parent), or from a worktree move.

#### Scenario: Un-nested by the user
- **WHEN** the user drags `w9` out of its nesting (`root: true`) and the desktop restarts with the terminal still labeled `herdr.space.parent=s1`
- **THEN** `w9` stays at the top

#### Scenario: Two screens apply the same request
- **WHEN** two app homes apply the request at the same time
- **THEN** `herdr.space-meta` holds one entry with `parent = "s1"`, written through compare-and-set

### Requirement: Missing parents and missing mods are harmless
A request naming a space that doesn't exist on that machine SHALL be ignored. Without the nesting mod, the space SHALL still be adopted, unnested.

#### Scenario: Parent closed meanwhile
- **WHEN** `herdr.space.parent=s1` names a space that was closed before adoption
- **THEN** the space is adopted at the top level and no meta entry is written
