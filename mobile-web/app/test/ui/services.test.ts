import { afterEach, describe, expect, it, vi } from "vitest";
import { HostKeyChangedError, HostKeyRejectedError, RelayError } from "../../src/ssh/ssh";
import type { OpenFn } from "../../src/ui/services";
import { config, makeServices, until } from "./setup";
import { FakePeer, FakeTransport, goodHello } from "../core/helpers";

let cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); });

const connected = (): ReturnType<OpenFn> => {
  const transport = new FakeTransport();
  const peer = new FakePeer(transport, goodHello());
  void peer;
  return Promise.resolve({ transport, hostKeyFingerprint: "SHA256:seen" });
};

describe("services wiring", () => {
  it("a relay failure shows as unreachable (Retry), and is kept as the machine's problem", async () => {
    const open: OpenFn = async () => { throw new RelayError("timed out connecting"); };
    const env = makeServices({}, { open, configs: [config("lab")] });
    cleanup.push(() => env.services.machines.dispose());
    await until(() => env.services.machines.get("lab")!.state.status.kind !== "connecting", "failed");
    expect(env.services.machines.get("lab")!.state.status).toEqual({ kind: "unreachable", reason: "timed out connecting" });
    expect(env.services.problems.value.lab).toBeInstanceOf(RelayError);
  });

  it("a changed host key is an error with both fingerprints, never a prompt", async () => {
    const open: OpenFn = async (m) => { throw new HostKeyChangedError(m.hostKeyFingerprint!, "SHA256:other"); };
    const env = makeServices({}, { open, configs: [config("box")] });
    cleanup.push(() => env.services.machines.dispose());
    await until(() => env.services.machines.get("box")!.state.status.kind === "error", "failed");
    const p = env.services.problems.value.box as HostKeyChangedError;
    expect([p.expected, p.actual]).toEqual(["SHA256:box", "SHA256:other"]);
    expect(env.services.hostKeyAsk.value).toBeNull();
  });

  it("asks about a first-seen host key of a saved machine and pins it on Trust", async () => {
    const open = vi.fn<OpenFn>(async (m, _k, opts) => {
      if (!m.hostKeyFingerprint && !(await opts.onHostKey("SHA256:seen"))) throw new HostKeyRejectedError("SHA256:seen");
      return connected();
    });
    const env = makeServices({}, { open, configs: [config("new", { hostKeyFingerprint: undefined })] });
    cleanup.push(() => env.services.machines.dispose());
    await until(() => !!env.services.hostKeyAsk.value, "prompt");
    expect(env.services.hostKeyAsk.value).toMatchObject({ machineName: "new", fingerprint: "SHA256:seen" });
    env.services.hostKeyAsk.value!.answer(true);
    await until(() => env.store.get("new")?.hostKeyFingerprint === "SHA256:seen", "pinned");
    expect(env.services.hostKeyAsk.value).toBeNull();
    await until(() => env.services.machines.get("new")!.state.status.kind === "connected", "connected with the pin");
  });

  it("does not ask again about a host key the person refused", async () => {
    vi.useFakeTimers();
    try {
      const onHost: string[] = [];
      const open = vi.fn<OpenFn>(async (_m, _k, opts) => {
        const ok = await opts.onHostKey("SHA256:seen");
        onHost.push(String(ok));
        if (!ok) throw new HostKeyRejectedError("SHA256:seen");
        return connected();
      });
      const env = makeServices({}, { open, configs: [config("new", { hostKeyFingerprint: undefined })] });
      await vi.advanceTimersByTimeAsync(0);
      env.services.hostKeyAsk.value!.answer(false);
      await vi.advanceTimersByTimeAsync(5000); // the retries
      expect(open.mock.calls.length).toBeGreaterThan(1);
      expect(env.services.hostKeyAsk.value).toBeNull();
      expect(onHost.every((v) => v === "false")).toBe(true);
      expect(env.services.machines.get("new")!.state.status).toEqual({ kind: "error", message: "host key not trusted" });
      env.services.machines.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("forgetting a machine drops its problem", async () => {
    const open: OpenFn = async () => { throw new RelayError("down"); };
    const env = makeServices({}, { open, configs: [config("lab")] });
    cleanup.push(() => env.services.machines.dispose());
    await until(() => !!env.services.problems.value.lab, "problem");
    env.store.remove("lab");
    expect(env.services.problems.value).toEqual({});
  });
});
