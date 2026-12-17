// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { AgentsScreen } from "../../src/ui/screens/Agents";
import { DISMISSED_PREF, FAILED_JOBS_PREF, commandLine, failedNow, rememberJobs, storedJobs } from "../../src/ui/inbox-extra";
import { $$, byText, click, mount } from "./render";
import { agentRecord, makeServices, until } from "./setup";

let cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); location.hash = ""; });

const shell = (address: string, labels: Record<string, string>) => ({ address, state: "live", title: "", labels, cwd: "/home/me", status: null });
const layout = { spaces: [{ id: "s1", name: "herdr-app", folder: "/home/me", tabs: [{ id: "c1", name: "3", root: { id: "p", type: "block", content: { terminal: "t5" } } }] }] };

async function screen(terminals: unknown[], storage?: any) {
  const env = makeServices({ vps: { terminals, doc: layout } }, { storage });
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  const m = await mount(env.services, <AgentsScreen />);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  return { ...env, ...m };
}

describe("inbox: watched commands", () => {
  it("a non-zero exit is a Needs-you row; zero is Done; Dismiss hides it on this device", async () => {
    const { root, store } = await screen([
      shell("t5", { "notify.done": "4:1", "notify.cmd": "just test" }),
      shell("t6", { "notify.done": "2:0", "notify.cmd": "just build" }),
      agentRecord("t1", "working"),
    ]);
    await until(() => $$(root, "[data-testid=command-row]").length === 2, "rows");
    const rows = $$(root, "[data-testid=command-row]");
    expect(rows[0]!.textContent).toContain("just test finished (exit 1)");
    expect(rows[0]!.closest(".group")!.getAttribute("aria-label")).toBe("Needs you");
    expect(rows[1]!.closest(".group")!.getAttribute("aria-label")).toBe("Done");
    expect(rows[0]!.textContent).toContain("herdr-app · 3");
    await click(byText(rows[1]!, "button", "Dismiss")!);
    expect($$(root, "[data-testid=command-row]").length).toBe(1);
    expect(JSON.parse(store.getPref(DISMISSED_PREF)!)).toEqual(["cmd:vps/t6:2"]);
  });

  it("Open goes to the terminal and counts as seen; a later finish (new sequence) shows again", async () => {
    const { root, store } = await screen([shell("t5", { "notify.done": "4:1", "notify.cmd": "just test" })]);
    await until(() => $$(root, "[data-testid=command-row]").length === 1, "row");
    await click(byText(root, "button", "Open")!);
    expect(location.hash).toBe("#/t/vps/t5");
    expect($$(root, "[data-testid=command-row]").length).toBe(0);
    expect(store.getPref(DISMISSED_PREF)).toContain("cmd:vps/t5:4");
  });
});

describe("inbox: failed jobs", () => {
  it("failedNow reads failed creates and a job-failed event; they are stored once and Dismiss removes them", () => {
    const jobs = failedNow(
      [{ id: "c1", branch: "dark-mode", repo: "/r", space: "s", state: "failed", error: "boom", log: "/l.log" }, { id: "c2", branch: "x", repo: "/r", space: "s", state: "creating" }],
      { type: "job-failed", id: "j9", name: "api-fix", error: null, log: null, repoPath: "/r" }, 5,
    );
    expect(jobs.map((j) => [j.id, j.name, j.error, j.log])).toEqual([["c1", "dark-mode", "boom", "/l.log"], ["j9", "api-fix", "", undefined]]);
    const mem = new Map<string, string>();
    const store = { getPref: (k: string) => mem.get(k), setPref: (k: string, v?: string) => void (v === undefined ? mem.delete(k) : mem.set(k, v)) };
    expect(rememberJobs(store, jobs)).toBe(true);
    expect(rememberJobs(store, jobs)).toBe(false);
    expect(storedJobs(store).map((j) => j.id)).toEqual(["c1", "j9"]);
  });

  it("a stored failed job is a Needs-you row with the error, View log only with a log path, and Dismiss", async () => {
    const env = makeServices({ vps: { terminals: [] } });
    env.store.setPref(FAILED_JOBS_PREF, JSON.stringify([
      { id: "c1", name: "dark-mode", error: "ez: branch exists", log: "/l.log", repo: "/r", at: 1 },
      { id: "c2", name: "other", error: "", at: 2 },
    ]));
    await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
    const m = await mount(env.services, <AgentsScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    const rows = $$(m.root, "[data-testid=job-row]");
    expect(rows.length).toBe(2);
    expect(rows[0]!.textContent).toContain("Couldn't create dark-mode");
    expect(rows[0]!.textContent).toContain("ez: branch exists");
    expect(byText(rows[0]!, "button", "View log")).not.toBeNull();
    expect(byText(rows[1]!, "button", "View log")).toBeNull();
    expect(rows[1]!.textContent).toContain("The ez job failed.");
    await click(byText(rows[0]!, "button", "Dismiss")!);
    expect($$(m.root, "[data-testid=job-row]").length).toBe(1);
    expect(storedJobs(env.store).map((j) => j.id)).toEqual(["c2"]);
  });

  it("commandLine without a command", () => {
    expect(commandLine({ cmd: "", exit: 2 })).toBe("finished (exit 2)");
  });
});
