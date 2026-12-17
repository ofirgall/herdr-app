// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { InfoButton, InfoSheet } from "../../src/ui/info";
import type { BuildInfo } from "../../src/build-info";
import { $, byText, click, mount } from "./render";
import { makeServices, until } from "./setup";

const current: BuildInfo = { version: "0.0.0", commit: "d61a364", dirty: true, tag: "v0.1.18-59-gd61a364", time: "2026-12-16T21:00:00.000Z" };

describe("about sheet", () => {
  it("shows version, build time, commit and tag, and says when this is the newest build", async () => {
    const { root } = await mount(makeServices({}).services, <InfoSheet onClose={() => {}} current={current} fetchBuild={async () => ({ ...current })} />);
    await until(() => /newest version/.test(root.textContent ?? ""), "checked");
    const text = root.textContent ?? "";
    expect(text).toContain("0.0.0");
    expect(text).toContain("d61a364 (modified)");
    expect(text).toContain("v0.1.18-59-gd61a364");
    expect($(root, "[data-testid=build-time]")!.textContent).not.toBe("unknown");
    expect(byText(root, "button", "Check for update")).toBeTruthy();
  });

  it("offers Update when the server has another build, and Reload always", async () => {
    const update = vi.fn(async () => {});
    const reload = vi.fn();
    const { root } = await mount(makeServices({}).services, <InfoSheet onClose={() => {}} current={current} update={update} reload={reload}
      fetchBuild={async () => ({ ...current, commit: "abc1234", dirty: false, time: "2026-12-17T09:00:00.000Z" })} />);
    await until(() => !!byText(root, "button", "Update"), "update offered");
    expect(root.textContent).toContain("abc1234");
    await click(byText(root, "button", "Update"));
    expect(update).toHaveBeenCalledOnce();
    await click(byText(root, "button", "Reload"));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("says so when it can't reach the server", async () => {
    const { root } = await mount(makeServices({}).services, <InfoSheet onClose={() => {}} current={current} fetchBuild={async () => null} />);
    await until(() => /Couldn't check/.test(root.textContent ?? ""), "unknown");
  });
});

describe("(i) button", () => {
  it("glows when the server has another build, and stays plain when it has this one", async () => {
    const newer = await mount(makeServices({}).services, <InfoButton current={current} fetchBuild={async () => ({ ...current, commit: "abc1234", time: "2026-12-17T09:00:00.000Z" })} />);
    await until(() => !!$(newer.root, ".info-btn.has-update"), "glows");
    expect($(newer.root, ".info-btn")!.getAttribute("aria-label")).toBe("About this app, update available");

    const same = await mount(makeServices({}).services, <InfoButton current={current} fetchBuild={async () => ({ ...current })} />);
    await new Promise((r) => setTimeout(r, 20));
    expect($(same.root, ".info-btn")!.classList.contains("has-update")).toBe(false);
  });

  it("a failed check leaves it as it was", async () => {
    const fetchBuild = vi.fn(async () => null);
    const { root } = await mount(makeServices({}).services, <InfoButton current={current} fetchBuild={fetchBuild} />);
    await until(() => fetchBuild.mock.calls.length > 0, "checked");
    expect($(root, ".info-btn")!.classList.contains("has-update")).toBe(false);
  });

  it("checks again on its interval and starts glowing when a build lands", async () => {
    let server: BuildInfo = { ...current };
    const { root } = await mount(makeServices({}).services, <InfoButton current={current} everyMs={15} fetchBuild={async () => server} />);
    await new Promise((r) => setTimeout(r, 20));
    expect($(root, ".info-btn.has-update")).toBeFalsy();
    server = { ...current, commit: "abc1234" };
    await until(() => !!$(root, ".info-btn.has-update"), "glows after the next check");
  });
});
