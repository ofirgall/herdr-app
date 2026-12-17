/**
 * What a space is called when the layout has no name for it, the same rule as the desktop's
 * `space_name` (src/model.rs): its first terminal's checkout (git's top, else the terminal's
 * folder), else the space's folder; the folder's last part, `~` for the home folder.
 */
import type { TerminalRecord } from "../core/events";
import { cwdOf } from "../core/labels";
import type { SpaceInfo } from "../core/layout";
import type { GitSource } from "./tree-inputs";

const folderName = (folder: string) => folder.split(/[/\\]/).filter(Boolean).pop() ?? folder;

/** A home folder (`/Users/x`, `/home/x`, `/root`, `C:\\Users\\x`): the phone is not told the machine's home. */
const isHome = (folder: string) => /^(\/Users\/[^/]+|\/home\/[^/]+|\/root|[A-Za-z]:\\Users\\[^\\]+)[/\\]?$/.test(folder);

export function spaceTitle(space: SpaceInfo, records: ReadonlyMap<string, TerminalRecord> = new Map(), git?: GitSource): string {
  if (space.name) return space.name;
  const first = space.tabs.flatMap((t) => t.terminals)[0];
  const rec = first ? records.get(first) : undefined;
  const cwd = rec ? cwdOf(rec) : "";
  const folder = (cwd && (git?.top?.(space.id, cwd) || cwd)) || space.folder;
  if (!folder || isHome(folder)) return "~";
  return folderName(folder);
}
