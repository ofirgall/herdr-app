/**
 * The machine's `herdr-app` layout document: spaces → tabs → a tree of nodes
 * whose blocks point at terminal addresses. Read only: the app never writes the layout.
 */
import type { Core } from "./core";

export interface TabInfo {
  id: string;
  name: string;
  /** Terminal addresses in tree order (blocks, then floating blocks), no duplicates. */
  terminals: string[];
  /** The focused pane's block id, as the document has it. */
  focused?: string;
  /** The terminal address in the focused block, when it holds one (what the phone marks). */
  focusedTerminal?: string;
  /** The zoomed pane or group (the document's `zoomed`, `outer`), when the tab has one. */
  zoom?: Zoom;
  /** Terminals the computer put away (a hidden or minimized pane, or under one), still running. Absent when none. */
  hidden?: string[];
  /** Terminals behind another child of a stack (not the shown one). Absent when none. */
  behind?: string[];
  /** Web panes (`@web` blocks) in tree order, floating ones included. Absent when the tab has none. */
  webs?: WebBlock[];
}

/** A tab's zoom: a pane (`kind: "pane"`) or a split group; `outer` is the group a pane was zoomed inside. */
export interface Zoom {
  id: string;
  kind: "pane" | "group";
  outer?: string;
}

/** A web pane: an `@web` block (`content: {mod: "@web", props: {url}}`, `props.path` also read, as webview.rs). */
export interface WebBlock {
  /** The block's id (qualified `mb-air/<id>` for another machine's document). */
  id: string;
  url: string;
  /** Put away on the computer (hidden or minimized); absent when shown. */
  hidden?: true;
}

/** A web pane with where it sits: its tab, its space, and the machine of another machine's space. */
export interface WebPane extends WebBlock {
  tab: string;
  space: string;
  machine?: string;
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

export const WEB_MOD = "@web";

/** The page an `@web` block's props name (`url`, else `path`), "" without one. */
export function webUrlOf(content: any): string {
  if (!content || typeof content !== "object" || content.mod !== WEB_MOD) return "";
  const p = content.props;
  return (typeof p?.url === "string" && p.url) || (typeof p?.path === "string" && p.path) || "";
}

/** The `@web` blocks under a node, in tree order (children, stacks, floating blocks); one per block id. */
export function nodeWebs(node: any, out: WebBlock[] = []): WebBlock[] {
  if (!node || typeof node !== "object") return out;
  const add = (n: any) => {
    const url = webUrlOf(n?.content);
    const id = str(n?.id);
    if (url && !out.some((w) => w.id === id && w.url === url)) out.push({ id, url });
  };
  if (node.type === "block") add(node);
  if (Array.isArray(node.children)) for (const c of node.children) nodeWebs(c, out);
  if (Array.isArray(node.floating)) {
    for (const f of node.floating) {
      if (f?.type !== "block") add(f); // a floating block may leave out its type
      nodeWebs(f, out);
    }
  }
  return out;
}

/** A node put away by `pane.minimize` or hidden (`minimized: true`, or an older build's shrunk form, counts too). */
const putAway = (n: any): boolean => n?.hidden === true || (n?.minimized !== undefined && n.minimized !== null && n.minimized !== false);

interface Pane { id: string; terminal?: string; web?: boolean; hidden: boolean; behind: boolean }

/** The blocks of a tree in tree order with whether they are put away or behind another stack child; also finds a node by id. */
function paneStates(root: any): { panes: Pane[]; nodes: Map<string, any> } {
  const panes: Pane[] = [];
  const nodes = new Map<string, any>();
  const visit = (n: any, hidden: boolean, behind: boolean, isFloat: boolean) => {
    if (!n || typeof n !== "object") return;
    if (typeof n.id === "string" && n.id && !nodes.has(n.id)) nodes.set(n.id, n);
    const away = hidden || putAway(n);
    if (n.type === "block" || (isFloat && n.type !== "row" && n.type !== "column" && n.type !== "stack")) {
      const terminal = typeof n.content?.terminal === "string" && n.content.terminal ? n.content.terminal : undefined;
      panes.push({ id: str(n.id), terminal, web: !!webUrlOf(n.content), hidden: away, behind });
    }
    if (Array.isArray(n.children)) {
      let shown: any;
      if (n.type === "stack") {
        const open = n.children.filter((c: any) => c && typeof c === "object" && !putAway(c));
        shown = open.find((c: any) => c.id === n.active) ?? open[0];
      }
      for (const c of n.children) visit(c, away, behind || (n.type === "stack" && c !== shown), false);
    }
    if (Array.isArray(n.floating)) for (const f of n.floating) visit(f, away, behind, true);
  };
  visit(root, false, false, false);
  return { panes, nodes };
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
        const { panes, nodes } = paneStates(t.root);
        if (typeof t.focused === "string") {
          tab.focused = t.focused;
          const at = panes.find((p) => p.id === t.focused)?.terminal;
          if (at) tab.focusedTerminal = at;
        }
        if (typeof t.zoomed === "string" && t.zoomed) {
          const node = nodes.get(t.zoomed);
          tab.zoom = { id: t.zoomed, kind: node && node.type !== "block" ? "group" : "pane", ...(typeof t.outer === "string" && t.outer ? { outer: t.outer } : {}) };
        }
        const hidden = panes.filter((p) => p.terminal && p.hidden).map((p) => p.terminal!);
        if (hidden.length) tab.hidden = [...new Set(hidden)];
        const behind = panes.filter((p) => p.terminal && p.behind && !p.hidden).map((p) => p.terminal!);
        if (behind.length) tab.behind = [...new Set(behind)];
        const webs = nodeWebs(t.root);
        const hiddenWebs = new Set(panes.filter((p) => p.web && p.hidden).map((p) => p.id));
        if (webs.length) tab.webs = webs.map((w) => (hiddenWebs.has(w.id) ? { ...w, hidden: true as const } : w));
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
      tabs: s.tabs.map((t) => ({
        ...t, id: q(t.id), terminals: t.terminals.map(q), ...(t.focused ? { focused: q(t.focused) } : {}),
        ...(t.focusedTerminal ? { focusedTerminal: q(t.focusedTerminal) } : {}),
        ...(t.zoom ? { zoom: { ...t.zoom, id: q(t.zoom.id), ...(t.zoom.outer ? { outer: q(t.zoom.outer) } : {}) } } : {}),
        ...(t.hidden ? { hidden: t.hidden.map(q) } : {}), ...(t.behind ? { behind: t.behind.map(q) } : {}),
        ...(t.webs ? { webs: t.webs.map((w) => ({ ...w, id: q(w.id) })) } : {}),
      })),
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

/** Every web pane of the layout, with its tab, space and (for another machine's space) machine. */
export function webPanes(layout: Layout): WebPane[] {
  const out: WebPane[] = [];
  for (const space of layout.spaces) {
    for (const tab of space.tabs) {
      for (const w of tab.webs ?? []) out.push({ ...w, tab: tab.id, space: space.id, ...(space.machine ? { machine: space.machine } : {}) });
    }
  }
  return out;
}

/** The web pane with this (qualified) block id, if the layout has it. */
export function findWeb(layout: Layout, id: string): WebPane | undefined {
  return webPanes(layout).find((w) => w.id === id);
}
