// @vitest-environment jsdom
import { act } from "preact/test-utils";
import { render } from "preact";
import { describe, expect, it } from "vitest";
import { useSubscription } from "../../src/ui/hooks";

describe("useSubscription", () => {
  it("shows a change made between the first render and the subscription", async () => {
    let value = "before";
    const listeners = new Set<() => void>();
    const source = { subscribe(cb: () => void) { listeners.add(cb); value = "after"; return () => listeners.delete(cb); } };
    function View() { useSubscription(source); return <span>{value}</span>; }
    const root = document.createElement("div");
    await act(() => { render(<View />, root); });
    expect(root.textContent).toBe("after");
  });
});
