# @herdr/agent-model

Pure model logic for Herdr agents: parsing, planning and bookkeeping that the
desktop mods, the mobile web app and its host run unchanged. Version 1.1.1,
semver: module names and exports are a contract; additions only, a removal or
rename is a major version.

Seeded from the dotfiles mods at dotfiles commit `3844a08d`
(`packages/herdr/herdr-app/mods/*`). Later edits are made here and re-vendored.

## Purity rules

- Plain ESM JavaScript with JSDoc, no build step: QuickJS runs the files as they
  are. `types/*.d.ts` are generated from the JSDoc (`npm run types`) and committed.
- A module imports only `./<module>.js` siblings. No `herdr`, `gpui-kit`, `fs`,
  `node:*`, no packages. The package root is flat (no subfolders) so a vendored
  copy keeps the same relative imports.
- ES2022 only: no `findLast`, `toSorted`, `structuredClone`, `TextEncoder`,
  `crypto`, Node or browser globals. Everything that touches the world (running
  commands, reading files, the clock) is passed in (`exec`, `readFile`, `now`).
- No view code: colors, glyph maps, row tokens, hover timing, gpui elements stay
  in the clients.
- Tests (`test/*.test.js`, bun) may use `node:*`. `test/purity.test.js` scans the
  package root for forbidden imports and globals.

## Checks

```
just model-test                          # all of the below
bun test shared/agent-model
npm --prefix shared/agent-model run types:check   # types/ matches the JSDoc
npm --prefix shared/agent-model run check         # tsc checkJs, no emit
npm --prefix shared/agent-model run types         # regenerate types/
```

`npm ci --prefix shared/agent-model` first. TypeScript is a dev dependency of
this package only.

## Using it

- Web clients: `"@herdr/agent-model": "file:../../shared/agent-model"`, then
  `import { x } from "@herdr/agent-model/<module>.js"`.
- Desktop mods: vendored copy (`bun scripts/agent-model.ts vendor <mod-dir>`),
  imported as `./agent-model/<module>.js`.

## Module map

| Module | Holds |
|---|---|
| `docs.js` | `DOCS` (`spaceMeta`, `pullRequests`, `conversations`: `{ name, legacy }`, `legacy: null` for a document with none), `pick`, `canWrite`, `migrate` (nothing to copy without a legacy name) |
| `hc-doc.js` | `makeDoc({ exec })`: herdr-core doc `get`, `set`, `update`, `follow` through `hc` |
| `groups.js` | group lists shared by `herdr.space-meta` and `herdr.conversations`, parameterised by the entries key (`spaces` / `chats`): `groupsOf`, `withGroup`, `withNewGroup`, `withRenamedGroup`, `withoutGroup`, `withGroupMinimized`, `withGroupOrder`, `rootOf`, `familyOf`, `newGroupId` |
| `space-meta.js` | `herdr.space-meta` reading and `with*` writers: nesting, folders, skip, minimized, links, groups (re-exports `groups.js`, so the API is unchanged) |
| `conversations-doc.js` | `herdr.conversations` document: readers (`chatsOf`, `chatGroupsOf`, `pinsMigratedAt`, `writable`), pure `with*` writers (pin, archive, title, parent/root, move to group, order, groups, rename-auto-group, pins migration), `fit` pruning, `updater(write, now)` for `doc.update`, `chatKey`/`parseChatKey` |
| `conversations.js` | the Chats list: `build({ machines, now, days, expanded, more })` joins terminals (by `session`) with fr sessions, groups by repo (`repoGroup`), nests, orders, pages, numbers 1–10; returns `{ cards, index, machines }` (see "Chats list" below) |
| `space-tree.js` | `nestSpaces` |
| `links.js` | `isWebUrl`, `agentLinks` (`herdr.link.*`, legacy `ofir.link.*`) |
| `status.js` | `URGENCY`, `mostUrgent`, `statusSummary`, `reviewProgress`, `inboxGroup`, `isPinned`, `DONE_COLOR` |
| `notify.js` | `herdr.watch` label, done/cmd labels, sentinel file, titles and bodies |
| `lineage.js` | fork lineage (`claude-forks.tsv`) parsing |
| `peek.js` | transcript tail commands and parsing, `relocatedTranscript` |
| `subagents.js` | subagent transcripts: meta, reconcile, history, prune |
| `shells.js` | background shell log and reconcile |
| `reader.js` | chunked file reader (`makeReader`) |
| `timing.js` | `formatElapsed`, `formatAgo`, `rowTiming` |
| `pull-requests.js` | PR tokens, branch mapping, lease (`shouldPoll`, `nextLease`), `fit` |
| `pr-poller.js` | the GitHub poller (`makePoller`), repos |
| `github.js` | `gh` searches, parsing, rate limits |
| `pr-budget.js` | poll delay from the rate budget |
| `pr-peek.js` | PR peek model |
| `ez.js` | ez arguments and parsers, job list |
| `new-space.js` | new-space planning, project merge, fuzzy ranking |
| `worktrees.js` | `git worktree` parsing, `place`, `spaceOf`, `goneWorktree` (repo of a deleted `.ez` / `.claude/worktrees` folder) |
| `adoption.js` | adoption labels and ids, fresh mark, `adoptionNesting`, `pendingSpaces` |
| `fr.js` | fr search arguments and parsing, `recentArgs(days)` (the Chats window), `mergeMachines`, `sessionKey` |
| `resume.js` | resume planning (`plan` also returns the matching open `space`), session modes, deleted-worktree recreation (`branchRefsArgs`, `parseRefs`, `worktreePlan`, `worktreeArgs`) |
| `fork.js` | fork and resume argv, session ids |
| `tools.js` | `ez`/`fr` detection (`TOOLS`, `detect`, `makeTools`), machine env |

## Chats list

`conversations.js` is the one place the Chats view is computed; the desktop (tree-sidebar)
and the phone only draw its result. Document and writers: `conversations-doc.js`,
`docs/documents.md` (`herdr.conversations`).

```js
const { cards, index, machines } = build({
  machines: [{ name, online, terminals, sessions, lineage, doc, repoOf }],  // per machine, in display order
  now,                 // ms, the caller's clock
  days: 14,            // closed chats back this far (fr.RECENT_DAYS); pass what the sessions were fetched with
  expanded: [cardId],  // cards the person opened (a minimized group, Archived)
  more: { [cardId]: 10 },  // "Show more" state: closed chats revealed (none until the first "Show more"); repo cards with no running chat are not drawn
});
```

- `terminals`: `terminals()` records (`address`, `status`, `title`, `labels`, public `session: { agent, id }`,
  `folder`); `sessions`: `fr.parseSessions(stdout of fr.recentArgs(days))`; `lineage`: `lineage.parseForks(tsv)`;
  `doc`: the `herdr.conversations` value of that machine; `repoOf(folder)`: git's common dir for a folder
  that exists (cache it), or null: gone worktree folders (`<p>/.ez/<repo>/<b>`, `<repo>/.claude/worktrees/<x>`)
  are resolved by path (`repoGroup`).
- A cached copy of an offline machine's inputs goes in with `online: false`: greyed, no numbers.
- `cards`: `{ id, machine, kind: "pinned" | "repo" | "group" | "archived", group, title, sub, rows, folded, minimized, offline, counts }`,
  per machine: Pinned, the document's groups in order, other repos by recent activity, Archived.
  A card's `rows` are `ChatRow`s (`depth` 0 top-level, children right after their parent) and a last
  `{ kind: "more", hidden }` row. Folded cards still carry their rows: draw the header with `counts`.
- `index`: ctrl+N number (1..10) → the `ChatRow` of the running chat (`row.terminal` is the terminal to focus).
- Opening: a running row → focus `row.terminal`; a closed row → `resume.plan(row.session, { spaces, terminals, ... })`
  (`space` set: `tab.new` there, else `space.new`; folder gone: `resume.worktreePlan`).
- Writes go through `conversations-doc.js` `with*` + `updater(write, now)` + `makeDoc().update(name, ...)`
  on that machine's core; ids for new groups are made once outside the update function.
