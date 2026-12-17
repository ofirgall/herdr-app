/**
 * Where the checkouts are (branch per space and per agent). Batch C sets it from the host's `places`;
 * until then only demo mode does. Without it the PR sheet finds no agents on a branch and the
 * Terminal header shows no branch.
 */
import { signal } from "@preact/signals";
import type { GitSource, HostTree } from "../model/tree-inputs";

export const gitSource = signal<GitSource | undefined>(undefined);

/** Creating rows and watched commands from the host (set by `HostWiring`, read by `useTree`). */
export const treeHost = signal<HostTree | undefined>(undefined);

/** The branch of an agent's own checkout, if known. */
export function agentBranch(address: string): string | undefined {
  const b = gitSource.value?.agent?.(address)?.branch;
  return b && b !== "(detached)" ? b : undefined;
}

/** Opens a link in the browser (tests replace `opener`). */
export const opener = { open: (url: string): void => { window.open(url, "_blank", "noopener,noreferrer"); } };
