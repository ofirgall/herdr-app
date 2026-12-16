import { describe, expect, it } from "vitest";
import { HostApi, HostApiError, HostUnreachableError } from "../../src/host/api";
import { NO_HOST, classifyWebUrl, loadWebStatus, ticketError, webBlocked, webMachine } from "../../src/host/web";
import { FakeHost, TOKEN } from "./fake-host";

describe("web pane urls", () => {
  it.each([
    ["http://127.0.0.1:5174/d/notes", "proxy", "127.0.0.1:5174"],
    ["http://localhost:3000/", "proxy", "localhost:3000"],
    ["http://localhost/", "proxy", "localhost:80"],
    ["https://localhost/", "proxy", "localhost:443"],
    ["http://[::1]:8080/x", "proxy", "[::1]:8080"],
    ["https://docs.example.com/guide", "public", "docs.example.com"],
    ["https://studio.tail0.ts.net:8443/", "public", "studio.tail0.ts.net:8443"],
    ["file:///Users/me/report%20q1.html", "file", "report q1.html"],
    ["/Users/me/notes/index.html", "file", "index.html"],
    ["~/notes/a.md", "file", "a.md"],
    ["http://example.com/", "elsewhere", "example.com"],
    ["http://10.0.0.5:8000/", "elsewhere", "10.0.0.5:8000"],
    ["https://192.168.1.20/", "elsewhere", "192.168.1.20"],
    ["https://172.16.3.4/", "elsewhere", "172.16.3.4"],
    ["https://172.32.3.4/", "public", "172.32.3.4"],
    ["http://nas.local:8080/", "elsewhere", "nas.local:8080"],
    ["https://nas.local/", "elsewhere", "nas.local"],
    ["https://nas/", "elsewhere", "nas"],
    ["about:blank", "elsewhere", "about:blank"],
    ["not a url", "elsewhere", "not a url"],
  ])("%s is %s (%s)", (url, kind, label) => {
    expect(classifyWebUrl(url)).toEqual({ kind, label });
  });
});

describe("who may ask for a page", () => {
  const paired = { paired: true };
  it("needs a paired host machine, and the host's web origin", () => {
    expect(webBlocked({ source: "host" }, paired, null)).toBeNull();
    expect(webBlocked({ source: "host" }, paired, { available: true })).toBeNull();
    expect(webBlocked({}, paired, { available: true })).toBe(NO_HOST);
    expect(webBlocked({ source: "host" }, { paired: false }, null)).toBe(NO_HOST);
    expect(webBlocked({ source: "host" }, paired, { available: false, reason: "port 8444 is taken" })).toBe("port 8444 is taken");
    expect(webMachine({ name: "studio" })).toBe("studio");
    expect(webMachine({ name: "studio" }, "mb-air")).toBe("mb-air");
  });

  it("reads /api/web; a host without the route is unavailable, an unreachable one unknown", async () => {
    const host = new FakeHost();
    const api = new HostApi(host.fetch);
    expect(await loadWebStatus(api, TOKEN)).toEqual({ available: true, origin: "https://studio.ts.net:8444" });
    expect(host.calls("/api/web")[0]!.auth).toBe(`Bearer ${TOKEN}`);
    host.web = { available: false, reason: "no web port" };
    expect(await loadWebStatus(api, TOKEN)).toEqual({ available: false, reason: "no web port" });
    host.web = null;
    expect((await loadWebStatus(api, TOKEN))!.available).toBe(false);
    host.down = true;
    expect(await loadWebStatus(api, TOKEN)).toBeNull();
  });

  it("says what each failed ticket means", () => {
    const o = { computer: "studio", machine: "mb-air" };
    expect(ticketError(new HostApiError(403, "not in layout"), o)).toMatch(/studio won't open this page/);
    expect(ticketError(new HostApiError(409, "port 8444 is taken"), o)).toBe("Web pages aren't available from studio: port 8444 is taken");
    expect(ticketError(new HostApiError(502, "x"), o)).toBe("mb-air can't be reached.");
    expect(ticketError(new HostApiError(401, "unauthorized"), o)).toMatch(/doesn't know this phone/);
    expect(ticketError(new HostUnreachableError("x"), o)).toMatch(/Couldn't reach studio/);
  });
});
