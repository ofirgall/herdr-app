// @vitest-environment jsdom
/** A pin made in the Inbox is the same pin the Chats tab's Pinned card shows (both are herdr.conversations). */
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeAll, expect, it } from "vitest";
import { App } from "../../src/ui/App";
import { closeAllSheets } from "../../src/ui/sheets";
import { chatsUi } from "../../src/ui/use-chats";
import { agentRecord, config, makeServices, until } from "./setup";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); history.replaceState(null, "", "#/"); chatsUi.value = { days: 14, more: {} }; });
const $ = (r: ParentNode, s: string) => r.querySelector(s) as HTMLElement | null;
const $$ = (r: ParentNode, s: string) => [...r.querySelectorAll(s)] as HTMLElement[];
const fire = (el: Element, type: string, x: number) => act(() => { el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: 100, pointerId: 1, isPrimary: true, button: 0 })); });

it("pinning a running agent by swipe in the Inbox shows it in Chats' Pinned card; unpinning in Chats clears the Inbox pin", async () => {
  const store = { value: null as any, version: 0, writes: [] as any[] };
  history.replaceState(null, "", "#/inbox");
  const s = makeServices({ vps: { terminals: [{ ...agentRecord("t1", "working", { cwd: "/w/app" }), session: { agent: "claude", id: "a" } }], setup: (p) => {
    p.on("doc.get", (q: any) => (q.name === "herdr.conversations" ? { value: store.value, version: store.version } : { value: null, version: 0 }));
    p.on("doc.set", (q: any) => { store.value = q.value; store.version++; store.writes.push(q.value); return { version: store.version }; });
  } } }, { configs: [config("vps")] });
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<App services={s.services} createView={() => { throw new Error("no terminal"); }} />, root); });
  cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => s.services.machines.dispose());
  await until(() => !!$(root, '.arow[data-address="t1"]'), "inbox row");
  const row = () => $(root, '.arow[data-address="t1"]')!;
  await fire(row(), "pointerdown", 250); await fire(row(), "pointermove", 200); await fire(row(), "pointermove", 150); await fire(row(), "pointerup", 150);
  await until(() => store.writes.length === 1, "pin written");
  await act(() => { location.hash = "#/"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
  await until(() => $$(root, "[data-testid=chat-card] .sname")[0]?.textContent === "Pinned", "Pinned card");
  const pinned = $$(root, "[data-testid=chat-card]")[0]!;
  expect($$(pinned, ".crow").length).toBe(1);
  // and the other way: unpin from the Chats action sheet, the Inbox row loses its mark
  await act(() => { $(pinned, ".crow")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  await act(() => { ($$(root, ".sheet .menu-item").find((b) => b.textContent!.trim() === "Unpin")!).click(); });
  await until(() => store.writes.length === 2, "unpinned");
  await act(() => { location.hash = "#/inbox"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
  await until(() => !!row(), "inbox again");
  expect($(row(), ".pin")).toBeNull();
});
