import { describe, expect, it } from "vitest";
import { choicesOf } from "../../src/mdp/asks.ts";
import { mdpOf } from "../../src/mdp/index.ts";
import { waitFor } from "../data/helpers.ts";
import { claude, mdpHost } from "./harness.ts";
import { StubDaemon } from "./stub.ts";

const fact = (h: { data: { hub: { get(k: any, key: string): unknown } } }, key = "testbox/t1") => h.data.hub.get("agent", key) as any;
const asks = (h: any, key?: string) => fact(h, key)?.asks ?? [];

const QUESTION = { questions: [{ question: "Which auth method?", header: "Auth", options: [{ label: "OAuth", description: "browser" }, "API key"], multiSelect: false }] };

describe("choicesOf", () => {
  it("single question, single select: its option labels", () => {
    expect(choicesOf("question", QUESTION, true)).toEqual({ choices: [{ id: "OAuth", label: "OAuth" }, { id: "API key", label: "API key" }], question: "Which auth method?" });
  });
  it("none for multi-select, several questions, no options or an unanswerable ask", () => {
    expect(choicesOf("question", { questions: [{ ...QUESTION.questions[0], multiSelect: true }] }, true)).toEqual({});
    expect(choicesOf("question", { questions: [QUESTION.questions[0], QUESTION.questions[0]] }, true)).toEqual({});
    expect(choicesOf("question", { questions: [{ question: "free text?", options: [] }] }, true)).toEqual({});
    expect(choicesOf("question", QUESTION, false)).toEqual({});
    expect(choicesOf("question", null, true)).toEqual({});
  });
  it("permission: the payload's choices, else allow once / deny and interrupt", () => {
    expect(choicesOf("permission", { tool: "Bash" }, true)).toEqual({ choices: [{ id: "allow_once", label: "Allow once" }, { id: "deny", label: "Deny and interrupt" }] });
    expect(choicesOf("permission", { tool: "Bash", choices: [{ id: "allow_always", label: "Always" }, { id: "deny", label: "No" }] }, true)).toEqual({ choices: [{ id: "allow_always", label: "Always" }, { id: "deny", label: "No" }] });
    expect(choicesOf("permission", { tool: "Bash" }, false)).toEqual({});
  });
  it("plan: none", () => {
    expect(choicesOf("plan", { plan: "# do it", choices: [{ id: "approve", label: "Approve" }] }, true)).toEqual({});
  });
});

describe("the asks follower on the hub", () => {
  async function setup() {
    const d = await new StubDaemon().start();
    d.known.add("sess-1");
    const h = await mdpHost({ daemon: d });
    await waitFor(() => d.askStreams.size === 1); // the follower is attached
    return { d, h };
  }

  it("an ask appears on its agent with its summary and choices, and disappears when it closes", async () => {
    const { d, h } = await setup();
    d.ask("sess-1", { id: "toolu_q1", kind: "question", payload: QUESTION });
    await waitFor(() => asks(h)[0]?.choices);
    expect(asks(h)).toEqual([{ id: "toolu_q1", kind: "question", summary: "Which auth method?", answerable: true, choices: [{ id: "OAuth", label: "OAuth" }, { id: "API key", label: "API key" }], question: "Which auth method?" }]);
    d.askDone("sess-1", "toolu_q1");
    await waitFor(() => asks(h).length === 0);
  });

  it("the notifier's lookup: the conversation and the oldest open ask of a terminal", async () => {
    const { d, h } = await setup();
    await waitFor(() => mdpOf(h.host)!.conversations.of("t1")?.conversation.available === true);
    expect(mdpOf(h.host)!.conversations.of("t1")).toEqual({ conversation: { available: true } });
    d.ask("sess-1", { id: "first", kind: "plan", payload: { plan: "p" } });
    await new Promise((r) => setTimeout(r, 5));
    d.ask("sess-1", { id: "second", kind: "plan", payload: { plan: "p" } });
    await waitFor(() => asks(h).length === 2);
    expect(mdpOf(h.host)!.conversations.of("t1")).toMatchObject({ ask: { id: "first", summary: "Plan ready for review" } });
    expect(mdpOf(h.host)!.conversations.of("t9")).toBeUndefined();
  });

  it("choices per kind: a plan has none, a permission has the default two, a multi-select has none, an elicitation is not shown", async () => {
    const { d, h } = await setup();
    d.ask("sess-1", { id: "p1", kind: "plan", payload: { plan: "# Plan" } });
    d.ask("sess-1", { id: "perm1", kind: "permission", payload: { tool: "Bash", summary: "rm -rf build" } });
    d.ask("sess-1", { id: "m1", kind: "question", payload: { questions: [{ question: "Pick some", options: ["a", "b"], multiSelect: true }] } });
    d.ask("sess-1", { id: "e1", kind: "elicitation", payload: { message: "token?" } });
    await waitFor(() => asks(h).length === 3 && asks(h).find((a: any) => a.id === "perm1")?.choices);
    const by = Object.fromEntries(asks(h).map((a: any) => [a.id, a]));
    expect(by.p1).toEqual({ id: "p1", kind: "plan", summary: "Plan ready for review", answerable: true });
    expect(by.perm1).toMatchObject({ kind: "permission", summary: "Bash: rm -rf build", choices: [{ id: "allow_once", label: "Allow once" }, { id: "deny", label: "Deny and interrupt" }] });
    expect(by.m1.choices).toBeUndefined();
    expect(by.e1).toBeUndefined();
  });

  it("an ask that cannot be answered remotely shows no choices", async () => {
    const { d, h } = await setup();
    d.ask("sess-1", { id: "q2", kind: "question", payload: QUESTION, answerable: false });
    await waitFor(() => asks(h).length === 1);
    expect(asks(h)[0]).toMatchObject({ id: "q2", answerable: false });
    expect(asks(h)[0].choices).toBeUndefined();
  });

  it("asks already open when the host starts are known (the follower first gets every open ask)", async () => {
    const d = await new StubDaemon().start();
    d.known.add("sess-1");
    d.ask("sess-1", { id: "early", kind: "question", payload: QUESTION });
    const h = await mdpHost({ daemon: d });
    await waitFor(() => asks(h)[0]?.id === "early" && asks(h)[0].choices);
  });

  it("an ask goes to the agent of its session only", async () => {
    const d = await new StubDaemon().start();
    d.known.add("sess-1"); d.known.add("sess-2");
    const h = await mdpHost({ daemon: d, terminals: [claude("t1", "sess-1"), claude("t2", "sess-2")] });
    await waitFor(() => d.askStreams.size === 1);
    d.ask("sess-2", { id: "x", kind: "plan", payload: { plan: "p" } });
    await waitFor(() => asks(h, "testbox/t2").length === 1);
    expect(asks(h, "testbox/t1")).toEqual([]);
  });

  it("restarts with the link: a daemon on a new port brings its own open asks, and the old ones go", async () => {
    const d = await new StubDaemon().start();
    d.known.add("sess-1");
    let current = d;
    const h = await mdpHost({ daemon: () => current, terminals: [claude("t1", "sess-1")] });
    await waitFor(() => d.askStreams.size === 1);
    d.ask("sess-1", { id: "old", kind: "plan", payload: { plan: "p" } });
    await waitFor(() => asks(h).length === 1);
    const d2 = await new StubDaemon().start();
    d2.known.add("sess-1");
    d2.ask("sess-1", { id: "new", kind: "plan", payload: { plan: "p" } });
    current = d2;
    await d.close();
    await waitFor(() => asks(h).length === 1 && asks(h)[0].id === "new", 5000);
    expect(d2.askStreams.size).toBe(1);
  });

  it("a daemon that goes away leaves no asks behind", async () => {
    const d = await new StubDaemon().start();
    d.known.add("sess-1");
    let current: StubDaemon | null = d;
    const h = await mdpHost({ daemon: () => current });
    await waitFor(() => d.askStreams.size === 1);
    d.ask("sess-1", { id: "a", kind: "plan", payload: { plan: "p" } });
    await waitFor(() => asks(h).length === 1);
    current = null;
    await d.close();
    await waitFor(() => asks(h).length === 0 && fact(h).conversation.reason === "no-mdp", 5000);
  });
});
