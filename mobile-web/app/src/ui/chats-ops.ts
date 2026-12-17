/**
 * What a person can do to a conversation from the phone, each one change to the machine's
 * `herdr.conversations` through the shared `with*` writers (compare-and-set, `core/doc-write.ts`), or
 * a call on the core (closing the pane of an archived running chat).
 */
import { chatKey, newGroupId, withArchived, withMoveToGroup, withNewChatGroup, withParent, withPin, withTitle, withUnarchived, withUnpin } from "@herdr/agent-model/conversations-doc.js";
import type { ChatRow } from "@herdr/agent-model/conversations.js";
import { NewerSchemaError } from "../core/doc-write";
import type { MachineManager } from "../core";
import type { ChatsFeed } from "./chats-feed";
import type { Slot } from "../model/chats";
import { toast } from "./toasts";

export const errorText = (e: unknown): string => (e instanceof NewerSchemaError ? `${e.message}` : e instanceof Error ? e.message : String(e));

export interface OpsDeps { chats: ChatsFeed; machines: MachineManager }

/** Whether a row can be organised (pinned, nested, moved, renamed, archived): it has a session. */
export const organisable = (row: ChatRow): boolean => row.organisable;

/** Archiving a running chat asks first while the agent is working or blocked. */
export const busy = (row: ChatRow): boolean => row.running && (row.status === "working" || row.status === "blocked" || row.status === "error");

export function makeOps({ chats, machines }: OpsDeps) {
  /** Runs one write; a refusal is a toast and `false`. */
  const run = async (slot: Slot | undefined, write: (v: any) => any, done?: string): Promise<boolean> => {
    if (!slot) { toast("That machine is not connected", { error: true }); return false; }
    try {
      await chats.write(slot, write);
      if (done) toast(done);
      return true;
    } catch (e) {
      toast(errorText(e), { error: true });
      return false;
    }
  };
  return {
    run,
    pin: (slot: Slot | undefined, row: ChatRow) => run(slot, (v) => (row.pinned === null ? withPin(v, row.key, Date.now()) : withUnpin(v, row.key))),
    rename: (slot: Slot | undefined, row: ChatRow, title: string) => run(slot, (v) => withTitle(v, row.key, title)),
    /** `groupId` null: back to its automatic group. A nested chat is detached into the group (`detach`). */
    move: (slot: Slot | undefined, row: ChatRow, groupId: string | null, name?: string) =>
      run(slot, (v) => withMoveToGroup(v, row.key, groupId, { detach: row.parent !== null, ...(name ? { name } : {}) }), "Moved"),
    moveToNew: (slot: Slot | undefined, row: ChatRow, name: string) => {
      const id = newGroupId(); // made once, outside the update function
      return run(slot, (v) => withMoveToGroup(withNewChatGroup(v, { id, name }), row.key, id, { detach: row.parent !== null }), `Moved to ${name}`);
    },
    /** `parent`: a chat key to nest under, `false` to detach (top level), `null` for the fork lineage again. */
    nest: (slot: Slot | undefined, row: ChatRow, parent: string | false | null, done?: string) => run(slot, (v) => withParent(v, row.key, parent), done),
    unarchive: (slot: Slot | undefined, row: ChatRow) => run(slot, (v) => withUnarchived(v, row.key), "Restored"),
    /**
     * Archive: the mark first, then the pane is closed (`terminal.kill`) only when the mark was written; a failed close
     * leaves the chat marked but running, and a running chat always shows in its group.
     */
    async archive(slot: Slot | undefined, row: ChatRow): Promise<boolean> {
      if (!(await run(slot, (v) => withArchived(v, row.key, Date.now())))) return false;
      if (row.running && row.terminal && slot) {
        try {
          for (const address of row.terminals) await machines.get(slot.sessionId)?.call("terminal.kill", { terminal: address });
        } catch (e) {
          toast(`Archived, but the pane would not close: ${errorText(e)}`, { error: true });
          return true;
        }
      }
      toast("Archived");
      return true;
    },
    /** Resuming clears the archive mark (a failed clear does not undo the resume). */
    clearArchive: (slot: Slot | undefined, row: ChatRow) => (row.archived !== null ? run(slot, (v) => withUnarchived(v, row.key)) : Promise.resolve(true)),
  };
}

/** The key of a chat from an agent and session id (the document's). */
export { chatKey };
