// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { createDemoServices } from "../../src/demo";
import { AgentsScreen } from "../../src/ui/screens/Agents";
import { ChatsScreen } from "../../src/ui/screens/Chats";
import { parseRoute } from "../../src/ui/route";
import { SearchScreen } from "../../src/ui/screens/Search";
import { SpacesScreen } from "../../src/ui/screens/Spaces";
import { SettingsScreen } from "../../src/ui/screens/Settings";
import { HostWiring } from "../../src/ui/host-wiring";
import { openAgentSheet } from "../../src/ui/sheets/AgentSheet";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { $, $$, mount } from "./render";
import { until } from "./setup";

const Top = () => <>{sheets.value.at(-1)}</>;
let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); });

/** The demo services (as `npm run dev:demo` builds them) draw the Inbox, Spaces, an agent sheet and Settings. */
describe("demo mode screens", () => {
  it("shows the failed watched command, the failed job, groups, nesting, and a full agent sheet; Settings has the new switches", async () => {
    localStorage.clear();
    const services = await createDemoServices();
    cleanup.push(() => services.hostData?.dispose(), () => services.machines.dispose());
    await until(() => services.machines.get("vps")?.state.status.kind === "connected", "vps connected", 6000);
    const inbox = await mount(services, <><HostWiring /><AgentsScreen /></>);
    cleanup.push(inbox.unmount);
    // t11 finished `npm test` with exit 1; t6's `just build` with exit 0.
    await until(() => $$(inbox.root, "[data-testid=command-row]").length === 2, "command rows", 4000);
    expect($$(inbox.root, "[data-testid=command-row]")[0]!.textContent).toContain("npm test finished (exit 1)");
    // The scripted dark-mode create fails ~9 s after the stream opens.
    await until(() => $$(inbox.root, "[data-testid=job-row]").length === 1, "failed job row", 12000);
    expect($(inbox.root, "[data-testid=job-row]")!.textContent).toContain("Couldn't create dark-mode");
    await inbox.unmount();

    const spaces = await mount(services, <SpacesScreen />);
    cleanup.push(spaces.unmount);
    await until(() => $$(spaces.root, ".sname").length > 3, "spaces");
    expect($$(spaces.root, ".ghead .gname").map((e) => e.textContent)).toContain("Work");
    expect($$(spaces.root, ".sname").map((e) => e.textContent)).toEqual(expect.arrayContaining(["checkout-v2-fix", "api"]));
    await spaces.unmount();

    const sheet = await mount(services, <><HostWiring /><Top /></>);
    cleanup.push(sheet.unmount);
    await act(() => { openAgentSheet({ machineId: "vps", address: "t1" }); });
    await until(() => !!$(sheet.root, ".sheet"), "sheet");
    await until(() => !!$(sheet.root, ".as-prompt"), "agent sheet text " + sheet.root.textContent, 4000);

    const settings = await mount(services, <SettingsScreen />);
    cleanup.push(settings.unmount);
    await until(() => /Command finished/.test(settings.root.textContent ?? "") && /Worktrees/.test(settings.root.textContent ?? ""), "switches", 3000);
  }, 30000);

  it("the demo walk opens on Chats: Pinned, the person's group with a nested fork and a manual child, repo cards with closed chats, Archived, an offline machine, a fr-less machine", async () => {
    localStorage.clear();
    expect(parseRoute("").name).toBe("chats");
    const services = await createDemoServices();
    cleanup.push(() => services.hostData?.dispose(), () => services.machines.dispose());
    await until(() => services.machines.get("vps")?.state.status.kind === "connected", "vps connected", 6000);
    const chats = await mount(services, <ChatsScreen />);
    cleanup.push(chats.unmount);
    const card = (name: string) => $$(chats.root, "[data-testid=chat-card]").find((c) => c.querySelector(".sname")!.textContent === name);
    // fr answers after 2 s for vps: closed chats, repo names and the fork appear
    // closed chats start behind "Show N more" (and a repo with none running is not drawn): open the two cards
    await until(() => !!card("Auth work") && !!card("Auth work")!.querySelector("[data-testid=show-more]") && !!card("api")?.querySelector("[data-testid=show-more]"), "vps chats", 8000);
    expect(card("api")!.querySelector(".crow.closed")).toBeNull();
    for (const name of ["Auth work", "api"]) await act(() => { (card(name)!.querySelector("[data-testid=show-more]") as HTMLElement).click(); });
    await until(() => /limits per account/.test(card("Auth work")!.textContent ?? ""), "closed chats shown", 4000);
    expect($$(card("Pinned")!, ".crow .name").map((e) => e.textContent)).toEqual(["audit table migration"]);
    expect($$(card("Auth work")!, ".crow").map((r) => [r.querySelector(".name")!.textContent, r.className.match(/depth-(\d)/)![1]])).toEqual(
      expect.arrayContaining([["Rate limits", "0"], ["fix the login redirect", "1"], ["limits per account instead", "1"]]));
    expect(card("api")!.querySelector(".crow.closed .mark.closed")).not.toBeNull();
    // Show less hides what was revealed again; Show more brings it back
    expect(card("api")!.querySelector("[data-testid=show-less]")).not.toBeNull();
    await act(() => { (card("api")!.querySelector("[data-testid=show-less]") as HTMLElement).click(); });
    expect(card("api")!.querySelector(".crow.closed")).toBeNull();
    expect(card("api")!.querySelector("[data-testid=show-less]")).toBeNull();
    await act(() => { (card("api")!.querySelector("[data-testid=show-more]") as HTMLElement).click(); });
    expect(card("api")!.querySelector(".crow.closed")).not.toBeNull();
    // the card's search button: Past chats limited to the api repo (its worktrees included, other repos not)
    await act(() => { (card("api")!.querySelector("[data-testid=card-search]") as HTMLElement).click(); });
    const scope = parseRoute(location.hash);
    expect(scope).toMatchObject({ name: "search", chats: true, scope: { machine: "vps", repos: ["/home/me/code/api"], names: ["api"] } });
    const found = await mount(services, <SearchScreen />);
    cleanup.push(found.unmount);
    await until(() => !!$(found.root, "[data-testid=scope-chip]") && $$(found.root, ".chat-result").length > 0, "scoped past chats", 8000);
    const dirs = $$(found.root, ".chat-result .result-sub").map((e) => e.textContent ?? "");
    expect(dirs.length).toBeGreaterThan(0);
    expect(dirs.every((d) => /^(api|api-fix|sqlite-store) · /.test(d))).toBe(true); // the repo, its worktree and its gone worktree; not relay, web or notes
    expect($(found.root, "[data-testid=scope-chip]")!.textContent).toContain("api");
    history.replaceState(null, "", "#/");
    expect(card("Archived")).toBeTruthy();
    expect($$(chats.root, ".crow .num").map((e) => e.textContent)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    expect(chats.root.textContent).toContain("fr is not installed on mac");
    expect($$(chats.root, ".mhead .ktag.offline").length).toBeGreaterThan(0);
  }, 20000);
});
