/**
 * Every name the host takes from the shared agent model (`@herdr/agent-model`, design A1/A2).
 * The data feature files import from here, never from the package directly, so a rename in the
 * package is fixed in one place. `A1` lists what the host expects; test/data/conventions.test.ts
 * fails when an export is missing.
 */
export * as peek from "@herdr/agent-model/peek.js";
export * as reader from "@herdr/agent-model/reader.js";
export * as subagents from "@herdr/agent-model/subagents.js";
export * as shells from "@herdr/agent-model/shells.js";
export * as lineage from "@herdr/agent-model/lineage.js";
export * as ez from "@herdr/agent-model/ez.js";
export * as newSpace from "@herdr/agent-model/new-space.js";
export * as worktrees from "@herdr/agent-model/worktrees.js";
export * as fr from "@herdr/agent-model/fr.js";
export * as resume from "@herdr/agent-model/resume.js";
export * as fork from "@herdr/agent-model/fork.js";
export * as notify from "@herdr/agent-model/notify.js";
export * as prPoller from "@herdr/agent-model/pr-poller.js";
export * as pullRequests from "@herdr/agent-model/pull-requests.js";
export * as prBudget from "@herdr/agent-model/pr-budget.js";
export * as docs from "@herdr/agent-model/docs.js";
export * as adoption from "@herdr/agent-model/adoption.js";
export * as toolsModel from "@herdr/agent-model/tools.js";

// The constants the host reads most, flat.
export { DOCS, pick } from "@herdr/agent-model/docs.js";
export { WATCH_LABEL, DONE, CMD, sentinel, parseDone, titleFor, body } from "@herdr/agent-model/notify.js";
export { forksFile } from "@herdr/agent-model/lineage.js";
export { sessionsFile } from "@herdr/agent-model/resume.js";
export { LABELS, newAdoptionId, adoptionLabels } from "@herdr/agent-model/adoption.js";
export { makeTools, machineEnvArgs, parseMachineEnv } from "@herdr/agent-model/tools.js";

/** The exports the host uses, by package module (design A1). */
export const A1: Record<string, string[]> = {
  peek: ["parsePeek", "modelName", "tokens", "plain", "PEEK_BYTES", "relocatedTranscript"],
  reader: ["makeReader"],
  subagents: ["subagentDir", "parseMeta", "reconcile", "history", "prune"],
  shells: ["ShellLog", "reconcileShells"],
  lineage: ["parseForks", "lineageOf", "linkLabel", "isRunning", "forksFile"],
  ez: ["jobListArgs", "parseJobs", "newDone", "newFailures", "running", "repoArgs", "workspaceArgs", "branchArgs", "addArgs", "sessionNewArgs", "parseRepos", "parseWorkspace", "parseBranches", "madePath", "ezError"],
  "new-space": ["plan", "tiles", "branchError", "mergeProjects", "suggestBranch", "spaceAt"],
  worktrees: ["worktreeListArgs", "parseWorktrees", "lastCommitArgs", "parseLastCommit", "spaceOf"],
  fr: ["searchArgs", "refreshArgs", "parseSessions", "parseTotal", "facets", "turns", "sessionKey", "mergeMachines"],
  resume: ["sessionsFile", "parseModes", "runningTerminal", "plan"],
  fork: ["forkArgv", "sessionId", "forkName"],
  notify: ["WATCH_LABEL", "DONE", "CMD", "sentinel", "parseDone", "titleFor", "body"],
  "pr-poller": ["makePoller"],
  "pull-requests": ["shouldPoll", "nextLease", "fit"],
  docs: ["DOCS", "pick"],
  adoption: ["LABELS", "newAdoptionId", "adoptionLabels"],
  tools: ["makeTools", "machineEnvArgs", "parseMachineEnv"],
};
