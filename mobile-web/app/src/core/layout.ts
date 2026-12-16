/**
 * The machine's `herdr-app` layout document: spaces → tabs → a tree of nodes
 * whose blocks point at terminal addresses. Read only: this app never calls `doc.set`.
 */
import type { Core } from "./core";

export interface TabInfo {
  id: string;
  name: string;
  /** Terminal addresses in tree order (blocks, then floating blocks), no duplicates. */
  terminals: string[];
  focused?: string;
}

export interface SpaceInfo {
  /** For a space of another machine (read through this core): `<machine>/<id>`. */
  id: string;
  name: string;
  folder: string;
  tabs: TabInfo[];
  /**
   * The machine whose document holds the space, when it is not the core's own (`mb-air`). Its
   * ids and terminal addresses are qualified with `mb-air/`, as the desktop does (src/mirror.rs).
   */
  machine?: string;
}

export interface Layout {
  /** The document's version, 0 when the machine has none. */
  version: number;
  spaces: SpaceInfo[];
}

export const EMPTY_LAYOUT: Layout = { version: 0, spaces: [] };

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Terminal addresses under a node (a block's `content.terminal`, children, stacks, floating blocks). */
export function nodeTerminals(node: any, out: string[] = []): string[] {
  if (!node || typeof node !== "object") return out;
  const add = (a: unknown) => { if (typeof a === "string" && a && !out.includes(a)) out.push(a); };
  if (node.type === "block") add(node.content?.terminal);
  if (Array.isArray(node.children)) for (const c of node.children) nodeTerminals(c, out);
  if (Array.isArray(node.floating)) {
    for (const f of node.floating) {
      add(f?.content?.terminal);
      nodeTerminals(f, out);
    }
  }
  return out;
}

/** Parses a document value; unknown fields are ignored, `null`/garbage gives an empty layout. */
export function parseLayout(value: unknown, version = 0): Layout {
  const spaces: SpaceInfo[] = [];
  const list = (value as any)?.spaces;
  if (Array.isArray(list)) {
    for (const s of list) {
      if (!s || typeof s !== "object") continue;
      const tabs: TabInfo[] = [];
      for (const t of Array.isArray(s.tabs) ? s.tabs : []) {
        if (!t || typeof t !== "object") continue;
        const tab: TabInfo = { id: str(t.id), name: str(t.name) || str(t.root?.title), terminals: nodeTerminals(t.root) };
        if (typeof t.focused === "string") tab.focused = t.focused;
        tabs.push(tab);
      }
      spaces.push({ id: str(s.id), name: str(s.name), folder: str(s.folder), tabs });
    }
  }
  return { version, spaces };
}

/** Reads the machine's document once. `onMachine`: a machine name to read through this core. */
export async function readLayout(core: Pick<Core, "call">, onMachine?: string | null): Promise<Layout> {
  const r = await core.call("doc.get", { name: "herdr-app", on: onMachine ?? null });
  return parseLayout(r?.value, typeof r?.version === "number" ? r.version : 0);
}

/** `mb-air/<id>`: an id or address of another machine's document, as this core names it (mirror.rs `qualify`). */
export const qualify = (id: string, machine?: string | null): string => (machine && id ? `${machine}/${id}` : id);

/** The id as the machine's own document has it (mirror.rs `local`). */
export function localId(id: string, machine?: string | null): string {
  return machine && id.startsWith(`${machine}/`) ? id.slice(machine.length + 1) : id;
}

/** Another machine's document as this core sees it: ids and terminals qualified, spaces marked with the machine. */
export function qualifyLayout(layout: Layout, machine: string): Layout {
  const q = (id: string) => qualify(id, machine);
  return {
    version: layout.version,
    spaces: layout.spaces.map((s) => ({
      ...s, id: q(s.id), machine,
      tabs: s.tabs.map((t) => ({ ...t, id: q(t.id), terminals: t.terminals.map(q), ...(t.focused ? { focused: q(t.focused) } : {}) })),
    })),
  };
}

/** Where a terminal sits in the layout, if anywhere. */
export function locate(layout: Layout, address: string): { space: SpaceInfo; tab: TabInfo } | undefined {
  for (const space of layout.spaces) {
    for (const tab of space.tabs) if (tab.terminals.includes(address)) return { space, tab };
  }
  return undefined;
}
