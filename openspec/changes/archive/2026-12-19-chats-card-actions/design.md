# Design

## Context

- `shared/agent-model/conversations.js` `finish()` caps closed rows at `moreOf(card.id)`. It
  ends a card with `{kind:"more", hidden}` when rows are hidden. Clients keep `more`:
  - the desktop in `chats-view.js` `chatsMore`, raised by 10 in `showMoreChats`;
  - the phone in `use-chats.ts` `chatsUi.more`, raised by 10 in `showMore`.
- Desktop chat search is the `resume` mod (fr dialog). Its query accepts fr keywords
  (`dir:`, `agent:`, `date:`). It has no props besides `overlay`. The phone's Past
  chats run `GET /api/chats` on the host (`host/src/data/chats.ts`).
- The `new-space` mod takes props for `folder`, `tile`, `task`, `branch`, `machine`
  and more. `plan()` in its model decides what Create does. Its tiles come from
  `tiles()`.
- `ctrl+.` / `ctrl+,` → `tree-sidebar.next-agent` / `prev-agent`. `planCommand` in
  `commands.js` walks `this.tree` (spaces), which Chats mode does not draw.

## Goals / Non-Goals

**Goals:** one source for the Show less row (the shared model); search scope that
includes worktrees; reuse the New space dialog rather than a second dialog; keys
that follow what is on screen.

**Non-Goals:**
- a conversation-oriented + on the phone (its + sheet stays);
- inline filtering inside a card;
- searching chats of other machines from one card (a card is one machine's).

## Decisions

1. **The `less` row comes from the model.** `finish()` appends
   `{kind:"less", id, cardId, shown}` when `moreOf(card.id) > 0` and at least one
   closed row is shown. Clients set `more[cardId] = 0` on it. Both clients draw it
   with the "more" row's style.
   - *Alternative:* client-only. It would be drawn twice, and the clients could
     drift apart.
2. **Card scope.** A card gains `scope: { repos: string[] /* repo keys */, names:
   string[] }`:
   - a repo card: its repo;
   - a user group: the distinct repos of its chats, including those hidden behind
     "Show more".

   Search sends fr the user's text plus `dir:<repo name>`, one search per repo
   (fr's `dir:` is a substring match, so it also catches `.ez/<repo>/<branch>` and
   `<repo>/.claude/worktrees/<x>`). It then keeps only rows whose `repoGroup(directory)`
   key is in `repos`. That drops false substring hits such as `drift-tools`. Results
   are merged by recency. The pure part, `scopeQueries(scope, text)` plus
   `inScope(session, scope, repoOf)`, lives in `fr.js`.
3. **Desktop search.** The `resume` mod takes a `scope` prop and shows it as a chip.
   Backspace on an empty query, or the chip's ×, removes it. With a scope it runs
   the scoped queries without the 14-day limit and keeps its own paging.
4. **Phone search.** The route becomes `#/search?chats=1&scope=<machine>:<repo keys,…>`.
   The Past chats screen shows the chip and passes `scope` to a new host query
   parameter on `GET /api/chats`. The host runs the scoped queries on the machine
   and filters with `inScope`, which needs a git common-dir lookup the recent route
   already does.
5. **New chat = new-space with `mode: "chat"`.**
   - The dialog changes only how it presents:
     - its title;
     - the task box placed first and focused;
     - `tiles()` filtered to agents (`takesTask`);
     - the project preselected through the existing `folder` prop.
   - It also passes `chat: true` to `plan()`, which returns
     `{ tab: { space, argv } }` when an open space's folder equals the chosen
     folder and the branch switch is off. Otherwise it returns today's
     `space.new` plan.
   - The tab case runs `tab.new` in that space with the agent argv, then focuses it.
   - The matching reuses `resume.js`'s space match, which is already shared.
6. **Keys follow the mode.** In Chats mode `planCommand` gets a
   `chats: { order: [{address, machine}] }` model. It holds the running, online
   conversations in list order, taken from `build()`'s rows (all of them, not only
   the first 10 numbered). `next-agent` / `prev-agent` / `next-entry` /
   `prev-entry` step it with wrap, starting from the focused terminal. `step()` is
   reused with a flat list.

## Risks / Trade-offs

- [`dir:` substring misses a renamed checkout] → the repo key also covers renames
  through the git common dir; a session in a moved repo whose old folder is gone
  falls back to the gone-folder rule, as the list does.
- [Several fr calls for a user group of many repos] → they are capped at 8 repos
  per search; any extras are listed on the chip as "+N" and searched only when the
  chip is opened. Each call is about 20 ms.
- [Tab into an existing space surprises someone who expects isolation] → the
  dialog says where it will open ("New tab in drift-api" / "New space"), as the
  phone's Resume button does.

## Migration Plan

Additive. It is built on worktrees (`herdr-app-chats-card-actions`,
`dotfiles-chats-card-actions`) and merged by fast-forward; then the app is
reinstalled and the mods relinked.
