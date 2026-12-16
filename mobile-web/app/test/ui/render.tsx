import type { ComponentChildren } from "preact";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ServicesContext, type Services } from "../../src/ui/services";

/** Renders inside the services context; returns the root and an unmount. */
export async function mount(services: Services, ui: ComponentChildren) {
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<ServicesContext.Provider value={services}>{ui}</ServicesContext.Provider>, root); });
  return {
    root,
    /** Effects' cleanups run inside act (Preact may defer them otherwise). */
    unmount: () => act(() => { render(null, root); root.remove(); }),
  };
}

export const $ = (root: ParentNode, sel: string) => root.querySelector(sel) as HTMLElement | null;
export const $$ = (root: ParentNode, sel: string) => [...root.querySelectorAll(sel)] as HTMLElement[];
export const byText = (root: ParentNode, sel: string, text: string | RegExp) =>
  $$(root, sel).find((e) => (typeof text === "string" ? e.textContent?.trim() === text : text.test(e.textContent ?? ""))) ?? null;

export async function click(el: Element | null) {
  if (!el) throw new Error("nothing to click");
  await act(() => { (el as HTMLElement).click(); });
}

/** Sets an input's value as typing does (fires `input`). */
export async function typeInto(el: Element | null, value: string) {
  if (!el) throw new Error("no input");
  await act(() => {
    (el as HTMLInputElement).value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
