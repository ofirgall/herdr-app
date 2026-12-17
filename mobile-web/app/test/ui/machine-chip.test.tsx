// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { MachineChip } from "../../src/ui/components";
import type { OpenFn } from "../../src/ui/services";
import { $, mount } from "./render";
import { config, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); location.hash = ""; });

async function chip(names: string[], open?: OpenFn) {
  const s = makeServices(Object.fromEntries(names.map((n) => [n, {}])), { configs: names.map((n) => config(n)), ...(open ? { open } : {}) });
  const m = await mount(s.services, <MachineChip />);
  cleanup.push(m.unmount, () => s.services.machines.dispose());
  return { ...s, ...m };
}
const dot = (root: HTMLElement) => $(root, ".chip-dot")!.getAttribute("data-tone");
const never: OpenFn = () => new Promise(() => {});

describe("machine chip", () => {
  it("green with the machine's name when its one machine is connected", async () => {
    const { root } = await chip(["lab"]);
    await until(() => dot(root) === "ok", "green");
    expect($(root, ".name")!.textContent).toBe("lab");
  });

  it("orange while connecting, with 'N machines'", async () => {
    const { root } = await chip(["a", "b"], never);
    expect(dot(root)).toBe("warn");
    expect($(root, ".name")!.textContent).toBe("2 machines");
  });

  it("pink when any machine is unreachable", async () => {
    const { root } = await chip(["a", "b"], async () => { throw new Error("nope"); });
    await until(() => dot(root) === "bad", "pink");
  });

  it("opens Machines", async () => {
    const { root } = await chip(["lab"]);
    expect($(root, ".machine-chip")!.getAttribute("href")).toBe("#/machines");
  });
});
