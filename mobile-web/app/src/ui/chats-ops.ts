/**
 * What a person can do to a conversation from the phone, each one change to the machine's
 * `herdr.conversations` through the shared `with*` writers (compare-and-set, `core/doc-write.ts`), or
 * a call on the core (closing the pane of an archived running chat).
 */
import type { Card } from "@herdr/agent-model/conversations.js";
import { chatKey, newGroupId, withArchived, withChatGroupMinimized, withChatGroupOrder, withRenamedAutoGroup, withRenamedChatGroup, withoutChatGroup, withMoveToGroup, withNewChatGroup, withParent, withPin, withTitle, withUnarchived, withUnpin } from "@herdr/agent-model/conversations-doc.js";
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
    newGroup: (slot: Slot | undefined, name: string) => { const id = newGroupId(); return run(slot, (v) => withNewChatGroup(v, { id, name }), `Created ${name}`); },
    /** Renaming an automatic group makes it the person's own, holding the repo's current top-level chats. */
    renameGroup(slot: Slot | undefined, card: Card, name: string) {
      if (card.kind === "repo") {
        const id = newGroupId();
        const members = card.rows.filter((r: any) => r.kind === "chat" && r.depth === 0 && r.organisable).map((r: any) => r.key as string);
        return run(slot, (v) => withRenamedAutoGroup(v, card.group!, id, name, members));
      }
      return run(slot, (v) => withRenamedChatGroup(v, card.group!, name));
    },
    deleteGroup: (slot: Slot | undefined, card: Card) => run(slot, (v) => withoutChatGroup(v, card.group!), `Deleted ${card.title}`),
    minimize: (slot: Slot | undefined, card: Card, on: boolean) => run(slot, (v) => withChatGroupMinimized(v, card.group!, on, { name: card.title })),
    /** Moves the group one place up or down among the machine's group cards. */
    moveGroup(slot: Slot | undefined, cards: readonly Card[], card: Card, by: -1 | 1) {
      const list = cards.filter((k) => k.machine === card.machine && (k.kind === "group" || k.kind === "repo"));
      const at = list.findIndex((k) => k.id === card.id);
      const to = at + by;
      if (at < 0 || to < 0 || to >= list.length) return Promise.resolve(false);
      const order = list.map((k) => (k.kind === "repo" ? { id: k.group!, name: k.title } : k.group!));
      [order[at], order[to]] = [order[to]!, order[at]!];
      return run(slot, (v) => withChatGroupOrder(v, order));
    },
    /** Resuming clears the archive mark (a failed clear does not undo the resume). */
    clearArchive: (slot: Slot | undefined, row: ChatRow) => (row.archived !== null ? run(slot, (v) => withUnarchived(v, row.key)) : Promise.resolve(true)),
  };
}

/** The key of a chat from an agent and session id (the document's). */
export { chatKey };
