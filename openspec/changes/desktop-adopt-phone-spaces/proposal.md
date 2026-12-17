# Proposal

## Why

The phone (through its host service) starts terminals and agents on the computer, makes ez worktrees and forks Claude chats, but it must never write the computer's `herdr-app` layout document or `herdr.space-meta` (brief decisions 2 and 3). Those terminals still have to show up on the desktop as the right space or tab, with a sensible name and nesting, even when no desktop window was open when they started, on remote machines, and without duplicates when two windows or app homes share one core.

The desktop already does most of this. `Win::reconcile` (src/window.rs) adopts any live terminal labeled `herdr.space=<id>` (and optionally `herdr.tab=<id>`) that has no pane. An unknown space or tab id becomes a new, unnamed space or tab, with ids derived from the terminal address so every screen writes the same document (`adopt_layout`, `adoption_id`). `defaults/AGENTS.md` documents it, and `mobile-web/app/src/core/agents.ts` `startAgent` already sets these labels. What's missing: a written contract the host can follow (fresh ids, what never to set), initial names for phone-made spaces and fork tabs ("auth ⑂"), a parent link so a worktree made from a space nests under it, and a guard against ez's own herdr plugin opening a second space.

## What Changes

- **Write the adoption contract down.** `docs/labels.md` gets a "Placing a terminal from another client" section, and `defaults/AGENTS.md` gets a short addition. Together they say:
  - `herdr.space`/`herdr.tab` hold ids local to the terminal's machine;
  - a fresh id makes a new space, or a new unselected tab;
  - an existing tab id means a split, so other clients must never reuse one;
  - clients other than the app never set `herdr.placed`;
  - the terminal must be kept (`keep: true`) so it survives until a desktop adopts it;
  - a terminal that is no longer live is never adopted.
- **Initial names (needs Can):** optional labels `herdr.space.name` and `herdr.tab.name`. When adoption *creates* a space or tab, it uses them as its name. Adoption never renames a space or tab that already exists. The names go into the same deterministic adoption write, so two screens still produce the same document. If Can declines, a shipped mod does the same thing (see design.md D3).
- **Nesting request:** optional label `herdr.space.parent=<space id>`. The desktop mod that owns `herdr.space-meta` nesting acts on it, through a pure function in the shared package from shared-agent-model (#1). It records `spaces[<id>].parent` once, and only while the new space has no meta entry, so a later un-nest or re-nest by the user is never overruled. The app core does not read this label.
- **No duplicate spaces from ez:** when the host makes an ez worktree, it runs ez with `--on-create none`, which turns off ez's herdr on-create plugin (also when ez's config sets `on_create`) that would otherwise call `herdr-app do space.new`. The labeled first terminal is the only thing that makes the space.
- **Adoption never runs `on_new_space`:** the adopted terminal is the space's first terminal.
- **Phone-made spaces show up at once, marked new, without stealing focus:** adoption already never selects; this change writes down that it keeps the selected space, the selected tab and keyboard focus. A new space made by another client carries `herdr.fresh=phone` on its first terminal. The desktop sidebar mod (the user's tree-sidebar, through pure helpers in `adoption.js`) shows that space with its existing green "new" card (as for an unseen ez checkout, `tree-sidebar.ez-fresh`) until the person selects it, then clears the label so every window, app home and the phone drop the mark. Works on remote machines. Mods only: the app core does not read the label (design D7).
- **Tests:** model-level tests for names on create only, identical documents across screens and machine prefixes, fork tabs that land unselected and never as a split, a shown space, selected tab and focused pane that stay as they were, nesting applied only once, and the new mark set, shown and cleared once.

No new request document, no new request label such as `herdr.adopt` (`herdr.fresh` is a mark mods show, not a request the app acts on), no change to herdr-core, and no new commands.

## Depends on / Consumed by

- **Depends on:** shared-agent-model (#1): `herdr.space-meta`, and the `adoption.js` module (label names incl. `fresh`, `newAdoptionId`, `isFresh`, `freshSpaces`, `seenFresh`) and `worktrees.spaceOf` in `@herdr/agent-model`; this change adds `adoptionNesting` and `pendingSpaces` to `adoption.js` (task 4.1).
- **Consumed by:** mobile-host-data (#2) sets these labels in its actions (with `herdr.fresh=phone` on a new space's terminal), on this computer and on remote machines (resume), and runs ez with `--on-create none`; mobile-feature-parity (#4) shows pending spaces with `adoption.pendingSpaces`, shows the "new" mark from `adoption.isFresh`, and follows the same contract when the phone's own `startAgent` starts a terminal.
- **Implementation order:** #1 → #3 and #2 (in parallel) → #4. Groups 0–3 here need nothing from #1; group 4 waits for #1's package; task 5.4 waits for #2's actions.

## Capabilities

### New Capabilities
- `desktop/space-adoption`: how the desktop app turns labeled core terminals it doesn't show into spaces and tabs: the label contract for other clients, fresh-id rules, initial names, startup and remote adoption, idempotency across screens and app homes, and what is never adopted.
- `desktop/adoption-nesting`: how desktop mods turn a `herdr.space.parent` request into a `herdr.space-meta` parent link, exactly once, without overruling the user.
- `desktop/fresh-spaces`: how a space another client made appears on the desktop marked new, without changing the selection or keyboard focus, and how the mark clears on first view.

### Modified Capabilities
<!-- None: no existing spec under openspec/specs/ covers desktop layout adoption. -->

## Impact

- **Code:** in `src/window.rs`, `adopt_layout`, `reconcile` and `start_adoption` read the two name labels, plus their tests. `terminal.park` also clears the new labels. In the user's tree-sidebar mod, the nesting hook and the new-space mark (show and clear `herdr.fresh`) go through the shared package.
- **Docs:** `docs/labels.md`, `defaults/AGENTS.md` (adoption paragraph), `src/SKILL.md` if it describes adoption.
- **Contract consumers:** mobile-host-data (#2) sets these labels when it runs host actions. mobile-feature-parity (#4) shows a terminal whose `herdr.space` id isn't in the layout yet as a pending space, built from the same labels. shared-agent-model (#1) owns the `herdr.*` conventions list and the shared package that holds the nesting function.
- **Compatibility:** all new labels are optional. Older desktops ignore them: they adopt the space unnamed and unnested, which is today's behaviour. Older phones keep working.
- **Approval:** reading `herdr.space.name`/`herdr.tab.name` in core adoption grows the app's core, so it waits on Can (task 0.1). Everything else uses existing behaviour or lives in mods.

- **Approval (task 0.1), 2026-12-17:** fork-only (`ofirgall/herdr-app`); upstream approval was not sought. The user chose the core path: `adopt_layout` reads `herdr.space.name` / `herdr.tab.name` (group 2); the mod fallback (2B) is skipped.
