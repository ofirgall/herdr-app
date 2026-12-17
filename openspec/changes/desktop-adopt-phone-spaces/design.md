# Design

## Context

See proposal.md for why this change exists. What the code does today:

- **Adoption exists.** `Win::reconcile` (src/window.rs) collects live terminals with no pane and a non-empty `herdr.space` label. It skips:
  - terminals on machines whose `herdr-app` document isn't available yet;
  - terminals a window is mid-change on;
  - terminals with `herdr.placed=1` that are inside `PLACED_GRACE` (5 s).

  `start_adoption` re-reads the record (`terminal.get`), checks `adoptable` (state `live`, labels unchanged), sets core `keep`, then calls `adopt` → `adopt_layout`, then sync and flush. `adopt_layout` is pure:
  - for an unknown space: `add_space(<label id>, "", <cwd>, Tab::new(<tab label or adopt:tb:t>))` with the machine set, and the shown space unchanged;
  - for a known tab: split right of its last pane;
  - otherwise: `add_tab_unselected`.

  `adoption_id` derives pane/tab/container ids from the address, so every screen writes the same document. Tests: `automatic_adoption_matches_across_screens_and_machine_names` and its neighbours.
- **The app's own spawns** set `herdr.space`, `herdr.tab`, `herdr.seen=0` and `herdr.placed=1` (`Win::spawn`). The phone's `startAgent` (mobile-web/app/src/core/agents.ts) sets `herdr.seen=0` plus `herdr.space`/`herdr.tab` when given, and core.ts runs with `keep: true`.
- **Naming.** An unnamed space is called after its first terminal's repo top or folder (`Model::space_name`). An unnamed tab is called by its position.
- **Nesting is mod data.** The user's tree-sidebar mod nests:
  - linked worktrees under their repo's main space, from git (`nestSpaces` with `gitOf`);
  - spaces with an explicit `parent` in `ofir.space-meta`, which becomes `herdr.space-meta` under shared-agent-model (#1), via `withWorktreeSpace`/`withNesting` (worktree-spaces.js), written with `doc.update` (CAS).
- **Forks.** The fork mod names a fork tab `forkName(tab)` (`"auth ⑂"`, or `"⑂ fork"` for a numbered tab) and opens it with `tab.new` in the agent's space.
- **ez.** `ez session new --on-create herdr` with `EZ_HERDR_BACKEND=app` calls `herdr-app do space.new {folder}` when an app window is running (ez-workspaces plugins/herdr/herdr-plugin `app_open_cmd`).
- **Fresh cards.** The user's tree-sidebar mod draws a space with a green border and a "new" tag while its folder is in the mod's shared value `tree-sidebar.ez-fresh` (checkouts an ez job made, `ez-jobs.js`), and drops the folder once the space is the active one (`seenFolder`). That value lives in one app home's mod storage, so the host can't set it and other homes don't see it.
- **Remote labels.** Mods already write terminal labels through `hc label <terminal> k=v` (the notify mod clears `notify.done` that way); `hc label <machine>/<t> …` reaches a remote machine's terminal through the computer's core.

## Goals / Non-Goals

**Goals:**
- One contract the host (#2) can follow with labels only, which the phone (#4) can also read to show a space that isn't adopted yet.
- Phone-made spaces, worktrees and fork tabs land where and as the user expects, with no duplicates.
- A phone-made space is visible on the PC right away, marked new until the person looks at it, and never takes the desktop's selection or keyboard focus.

**Non-Goals:**
- No herdr-core change.
- No new app command, document or request queue.
- No change to how the app's own spawns or `herdr.placed` work.
- No phone-side layout overrides (#4).
- No moving or renaming of existing spaces from the phone. Rename or close from the phone stays out of scope, per #2.

## Decisions

### D1. Reuse label adoption. No request label or request document.
The host marks each terminal it starts with `herdr.space`/`herdr.tab`. The desktop's existing reconcile already handles all of these:
- startup ("adopt on next start");
- remote machines, through per-machine documents and `qualify`;
- several screens, through deterministic ids, CAS, and the `pane_of` re-check after a conflicting read.

Alternatives considered:
- **A `herdr.adopt` request label:** it duplicates what `herdr.space` already means. Every client would have to set two labels, and older desktops would ignore it.
- **`herdr.space=new:<name>`:** it puts a name into an id. Two terminals of one request could split into two spaces. The adopted id wouldn't equal the label, so the phone couldn't link to the space. It also changes what an existing label means, which breaks compatibility.
- **A request document (`herdr.space-requests`):** it needs CAS writes from the host and a cleanup owner. The entry can also outlive the terminal or fall out of sync with it. Requests belong to terminals, and labels die with them, which is the lifetime we want.
- **Relying on unlabeled orphans:** terminals without labels are deliberately kept out of Herdr's screens (another app's terminals), so this can't work.

### D2. Ids: fresh for new things, reused only on purpose
- **New space:** the host mints `herdr.space` as a unique id with `adoption.newAdoptionId` from the shared package (#1): `m<base36 ms><4 random>`. It must not use the `adopt:` prefix, which `adoption_id` owns. The adopted space keeps that exact id, so the host can return it to the phone right away and the phone can open `#/s/<id>` once the layout has it.
- **New tab** (fork, resume, a second agent): a fresh `herdr.tab`. A fresh tab means a new unselected tab, never a split. The host never copies an existing tab id.
- **Folder that already has a space:** the host reads the layout document (read-only). If a space's folder or first terminal is already that folder, it reuses the space id, so the terminal arrives as a new tab instead of a second space for the same checkout. Matching rule: `worktrees.spaceOf` in the shared package (#1), moved there from the ez-worktree mod.
- **Ids are local** to the machine the terminal runs on: no `<machine>/` prefix.

### D3. Initial names: `herdr.space.name` / `herdr.tab.name` in core adoption (Can decides)
`adopt_layout` gains the two names and passes them to `add_space` and `Tab::new` only on the create branches.

Can's three questions, answered honestly:
1. **Does the app act on it?** Partly. The app creates the space during adoption, and the name is part of that create: it goes into the same document write and into the `where` label the app writes for `hc` pickers. Otherwise it is presentation.
2. **Can only the app see it?** No. Mods see `spaces()` and terminal labels.
3. **Can mods not do it correctly?** Mods can, with care. A mod calls `space.rename`/`tab.rename` after adoption, then needs a once-only marker that every app home shares, or a user rename could be undone by a second home starting later. The cost: a second layout write per screen, a moment where the space shows its folder name, and no names when the mod is removed.

The answers aren't all "no", so this goes to Can with a recommendation for core: two optional labels read at one call site, deterministic, with no new command. **If Can says no**, the fallback is a shipped mod `defaults/mods/adopt-names`. When a space or tab is unnamed and its first terminal carries a name label, it renames it, then clears that label with `terminal.label`, so the rename happens once per terminal across homes. The spec's observable behaviour is the same either way, apart from the brief unnamed moment.

### D4. Nesting stays in mods: `herdr.space.parent`
`herdr.space-meta` is mod data (#1), and the core never reads it. A pure function in the shared package's `adoption.js` module (created by #1 with the label names; this change adds the function) does the work:

```
adoptionNesting(meta, spaces, terminals) -> [{ id, parent, folder? }]
```

It returns entries only for spaces that:
- have no meta entry;
- have a first terminal labeled `herdr.space.parent`;
- have a parent that exists on the same machine.

The nesting mod (the user's tree-sidebar; a shipped mod later, if #1 ships one) applies each entry with `doc.update` (CAS) through `withWorktreeSpace` or `withNesting`. "No entry yet" is the once-only guard: the user's later `root: true` or re-parent writes an entry, so nothing reapplies. No label clearing is needed.

Worktrees from the phone usually nest under their repo's main space anyway, through git detection. The label matters when the worktree should hang under the space it was made from, which is what the desktop's worktree moves do today.

### D5. ez's herdr plugin is off for host-made worktrees
If the desktop is open, ez's herdr on-create plugin would `space.new` the checkout, while the host's labeled terminal makes a second space for it. Leaving out `--on-create herdr` is not enough: ez runs a background job's `on_create` from its config too (`ez config set on_create …`). The host therefore runs `ez --on-create none session new … --background` with no `EZ_HERDR_BACKEND`, built by the shared `new-space.plan(choice, { onCreate: "none" })` (#1). After the job finishes, it starts the first terminal with the labels (#2 design D5). With this, a background ez job never depends on a desktop being open.

### D6. Pending spaces on the phone use the same rule
Until a desktop adopts it, a terminal whose `herdr.space` id isn't in the layout document is shown by the phone as a pending space or tab: name from the labels, else folder. The rule is the same as `adopt_layout`'s, kept as the pure `adoption.pendingSpaces(layout, terminals)` in the shared package, so the phone's guess matches what the desktop will write. #4 owns the UI.

### D7. Phone-made spaces: shown at once, marked new, never focused
**Focus.** Adoption already never selects (the shown space is unchanged; a new tab is added unselected). The spec now says it for all three: the selected space, each space's selected tab, and the pane with keyboard focus stay as they were (task 1.1 tests them). The host sends no focus hint (#2 A4).

**The mark.** A terminal that makes a new space for another client carries `herdr.fresh=<who>`; the host writes `herdr.fresh=phone` on the first terminal of every space it mints (new space, resume into a new space, a finished ez create), never on a terminal joining an existing space (#2 D5). Rules, in `docs/labels.md` next to the adoption contract:
- non-empty = the space is new and nobody has viewed it on a desktop; empty or missing = not new;
- a space is new while any of its terminals carries it (`adoption.freshSpaces(terminals)`, keyed like the app's space ids: `<machine>/<id>` for remote ones);
- when a space becomes the active space in any desktop window, the mod writes `herdr.fresh=` (empty) on those terminals (`adoption.seenFresh(fresh, activeSpace)` gives the addresses), with `hc label <address> herdr.fresh=` (`<machine>/<t>` for a remote terminal), so every window, every app home and the phone drop the mark from the label event;
- a failed clear is retried on the next render; two windows clearing at once both write empty, which is harmless.

**Where it lives: mods.** Can's three questions: the app does not act on it (presentation only); mods see terminal labels and `spaces()`, including the active space; mods can do it correctly (the label is shared by every home, so no once-only marker is needed). So it stays out of the core. The user's tree-sidebar mod renders it with its existing fresh card (green border, "new" tag), so a phone-made space looks like an unseen ez checkout: a card is fresh when its folder is in `tree-sidebar.ez-fresh` **or** its id is in `freshSpaces`. The mod wiring is dotfiles work (task 4.3); the pure helpers are in #1's `adoption.js`.

Alternatives considered:
- **Reuse `tree-sidebar.ez-fresh`**: per-home mod storage, which the host can't write and other homes can't read.
- **`herdr.from=phone` as a permanent provenance label**: it never clears, so the mod would still need its own "seen" store per home; a clearable mark is simpler and the phone can read it too.
- **Use `herdr.seen`**: that is per-agent attention (turn numbers), not "space viewed", and the phone already writes it.
- **Core marks it**: no core change is needed (above).

Without the mod (a stock desktop, or the shipped `spaces` sidebar, which does not vendor the package yet), the space is still adopted at once, unfocused and unmarked; the label stays until a mod clears it, which costs nothing. Showing it in the shipped sidebar is a follow-up.

## Risks / Trade-offs

- **[Race] Two terminals of one request adopted in one reconcile pass.** The first creates the space and the second joins it, because reconcile adopts in sorted order and `adopt_layout` checks for the space each time. → Test: two orphans with one new space id produce one space.
- **[Wrong split] A buggy client reuses a tab id.** The terminal splits into that tab. → The spec documents it as meaning a split, the host tests fresh ids, and splits stay closeable.
- **[Stale name label] A terminal moved to another tab or space keeps `herdr.tab.name`.** It is harmless, because names apply only on create. `terminal.park` clears the name labels as well.
- **[Nothing adopts] A phone-only user with no desktop ever running.** Terminals still run and the phone shows them as pending (D6). Adoption happens the next time any desktop opens.
- **[Name collision with folder] A named space no longer follows its folder** (`named: true`). → The host sets `herdr.space.name` only when the user typed a name. ez worktrees stay unnamed so they follow the checkout.
- **[Can declines D3]** → Use the mod fallback (tasks 2B). The host contract doesn't change.
- **[Mark never clears] The person never selects a phone-made space on the desktop.** → It stays marked, as an unseen ez checkout does; closing the space ends its terminals and the mark with them. The phone also stops marking it once opened there (#4).

## Migration Plan

- Every label is additive and optional. Older desktops adopt unnamed and unnested, which is today's behaviour. Older hosts send no new labels.
- Rollback: revert the core read. The labels then do nothing.
- `defaults/AGENTS.md` and `docs/labels.md` change in the same commit as the code (AGENTS.md rule).

## Open Questions

- Resolved: the id form. #2 mints ids with #1's `adoption.newAdoptionId` (`m<base36 ms><4 random>`); any unique non-`adopt:` string still works for other clients.
