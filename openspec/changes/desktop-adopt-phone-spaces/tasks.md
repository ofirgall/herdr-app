# Tasks

## 0. Approval

- [x] 0.1 Ask Can whether core adoption may read `herdr.space.name` / `herdr.tab.name` when it creates a space or tab. Bring the three AGENTS.md answers from design.md D3 and the mod fallback. Also confirm that documenting label adoption as the contract for other clients (the phone's host) is acceptable. Done when his answer is recorded in this change's proposal.md under Impact. If yes, do group 2 and skip 2B. If no, do 2B and skip group 2. Nothing in groups 2 and 2B starts before this.

## 1. Lock down today's adoption behaviour

- [x] 1.1 Add `adopt_layout` tests in src/window.rs for behaviour the contract relies on that isn't tested yet. Verify with `just check`. The tests:
  - two orphans with one new space id adopted in sorted order → one space, two tabs;
  - an unknown tab id in an existing space → a new unselected tab, with the space's selected tab unchanged;
  - adoption creating a space leaves `model.active` as it was;
  - adoption creating a space or a tab leaves every space's selected tab and the focused pane as they were (design D7);
  - a known tab id → a split.
- [x] 1.2 Add a test that a space created by adoption runs no `on_new_space` command (no extra spawn, only the adopted pane). Verify with `just check`.
- [x] 1.3 `terminal.park` also clears `herdr.space.name` and `herdr.tab.name` (`TerminalChange::Park` labels). Verify with a test on the park label map and `just check`.

## 2. Initial names in core adoption (only if 0.1 is yes)

- [x] 2.1 Read non-empty `herdr.space.name` / `herdr.tab.name` in `reconcile`, carry them through `start_adoption` → `adopt` → `adopt_layout`, and use them only on the branches that create a space or tab. `adoptable` keeps checking only `herdr.space`/`herdr.tab`. Verify with tests in `just check`:
  - a named space is created with that name and `named: true`;
  - a named tab is created with that name;
  - an existing space or tab, including one the user renamed, keeps its name;
  - `automatic_adoption_matches_across_screens_and_machine_names` is extended with names, and local and remote documents match apart from prefixes.
- [x] 2.2 Document it in defaults/AGENTS.md (the "Every terminal is a core terminal" paragraph): the two name labels, names applied on create only, never `herdr.placed`, and fresh tab ids for a new tab versus a reused tab id for a split. Verify `cargo test` (the AGENTS.md command and key check) passes and the paragraph reads correctly.

## 2B. Name mod fallback (only if 0.1 is no)

- Skipped (core path chosen): 2B.1 Add the shipped mod `defaults/mods/adopt-names`. For an unnamed space or tab whose first terminal carries a name label, it calls `space.rename`/`tab.rename`, then clears that label. The decision logic is pure in its own `model.js` with bun tests. Verify the bun tests cover apply-once, a skipped user-named space, and clear-after-apply, and that `just check` passes.
- Skipped (core path chosen): 2B.2 Document the mod and the labels in defaults/AGENTS.md. Verify `cargo test` passes.

## 3. The written contract

- [x] 3.1 Add a "Placing a terminal from another client" section to docs/labels.md, covering:
  - `herdr.space` and `herdr.tab` with machine-local ids;
  - fresh ids for new spaces and tabs (no `adopt:` prefix);
  - an existing tab id means a split;
  - `herdr.space.name` and `herdr.tab.name`, applied on create only (or by the 2B mod);
  - `herdr.space.parent`;
  - `herdr.fresh` (design D7): set by the client on a new space's terminals, shown as "new" by the sidebar mod, cleared (written empty) when the space is first selected on a desktop;
  - start kept, never set `herdr.placed`, never write the `herdr-app` document;
  - a terminal that isn't live is never adopted;
  - older desktops ignore the optional labels.

  Verify the section names every label in specs/desktop/space-adoption, specs/desktop/adoption-nesting and specs/desktop/fresh-spaces, and that the mobile-host-data (#2) host-actions spec cites it.
- [x] 3.2 Update src/SKILL.md wherever it describes adoption or terminal labels. Verify `herdr-app --skill` prints the new text.

## 4. Nesting request (mods, after shared-agent-model #1 lands its package)

- [x] 4.1 Add the pure `adoptionNesting(meta, spaces, terminals)` and `pendingSpaces(layout, terminals)` (the pending-space rule from design.md D6) to the shared package's `adoption.js` (created by shared-agent-model task 3.6 with `LABELS`, `newAdoptionId` and `adoptionLabels`), with bun tests. Verify the bun tests cover:
  - a new entry for a space with no meta entry and an existing parent;
  - none when an entry exists (`root: true`, another parent);
  - none for a missing parent or a parent on another machine;
  - `folder` set for a linked worktree;
  - the pending space's name and folder match what `adopt_layout` would make.
- [ ] 4.2 Wire it into the user's tree-sidebar mod (dotfiles) via `doc.update` on `herdr.space-meta` (CAS), on each space or terminal change. Verify in a scratch `HERDR_APP_HOME` with an isolated core: run `hc run --keep --label herdr.space=w9 --label herdr.space.parent=<s1> -- sh` and check `w9` shows under `s1`. Then drag it out, restart, and check it stays at the top.

- [ ] 4.3 Show and clear the new-space mark in the user's tree-sidebar mod (dotfiles, design D7): a card is fresh when its folder is in `tree-sidebar.ez-fresh` or its id is in `adoption.freshSpaces(terminals)`; when the active space is fresh, run `hc label <address> herdr.fresh=` for each address `adoption.seenFresh` returns (`<machine>/<t>` for remote terminals), retrying on the next render after a failure. Verify in a scratch `HERDR_APP_HOME` with an isolated core and a second window: `hc run --keep --label herdr.space=w8 --label herdr.tab=x1 --label herdr.fresh=phone -- sh` shows `w8` with the green "new" card in both windows while the shown space, selected tab and focused pane stay put; selecting `w8` in one window clears the label (`hc get` shows it empty) and the card in both windows; a terminal that joins an existing space with `herdr.fresh` set is not drawn as a new space card on its own.

## 5. Integration checks

- [ ] 5.1 Startup adoption on Linux, in the sandbox (`scripts/sandbox up`; its own core). With the app down, start through hc:
  - a kept terminal labeled with a new space id and a name;
  - a second one with the same space and a fresh tab id and name;
  - a third one that exits at once.

  Then `restart` the app. Verify with `status`/`shot` that there is one named space with two tabs, no third pane, and the shown space unchanged. With the first terminal also labeled `herdr.fresh=phone` and the user's tree-sidebar installed in the sandbox home, verify the space shows the "new" card after the restart and loses it after `do space.select`. Then `scripts/sandbox down`.
- [ ] 5.2 Two app homes on one sandbox core: start a labeled terminal while both run. Verify the `herdr-app` document (`hc doc get herdr-app`) holds exactly one pane for it and neither home shows a "Layout changed elsewhere" loop.
- [ ] 5.3 Remote machine: with a second sandbox core added as a machine, start a labeled terminal there (`on`, with `herdr.fresh=phone`) while it is disconnected, then reconnect. Verify it is adopted into `<machine>/<id>` and not into a local space, is marked new without being selected, and that selecting it clears `herdr.fresh` on the remote terminal (`hc get <machine>/<t>`).
- [ ] 5.4 End to end with the mobile-host-data (#2) actions once they exist: phone new space, ez worktree from a space, and fork. Verify:
  - each appears on the open desktop and after a desktop restart;
  - the ez worktree gives exactly one space (`--on-create none`, D5), also with `on_create = "herdr"` in ez's config, and is nested per D4;
  - the fork is an unselected tab named `<tab> ⑂`, never a split;
  - the new space and the ez worktree appear marked new, the desktop's selected space, tab and keyboard focus never change, and the mark clears when the space is selected;
  - a past chat found on a remote machine and resumed from the phone appears as a new, marked space of that machine.

## Workflow follow-up

- Open the PR to `master` after 0.1 is answered. CI and Can's review must pass. Can writes the CHANGELOG line at release.
- Archive the change after merge.
- Show the `herdr.fresh` mark in the shipped `spaces` sidebar once shipped mods vendor `@herdr/agent-model` (design D7).
