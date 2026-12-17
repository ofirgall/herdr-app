# @herdr/agent-model

Pure model logic for Herdr agents: parsing, planning and bookkeeping that the
desktop mods, the mobile web app and its host run unchanged. Version 1.0.0,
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
| `docs.js` | `DOCS` (`spaceMeta`, `pullRequests`: `{ name, legacy }`), `pick`, `canWrite`, `migrate` |
| `hc-doc.js` | `makeDoc({ exec })`: herdr-core doc `get`, `set`, `update`, `follow` through `hc` |
| `space-meta.js` | `herdr.space-meta` reading and `with*` writers: nesting, folders, skip, minimized, links, groups |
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
| `worktrees.js` | `git worktree` parsing, `place`, `spaceOf` |
| `adoption.js` | adoption labels and ids, fresh mark, `adoptionNesting`, `pendingSpaces` |
| `fr.js` | fr search arguments and parsing, `mergeMachines`, `sessionKey` |
| `resume.js` | resume planning, session modes |
| `fork.js` | fork and resume argv, session ids |
| `tools.js` | `ez`/`fr` detection (`TOOLS`, `detect`, `makeTools`), machine env |
