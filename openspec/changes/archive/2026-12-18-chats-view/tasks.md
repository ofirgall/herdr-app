# Tasks

Requires `core-session-field`. Shared model and phone work happen in this repo on a
branch; desktop mods in `~/dotfiles/packages/herdr/herdr-app/mods` on a branch
(commit with `--no-verify` there, see the dotfiles hook memory). Test against an
isolated core and a scratch `HERDR_APP_HOME`; never touch the real app or core.
Mods reached through links reload only on relink (`ln -sfh`).

## 1. Shared model: groups and the document

- [x] 1.1 Move the group-list functions from `space-meta.js` into `groups.js`, parameterised by entry key (`spaces`/`chats`), re-exported from `space-meta.js`; verify `bun test shared/agent-model` passes unchanged and `npm run types:check`
- [x] 1.2 Add `DOCS.conversations` with `legacy: null` and make `pick`/`migrate` handle a null legacy name; verify new unit tests for both and that no `doc.get(null)` happens
- [x] 1.3 Add `conversations-doc.js`: `with*` writers (pin, unpin, archive, unarchive, title, parent, root, order, move to group, new/rename/delete/minimize group, rename-auto-group-freezes-members, pins migration mark) and `fit()` pruning; verify unit tests for every spec scenario in `chats/conversation-doc`
- [x] 1.4 Document `herdr.conversations` (schema, placement, writers incl. the phone, pruning) in `docs/documents.md` and the phone-writes rule change; verify the doc names every field the writers use

## 2. Shared model: the list builder

- [x] 2.1 Add the repo-key rule for gone folders (`.ez/<repo>/<branch>`, `.claude/worktrees/<x>`, else the folder) as a pure function; verify a table test with the paths from the spec
- [x] 2.2 Add `conversations.js` `build()`: join by `session`, terminal-keyed rows for sessionless agents, repo grouping, nesting (fork lineage, manual parent, `root`, cycle guard), order (pins, manual, recency), card order, archive and running-beats-archive, offline, the 14-day/10-per-group window with paging, numbering 1–10; verify one test per `chats/conversation-model` scenario plus a property test that the output is deterministic
- [x] 2.3 Add fr helpers for the recent window (`recentArgs(days)`) to `fr.js`; verify args and parsing tests, then `npm run types` and `types:check`
- [x] 2.4 Extend `resume.js`: `plan()` returns the matching open space (tab vs space), and a `worktreePlan()` that lists branch choices from `for-each-ref` output and builds `ez add` / `git worktree add` args; verify unit tests for space match, no match, gone worktree with local/remote/none branches
- [x] 2.5 Bump the package version (minor), update `README.md`'s module map, and re-vendor into tree-sidebar with `bun scripts/agent-model.ts vendor`; verify `just model-test` and the vendor check pass

## 3. Desktop: Chats mode in tree-sidebar

- [x] 3.1 Extract the row drag into `drag.js` with `targets()`/`drop()` callbacks and move Spaces mode onto it; verify existing tree-sidebar tests plus new Spaces drop tests (reorder, nest, move to group) pass with identical results
- [x] 3.2 Read `tree-sidebar.mode` and render Chats cards from `build()` with the existing card renderer (kind tag, folded counts, hollow closed marks, offline grey); verify with `bun test` render tests and a sandbox screenshot of both modes
- [x] 3.3 Fetch inputs: fr per machine once a minute while Chats is shown (refresh + recent), lineage, the document via `hc-doc`, cached per machine for offline; verify with a test using a fake `exec` and a sandbox run where a remote machine goes away
- [x] 3.4 Hover card for conversations (space, machine, branch, folder, model/messages, fork, last turn, actions); verify in the sandbox by hovering a running and a closed chat
- [x] 3.5 Wire actions through `conversations-doc.js`: pin, rename (name dialog), move, nest, reorder, group menu (create, rename, fold, reorder, delete), Archived card; add `chat` and `chat-group` menus to term-menu; verify each action in the sandbox shows up in `hc doc get herdr.conversations`
- [x] 3.6 Chats drag targets (row right third → nest, row left → reorder/unnest, card header → move, cross-machine refused); verify drops in the sandbox and unit tests for target resolution
- [x] 3.7 Archive: write then `pane.close`; a `confirm` mod for working/blocked; verify in the sandbox with a busy and an idle agent
- [x] 3.8 Open/Resume: focus running; resume via `plan()` into the matching space or a new one; gone worktree via a dialog built from `worktreePlan()`; verify all three paths in the sandbox
- [x] 3.9 Numbering: `setAgentOrder` in Chats order so `tree-sidebar.agent-N` follows it; verify ctrl+1..3 in the sandbox
- [x] 3.10 Pins migration from `herdr.pinned` (once per machine) and Inbox pins read from the document; verify with a terminal labelled `herdr.pinned` before first run
- [x] 3.11 Update `tree-sidebar/README.md` (Chats mode, props if any) and the mod's own tests; verify README lists the mode and its commands
- [x] 3.12 Closed chats' hover card shows the last prompt and reply from fr's session preview (the same source as the phone's chat preview), fetched when the card opens and cached; verify with a test using a fake `exec` and in the dev window
- [x] 3.13 The shipped Inbox (`defaults/mods/agents` in herdr-app) reads and writes pins in `herdr.conversations` with the vendored shared writers instead of `terminal.pin`/`herdr.pinned`; sessionless agents can't be pinned; verify its tests and that a pin made in the Inbox shows in Chats' Pinned card

## 4. Desktop: sidebar header

- [x] 4.1 Add the Spaces / Chats switch, `tree-sidebar.toggle-mode`, Chats-aware + (focused chat's repo; card + uses the card's repo; folder picker for mixed groups) and search opening chat search; verify in the sandbox and that the choice survives a restart
- [x] 4.2 Bind a key for the toggle in `keys.json` (dotfiles) and mention it in `KEYBINDINGS.md`; verify the binding switches modes

## 5. Phone: Chats tab

- [x] 5.1 Add `core/doc-write.ts` (compare-and-set over `doc.get`/`doc.set`, 3 tries, refuses higher `v`) using the shared `with*` writers; verify unit tests including a simulated conflict
- [x] 5.2 Add host route `/api/chats/recent?machine&days` reusing `chats.ts`'s runner, cache and refresh limit; verify host tests (online, 503 offline, cached)
- [x] 5.3 Add the `chats` route, the tab bar order Inbox · Chats · + · Spaces · PRs · Search, and Chats as the start tab; verify route tests and a sandbox screenshot
- [x] 5.4 Chats screen rendering `build()` cards with the existing card styles; verify with component tests and the demo data
- [x] 5.5 Long-press action sheet (Details, Open terminal, Pin, Rename, Move to group, Nest under, Archive with busy confirm) and the conversation sheet (details, Resume/Open, gone-folder note); verify each action updates the document and the desktop sandbox shows it
- [x] 5.6 Card header tap folds; header long-press group menu reusing `GroupSheet`; verify in the phone sandbox
- [x] 5.7 Resume from the phone into the matching space / new space, and the recreate-worktree choice sheet; verify against the sandbox core
- [x] 5.8 Update `mobile-web/README.md` (Chats tab) and the demo data; verify the demo walk shows Chats
- [x] 5.9 Phone Inbox pins read and write the `herdr.conversations` document (pin swipe uses the shared writers instead of the `herdr.pinned` label); verify the Inbox tests and that a pin made in the Inbox shows in Chats' Pinned card

## 6. Docs and integration

- [x] 6.1 Update `defaults/AGENTS.md` (Chats mode, `herdr.conversations`, pins in the document) and `src/SKILL.md` where agent-facing; verify `cargo test` doc checks pass
- [x] 6.2 End to end: on a sandbox core with two machines, organise on the desktop (group, nest, pin, archive, rename), check the phone shows the same; organise on the phone, check the desktop; take one machine offline; verify both clients show the same cards, numbers and offline marks throughout

## Workflow follow-up

- Relink the dotfiles mods after merge (`ln -sfh`) so the running app loads them.
- Update the canvas preview if the design moves during implementation.
