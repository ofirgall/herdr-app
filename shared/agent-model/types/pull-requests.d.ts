export declare const PR_GLYPHS: {
    conflict: string;
    approved: string;
    changes: string;
    required: string;
    threads: string;
    bot_threads: string;
    ci_pass: string;
    ci_fail: string;
    ci_pending: string;
    queued: string;
    merged: string;
    draft: string;
};
/**
 * PRs of the doc by head branch: Map<branch, pr>. An open PR wins; a branch with none gets its
 * newest recently merged one (the doc keeps those for the pull-requests mod's `merged_hours`).
 * Default branches are left out.
 */
export declare function prsByBranch(value: any): Map<any, any>;
/**
 * The tokens of a PR, in the TUI's order: conflict, CI, threads (human, bot), review, then the
 * number. [{ kind, text, tone, tip }]; tone is a theme role the renderer colors. As in the TUI,
 * a merged or queued PR is settled: it carries only that signal and the number.
 */
export declare function prTokens(pr: any): any[];
/**
 * The branch an agent row looks its PR up by, or null when the space's header already shows it:
 * the agent's own checkout (its pane's folder) is on another branch than the space's (another
 * worktree, another repo). agentGit / spaceGit: main.js check() infos, or null (not a repo).
 */
export declare function agentPrBranch(agentGit: any, spaceGit: any): any;
/**
 * Who works on each branch: { [branch]: { agents: [address], spaces: [spaceId] } }. An agent counts
 * by its own checkout's branch, a space by its checkout's. Default branches and "(detached)" are
 * left out. agentGit / spaceGit: main.js check() infos, or null (not a repo). Published as the
 * shared value `tree-sidebar.branch-agents`, which the pull-requests panel's PR card reads.
 */
export declare function branchAgents({ agents, spaces, agentGit, spaceGit }: {
    agentGit: any;
    agents?: any[];
    spaceGit: any;
    spaces?: any[];
}): {};
export declare function shouldPoll(doc: any, me: any, now: any): boolean;
export declare function nextLease(me: any, now: any, ttl: any): {
    owner: any;
    expires: any;
};
export declare const MAX_DOC_BYTES = 900000;
/** Bytes of a string's UTF-8 encoding (no TextEncoder in the mod runtime). */
export declare function utf8Length(s: any): number;
export declare function fit(value: any, max?: number): any;
/**
 * The block height (layout px) for a fit: never taller than its content (`want`). It follows the
 * content while the block sits at the last fit (`last`) or is sized by weight; a block dragged
 * smaller stays so, and one dragged taller comes back to the content. Null: leave it.
 */
export declare function fitHeight(size: any, want: any, last: any): any;
