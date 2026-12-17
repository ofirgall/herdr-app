import { describe, expect, it } from "vitest";
import { EventLines, type TerminalRecord } from "../../src/core/events";
import { SeenWriter, agentRows, groupOf, groupRows, isAgent, programOf, sortRows } from "../../src/core/labels";
import { parseLayout } from "../../src/core/layout";

const enc = new TextEncoder();
const ev = (seq: number, type: string, terminal: string, data: unknown = {}) =>
  enc.encode(JSON.stringify({ method: "event", params: { seq, type, terminal, data } }) + "\n");

const agent = (address: string, state: string, turn = 0, seen?: number, extra: Partial<TerminalRecord> = {}): TerminalRecord => ({
  address, state: "live", title: "", status: { state, app: "claude-code" }, turn,
  labels: seen === undefined ? {} : { "herdr.seen": String(seen) }, ...extra,
});

const machine = { id: "m1", name: "vps" };

describe("which terminals are agents", () => {
  it("is a live terminal with a status word", () => {
    expect(isAgent(agent("t1", "idle"))).toBe(true);
    expect(isAgent({ address: "t2", state: "live", status: null })).toBe(false);
    expect(isAgent({ address: "t2", state: "live" })).toBe(false);
    expect(isAgent({ ...agent("t3", "idle"), state: "finished" })).toBe(false);
    expect(isAgent({ address: "t4", state: "live", status: "working" })).toBe(true); // older cores: a plain word
  });

  it("names the program from the agent's report, else from what runs", () => {
    expect(programOf(agent("t1", "idle"))).toBe("claude");
    expect(programOf({ address: "t", status: { state: "idle", app: "codex" } })).toBe("codex");
    expect(programOf({ address: "t", status: { state: "idle" }, foreground: { argv: ["/usr/bin/pi", "x"] } })).toBe("pi");
    const wrapped = ["zsh", "-lic", '"$@"; exec "$0" -li', "zsh", "codex", "--no-daemon", "task"];
    expect(programOf({ address: "t", status: { state: "idle" }, argv: wrapped })).toBe("codex");
    expect(programOf({ address: "t", status: { state: "idle" } })).toBe("");
  });
});

describe("grouping", () => {
  it("needs-you: blocked or error; working: working", () => {
    expect(groupOf(agent("t", "blocked", 3, 3))).toBe("needs-you");
    expect(groupOf(agent("t", "error"))).toBe("needs-you");
    expect(groupOf(agent("t", "working", 3, 0))).toBe("working");
  });

  it("done when turn is above herdr.seen, idle otherwise", () => {
    expect(groupOf(agent("t", "idle", 5, 4))).toBe("done");
    expect(groupOf(agent("t", "idle", 5, 5))).toBe("idle");
    expect(groupOf(agent("t", "done", 5, 9))).toBe("idle");
    expect(groupOf(agent("t", "idle", 0, 0))).toBe("idle");
  });

  it("with no herdr.seen label, a finished turn counts as done (a missing label is not 0 but not unseen at turn 0)", () => {
    expect(groupOf(agent("t", "idle", 2))).toBe("done");
    expect(groupOf(agent("t", "idle", 0))).toBe("idle");
  });

  it("a pending write of ours wins over the label", () => {
    expect(groupOf(agent("t", "idle", 5, 4), 5)).toBe("idle");
    expect(groupOf(agent("t", "idle", 5, 5), 4)).toBe("done");
  });

  it("scenario: agent asks a question", () => {
    const lines = new EventLines({ seq: 0, terminals: [agent("t1", "working", 1, 0)] });
    const rows = () => sortRows(agentRows(machine, lines.live()));
    expect(rows()[0].group).toBe("working");
    lines.push(ev(1, "status", "t1", { status: { state: "blocked" }, records: {}, reported: true }));
    expect(rows()[0].group).toBe("needs-you");
  });

  it("scenario: seen on the desktop moves done to idle", () => {
    const lines = new EventLines({ seq: 0, terminals: [agent("t1", "idle", 5, 4)] });
    expect(agentRows(machine, lines.live())[0].group).toBe("done");
    lines.push(ev(1, "labels", "t1", { labels: { "herdr.seen": "5" } }));
    expect(agentRows(machine, lines.live())[0].group).toBe("idle");
  });

  it("scenario: new agent appears, and leaves on removed", () => {
    const lines = new EventLines({ seq: 0, terminals: [] });
    expect(agentRows(machine, lines.live())).toEqual([]);
    lines.push(ev(1, "created", "t1", agent("t1", "working")));
    lines.push(ev(2, "created", "t2", { address: "t2", state: "live", status: null }));
    expect(agentRows(machine, lines.live()).map((r) => r.address)).toEqual(["t1"]);
    lines.push(ev(3, "removed", "t1"));
    expect(agentRows(machine, lines.live())).toEqual([]);
  });
});

describe("rows and order", () => {
  it("scenario: a row shows the program, the place, the machine, the time in status and the title", () => {
    const layout = parseLayout({ spaces: [{ id: "s1", name: "api", folder: "/home/me/code/api", tabs: [{ id: "c1", root: { type: "block", content: { terminal: "t1" } } }] }] });
    const t = agent("t1", "working", 1, 1, { title: "fixing tests", status_ms: 1700, foreground: { cwd: "/home/me/code/api", argv: ["claude"] } });
    const [row] = agentRows(machine, [t], { layout });
    expect(row).toMatchObject({ program: "claude", space: "api", folder: "api", place: "api", machineName: "vps", since: 1700, title: "fixing tests", group: "working" });
    const [bare] = agentRows(machine, [t]);
    expect(bare.place).toBe("api"); // no layout: the folder
  });

  it("orders groups needs-you, working, done, idle; pinned first; then most recent", () => {
    const pinned = { labels: { "herdr.seen": "0", "herdr.pinned": "1" } };
    const rows = agentRows(machine, [
      agent("t1", "idle", 1, 1, { agent_since: 10 }),
      agent("t2", "idle", 2, 0, { agent_since: 20 }),
      agent("t3", "working", 1, 1, { agent_since: 30 }),
      agent("t4", "working", 1, 1, { agent_since: 50 }),
      { ...agent("t5", "working", 1, 1, { agent_since: 5 }), ...pinned },
      agent("t6", "blocked", 1, 1, { agent_since: 1 }),
      agent("t7", "idle", 1, 1, { agent_since: 99 }),
      agent("t8", "working", 1, 1), // unknown time: last of its kind
    ]);
    expect(sortRows(rows).map((r) => r.address)).toEqual(["t6", "t5", "t4", "t3", "t8", "t2", "t7", "t1"]);
    const g = groupRows(rows);
    expect(g["needs-you"].length).toBe(1);
    expect(g.done.map((r) => r.address)).toEqual(["t2"]);
  });
});

describe("seen writer", () => {
  const setup = (initial: TerminalRecord[]) => {
    const calls: { method: string; params: any }[] = [];
    const fail = { on: false };
    const call = async (method: string, params: unknown) => {
      calls.push({ method, params });
      if (fail.on) throw new Error("boom");
      return null;
    };
    const lines = new EventLines({ seq: 0, terminals: initial });
    const writer = new SeenWriter(call);
    let seq = 0;
    const push = (type: string, terminal: string, data: unknown) => { lines.push(ev(++seq, type, terminal, data)); writer.update(lines.live()); };
    writer.update(lines.live());
    return { calls, writer, lines, push, fail, writes: () => calls.map((c) => c.params.labels["herdr.seen"]) };
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("scenario: open a done agent in the foreground writes herdr.seen = turn", () => {
    const s = setup([agent("t1", "idle", 5, 4)]);
    s.writer.open("t1");
    expect(s.calls).toEqual([{ method: "terminal.label", params: { terminal: "t1", labels: { "herdr.seen": "5" } } }]);
    expect(agentRows(machine, s.lines.live(), { pendingSeen: s.writer.pendingSeen })[0].group).toBe("idle"); // at once, before the echo
  });

  it("writes only to raise, and also when the label is missing", () => {
    const s = setup([agent("t1", "idle", 5, 5), agent("t2", "idle", 7, 9), agent("t3", "idle", 0), agent("t4", "idle", 3)]);
    for (const a of ["t1", "t2", "t3", "t4"]) s.writer.open(a);
    expect(s.calls.map((c) => [c.params.terminal, c.params.labels["herdr.seen"]])).toEqual([["t3", "0"], ["t4", "3"]]);
  });

  it("markSeen writes herdr.seen = turn, raising only, even for a terminal nobody has open", () => {
    const s = setup([agent("t1", "idle", 5, 2), agent("t2", "idle", 7, 9), agent("t3", "idle", 0), agent("t4", "idle", 3)]);
    expect(s.writer.markSeen("t1")).toBe(true);
    expect(s.calls).toEqual([{ method: "terminal.label", params: { terminal: "t1", labels: { "herdr.seen": "5" } } }]);
    expect(agentRows(machine, s.lines.live(), { pendingSeen: s.writer.pendingSeen })[0].group).toBe("idle"); // at once
    expect(s.writer.markSeen("t1")).toBe(true); // already pending at 5: no second write
    expect(s.writer.markSeen("t2")).toBe(true); // seen 9 >= turn 7: nothing to raise
    expect(s.calls.length).toBe(1);
    expect(s.writer.markSeen("t3")).toBe(false); // turn 0
    expect(s.writer.markSeen("nope")).toBe(false);
    expect(s.writer.markSeen("t4")).toBe(true); // no label yet: written
    expect(s.writes()).toEqual(["5", "3"]);
  });

  it("markSeen then markUnread: the latter is the one lower write", () => {
    const s = setup([agent("t1", "idle", 5, 2)]);
    s.writer.markSeen("t1");
    s.writer.markUnread("t1");
    expect(s.writes()).toEqual(["5", "4"]);
  });

  it("decides on the turn event, once per turn", () => {
    const s = setup([agent("t1", "working", 1, 1)]);
    s.writer.open("t1");
    expect(s.calls.length).toBe(0);
    s.push("status", "t1", { status: { state: "idle" }, records: {}, reported: true }); // status comes first: no write
    expect(s.calls.length).toBe(0);
    s.push("turn", "t1", { turn: 2 });
    expect(s.writes()).toEqual(["2"]);
    s.push("title", "t1", { title: "again" });
    s.push("labels", "t1", { labels: { "herdr.seen": "2" } });
    s.push("turn", "t1", { turn: 2 });
    expect(s.writes()).toEqual(["2"]);
    s.push("turn", "t1", { turn: 3 });
    expect(s.writes()).toEqual(["2", "3"]);
  });

  it("scenario: app in the background writes nothing until it returns with the terminal on screen", () => {
    const s = setup([agent("t1", "working", 1, 1)]);
    s.writer.open("t1");
    s.writer.setForeground(false);
    s.push("turn", "t1", { turn: 2 });
    expect(s.calls.length).toBe(0);
    s.writer.setVisible(false);
    s.writer.setForeground(true);
    expect(s.calls.length).toBe(0); // returned, but another screen covers the terminal
    s.writer.setVisible(true);
    expect(s.writes()).toEqual(["2"]);
  });

  it("does not write for a terminal that is not open or has closed", () => {
    const s = setup([agent("t1", "idle", 5, 4)]);
    s.push("turn", "t1", { turn: 6 });
    expect(s.calls.length).toBe(0);
    s.writer.open("t1");
    s.writer.close("t1");
    s.push("turn", "t1", { turn: 7 });
    expect(s.calls.length).toBe(1); // only the one from open
  });

  it("looking again later raises it again", () => {
    const s = setup([agent("t1", "idle", 5, 5)]);
    s.writer.open("t1");
    expect(s.calls.length).toBe(0);
    s.push("labels", "t1", { labels: { "herdr.seen": "4" } }); // another client marks unread
    expect(s.calls.length).toBe(0); // the open screen doesn't overrule it
    s.writer.setForeground(false);
    s.writer.setForeground(true);
    expect(s.writes()).toEqual(["5"]);
  });

  it("scenario: mark unread writes turn - 1 and the open screen leaves it", async () => {
    const s = setup([agent("t1", "idle", 5, 5)]);
    s.writer.open("t1");
    expect(s.writer.markUnread("t1")).toBe(true);
    expect(s.calls).toEqual([{ method: "terminal.label", params: { terminal: "t1", labels: { "herdr.seen": "4" } } }]);
    expect(agentRows(machine, s.lines.live(), { pendingSeen: s.writer.pendingSeen })[0].group).toBe("done");
    await flush();
    s.push("labels", "t1", { labels: { "herdr.seen": "4" } });
    expect(s.writer.pendingSeen("t1")).toBeUndefined();
    expect(s.calls.length).toBe(1);
  });

  it("mark unread does nothing at turn 0 or for an unknown terminal", () => {
    const s = setup([agent("t1", "idle", 0, 0)]);
    expect(s.writer.markUnread("t1")).toBe(false);
    expect(s.writer.markUnread("t9")).toBe(false);
    expect(s.calls.length).toBe(0);
  });

  it("scenario: pin and unpin write herdr.pinned", async () => {
    const s = setup([agent("t1", "idle", 1, 1)]);
    await s.writer.pin("t1");
    await s.writer.unpin("t1");
    expect(s.calls.map((c) => c.params)).toEqual([
      { terminal: "t1", labels: { "herdr.pinned": "1" } },
      { terminal: "t1", labels: { "herdr.pinned": "" } },
    ]);
    s.push("labels", "t1", { labels: { "herdr.seen": "1", "herdr.pinned": "1" } });
    expect(agentRows(machine, s.lines.live())[0].pinned).toBe(true);
    s.push("labels", "t1", { labels: { "herdr.seen": "1", "herdr.pinned": "" } });
    expect(agentRows(machine, s.lines.live())[0].pinned).toBe(false);
  });

  it("forgets a failed write so the next update tries again", async () => {
    const s = setup([agent("t1", "idle", 5, 4)]);
    s.fail.on = true;
    s.writer.open("t1");
    await flush();
    expect(s.writer.pendingSeen("t1")).toBeUndefined();
    s.fail.on = false;
    s.push("title", "t1", { title: "x" });
    expect(s.calls.length).toBe(2);
  });

  it("drops what it knows of terminals that are gone", () => {
    const s = setup([agent("t1", "idle", 5, 4)]);
    s.writer.open("t1");
    s.push("removed", "t1", {});
    expect(s.writer.pendingSeen("t1")).toBeUndefined();
  });
});
