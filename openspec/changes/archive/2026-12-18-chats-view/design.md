# Design

## Context

- **Spaces view code.** The tree-sidebar mod (`~/dotfiles/packages/herdr/herdr-app/mods/tree-sidebar`) already has most of the pieces:
  - space cards: `render/cards.js`, `render/space-card.js`, `render/group-header.js`;
  - a hand-built row drag with a right-third nest zone: `main.js` `pressAgent`/`dropTab` ~:503–631, `NEST_ZONE` :67, `dropSpace` :1376;
  - group create, rename and delete (:1207–1260);
  - the hover card (`hover.js`, `render/peek-card.js`), ctrl+N numbering (`numbering.js`, `setAgentOrder`), and flip animations.
  - It imports the shared model as a vendored copy (`./agent-model/`).
- **The phone** (`mobile-web/app`):
  - It builds its own space tree (`model/tree.ts`).
  - It has long-press (`ui/hooks.ts` `longPress`), swipe (`ui/swipe.ts`) and a sheet stack (`ui/sheets.ts`). `GroupSheet` and `MoveToGroupSheet` exist.
  - It only reads shared documents (`core/meta.ts`), though `doc.set` is in its method list (`core/hello.ts`).
- **The phone host** (`mobile-web/host/src/data/chats.ts`) runs fr per machine: at most one refresh a minute, a 20 s timeout, a 500-row cache, and 503 when the machine is away.
- **fr 2.17** is fast:

  | Call | Time |
  |---|---|
  | `--json --no-refresh --all 'date:<14d'` | about 0.02 s |
  | refresh | about 0.3 s |

  `-d` is a substring filter, so it misses `.ez/<repo>/<branch>` worktrees.
- **The shared model already has:** `fr.js` (`mergeMachines`, `sessionKey`), `resume.js` `plan()`, `lineage.js`, `space-meta.js` (groups and `with*` writers), `docs.js` (`DOCS`, `pick`, `migrate`, legacy names) and `hc-doc.js` (compare-and-set update).
- **The terminal `session` field** comes from `core-session-field`.

## Goals / Non-Goals

**Goals:**
- one pure list builder used by both clients;
- reuse the space card renderer, drag code and sheets;
- a document that is safe for two writers;
- no new herdr-app core code beyond what `core-session-field` adds.

**Non-Goals:**
- groups that span machines;
- a full keyboard navigation model (arrows), beyond existing next/prev entry and easymotion;
- changing the Spaces view;
- showing subagents as conversations (they stay activity rows under their agent).

## Decisions

1. **`conversations.js` builds rows; clients draw.** Signature, roughly:
   ```
   build({ machines: [{ name, online, terminals, sessions /*fr*/, lineage, doc, repoOf }],
           now, expanded, more }) → { cards: [{ id, machine, kind, title, sub, rows, folded, counts }], index: Map }
   ```
   It handles joining by `session`, repo grouping, nesting (fork, manual, `root`, cycle guard), order, the 14-day window and paging, archive, offline and numbering. It is pure, tested with bun, and vendored into tree-sidebar like the rest of the model.
   - *Alternative:* extend tree-sidebar's `tree.js` and port it to the phone. That is the duplication `shared-agent-model` removed.
2. **Repo key** = `[machine, git common dir]` for folders that exist. The tree-sidebar already computes this key (`main.js` ~:857), and the result is cached per folder. For folders that are gone, a pure path rule applies:
   - `<p>/.ez/<repo>/<branch>` → `<p>/<repo>`;
   - `<repo>/.claude/worktrees/<x>` → `<repo>`;
   - anything else → the folder itself.

   The name comes from `repoName`. The pure rule lives in `conversations.js`; the git calls stay in the clients through injected `exec`.
3. **One fr call per machine per minute while Chats is visible.** The call is a refresh (`refreshArgs`), then `--json --no-refresh --all 'date:<Nd'`, where N is 14 or wider after "Show more", which raises it in steps. It filters nothing. The desktop calls fr through `exec({on})`; the phone uses a new host route `/api/chats/recent?machine&days`, which reuses `chats.ts`'s runner, cache and refresh limit.
   - *Alternative:* one `-d` call per repo. It misses worktrees and costs more calls.
4. **Document helpers.**
   - `docs.js` gains `conversations: { name: "herdr.conversations", legacy: null }`. `pick` and `migrate` must handle `legacy: null`, because core rejects an invalid name.
   - Writers are pure `with*` functions in a new `conversations-doc.js`.
   - The group-list functions move from `space-meta.js` into `groups.js`, parameterised by the entry key (`spaces` or `chats`). `space-meta.js` re-exports them, so the package API is unchanged (additive, semver minor).
   - A `fit()` handles pruning, in the style of `pull-requests.js`.
5. **Phone writer.** `core/doc-write.ts` does a compare-and-set update over the hub connection (`doc.get` / `doc.set` with version, three tries) and calls the same shared `with*` functions. `docs/documents.md` gets a writers table naming both clients. The phone keeps its local-only Spaces overrides as they are.
6. **Mode switch.** sidebar-header writes `setShared("tree-sidebar.mode", "chats"|"spaces")`, and tree-sidebar reads it in `render()`, also mirroring it to its local store so it survives restarts. `tree-sidebar.toggle-mode` is added to the mod's commands. In Chats mode, tree-sidebar calls `setAgentOrder` with Chats order, so `tree-sidebar.agent-N` follows it.
7. **Drag is generalised, not duplicated.** The row-drag state machine is extracted from its tab- and space-specific code into `drag.js`, which takes a `targets()` callback and a `drop()` callback. Spaces mode keeps its current behaviour, and Chats mode supplies chat targets: row left or right third, card header, Archived. Drops across machines are refused at `targets()`.
8. **Archive.**
   - Write `archived` first, then close the pane (`pane.close`) only if the write succeeded. A failed close leaves the chat hidden but running, and running beats archive, so it reappears. That is a visible, safe failure.
   - Confirmation goes through a small `confirm` mod (copied from `group-name`) when the status is working or blocked.
9. **Resume.**
   - `resume.js` `plan()` already returns `{ focus }` or `{ folder, argv }`. It gains `space`: the open space whose folder equals the session's folder. That becomes `tab.new` in that space; otherwise `space.new`.
   - A gone worktree takes a new flow, `worktreePlan()`. It lists the choices from `git for-each-ref` (local branch, upstream, default branch), recreates the worktree with `ez add` (for `.ez` paths) or `git worktree add`, nests the new space under the repo's space (the existing worktree-spaces nesting), then resumes.
10. **Pins migration.** The first Chats render on each desktop machine runs a create-only migration. It reads running terminals' `herdr.pinned` and their sessions, writes the pins, and sets `migrated.pins` in the document so it runs once. The Inbox reads pins from the document from then on.

## Risks / Trade-offs

- [Generalising drag touches working Spaces code] → it is extracted behind the existing tests plus new ones for Spaces drops before Chats uses it, and the Spaces behaviour stays byte-identical in output.
- [No `session` for some live agents] → they are listed as terminal-keyed rows (spec); organising them is not possible until their integration reports a session.
- [fr on an offline machine] → the last list is cached per machine on each client (desktop: mod storage; phone: the host cache plus the app's store) and shown greyed.
- [Two writers] → compare-and-set with re-apply; ids are made once outside the update function (a pattern already in `main.js` `groupNamed`).
- [Document growth] → archive-only entries pruned at 90 days or on size, per the spec.
- [Pins change semantics] → a pin on a closed conversation now survives the terminal; the Inbox shows document pins only for running agents, as before.

## Migration Plan

1. Land `core-session-field`.
2. Ship the model and doc helpers (package minor), then re-vendor into tree-sidebar.
3. Ship the desktop Chats mode with the toggle defaulting to Spaces.
4. Ship the phone tab and the host route, with the start tab set to Chats.
5. Rollback: switch to Spaces. The document is additive, and old clients ignore it.
