/** A scripted local command runner for the project-data tests: exact "cmd arg arg" keys, mutable, ENOENT otherwise. */
import type { CommandRunner, RunResult } from "../../src/runner.ts";

export type Answer = Partial<RunResult> | string;
export type ScriptedRunner = CommandRunner & { calls: string[]; table: Record<string, Answer> };

export function scriptedRunner(table: Record<string, Answer> = {}): ScriptedRunner {
  const calls: string[] = [];
  const run = (async (cmd: string, args: string[]) => {
    const key = [cmd, ...args].join(" ");
    calls.push(key);
    const hit = run.table[key];
    if (hit === undefined) return { code: null, stdout: "", stderr: "", error: "ENOENT" } as RunResult;
    return typeof hit === "string" ? { code: 0, stdout: hit, stderr: "" } : { code: 0, stdout: "", stderr: "", ...hit };
  }) as ScriptedRunner;
  run.calls = calls;
  run.table = table;
  return run;
}

/** The version probes every data test needs so ez, fr, git and gh count as installed. */
export const TOOLS: Record<string, Answer> = {
  "git --version": "git version 2.43.0", "gh --version": "gh version 2.45.0", "gh auth status": "",
  "ez --version": "ez 1.5.0", "fr --version": "fr 2.20.0",
};

/** The four ref reads of one folder (`git -C <folder> ...`). */
export function gitReads(folder: string, o: { top?: string; common: string; head?: string | null; counts?: string | null }): Record<string, Answer> {
  const g = (a: string) => `git -C ${folder} ${a}`;
  return {
    [g("rev-parse --path-format=absolute --show-toplevel")]: `${o.top ?? folder}\n`,
    [g("rev-parse --path-format=absolute --git-common-dir")]: `${o.common}\n`,
    [g("symbolic-ref -q HEAD")]: o.head === null ? { code: 1 } : `${o.head ?? "refs/heads/main"}\n`,
    [g("rev-list --left-right --count HEAD...@{upstream}")]: o.counts === null ? { code: 128, stderr: "fatal: no upstream configured" } : `${o.counts ?? "0\t0"}\n`,
  };
}
