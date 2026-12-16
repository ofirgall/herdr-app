/** CLI subcommands of pairing: pair, devices, revoke, machines. */
import type { CliCommand, CliContext } from "../cli-types.ts";
import { DeviceStore } from "./devices.ts";
import type { Machine } from "./machines.ts";

class Cancelled extends Error {}

/** Answers the host's questions at the terminal; end of input (Ctrl-C/Ctrl-D) cancels instead of answering. */
const ask = (ctx: CliContext) => async (prompt: string): Promise<string> => {
  const a = await ctx.io.readLine(prompt);
  if (a === null) throw new Cancelled("cancelled");
  return a;
};

export function formatMachines(machines: Machine[], core: string[] = []): string {
  let out = "";
  for (const m of machines) {
    out += `${m.name}  ${m.user}@${m.host}:${m.port}  (this computer)\n`;
    out += m.fingerprints.length ? m.fingerprints.map((f) => `    ${f}\n`).join("") : "    no host key in known_hosts (the phone will ask Trust on first connect)\n";
  }
  if (core.length) out += `Through its herdr-core:\n${core.map((n) => `    ${n}\n`).join("")}`;
  return out;
}

const when = (iso: string | null): string => {
  if (!iso) return "never";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function formatDevices(devices: { name: string; fingerprint: string; pairedAt: string; lastSeenAt: string | null; revoked?: boolean }[]): string {
  if (!devices.length) return "No paired devices. Run `herdr-mobile pair`.\n";
  const rows = [["NAME", "FINGERPRINT", "PAIRED", "LAST SEEN"], ...devices.map((d) => [d.revoked ? `${d.name} (revoked)` : d.name, d.fingerprint, when(d.pairedAt), when(d.lastSeenAt)])];
  const w = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  return rows.map((r) => r.map((c, i) => c.padEnd(w[i]!)).join("  ").trimEnd()).join("\n") + "\n";
}

function onPairEvent(ctx: CliContext) {
  const out = (s: string) => ctx.io.out(s);
  return (name: string, data: any) => {
    switch (name) {
      case "waiting": {
        const mins = Math.max(1, Math.round((Number(data.expiresAt) - Date.now()) / 60000));
        out(`\nPairing code (valid ${mins} minutes, one use):\n\n        ${data.code}\n\n`);
        out(`URL: ${data.url ?? `not published yet (local http://127.0.0.1:${ctx.port})`}\n`);
        out("Open Herdr on your phone (the home-screen app) → Pair, and type the code.\n");
        out("Waiting for the phone... (Ctrl-C to cancel)\n");
        break;
      }
      case "request":
        out(`\nA phone wants to pair:\n  name:        ${data.deviceName}\n  fingerprint: ${data.fingerprint}\nThe phone shows the same fingerprint. Only continue if they match.\n`);
        break;
      case "authorized": out(`Key ${data.result === "present" ? "was already in" : "added to"} ~/.ssh/authorized_keys on this computer.\n`); break;
      case "paired":
        out(`Paired "${data.name}".\n`);
        out("Other machines need nothing: the phone reaches them through this computer's herdr-core.\n");
        break;
      case "warning": out(`warning: ${data.message}\n`); break;
      case "expired": out("The code expired. Run `herdr-mobile pair` again.\n"); break;
      case "locked": out("Too many wrong codes; the code is cancelled. Run `herdr-mobile pair` again.\n"); break;
      case "declined": out("Declined. Nothing was changed; the phone was told.\n"); break;
      case "cancelled": out("Cancelled.\n"); break;
    }
  };
}

export const pairCommand: CliCommand = {
  name: "pair",
  summary: "pair a phone: print a code, confirm its key",
  async run(ctx) {
    // Without a handler Ctrl-C kills the process, and closing the socket cancels the window on the host.
    const bye = () => { ctx.io.out("\nCancelled.\n"); process.exit(130); };
    process.once("SIGINT", bye);
    try {
      const r = await ctx.call<any>("pair", {}, { onEvent: onPairEvent(ctx), onAsk: ask(ctx) });
      if (r?.ok) {
        ctx.io.out(`Done. "${r.device.name}" is paired.\n`);
        return 0;
      }
      return 1;
    } catch (e) {
      if (e instanceof Cancelled) { ctx.io.out("Cancelled.\n"); return 130; }
      throw e;
    } finally {
      process.off("SIGINT", bye);
    }
  },
};

export const devicesCommand: CliCommand = {
  name: "devices",
  summary: "list paired devices",
  async run(ctx) {
    // Reads the file, so it works while the host is stopped too.
    ctx.io.out(formatDevices(new DeviceStore(ctx.state).all()));
    return 0;
  },
};

export const revokeCommand: CliCommand = {
  name: "revoke",
  summary: "revoke a paired device: <name>",
  async run(ctx, args) {
    const name = args.join(" ").trim();
    if (!name) { ctx.io.err("usage: herdr-mobile revoke <name>  (see `herdr-mobile devices`)\n"); return 2; }
    try {
      const r = await ctx.call<any>("revoke", { name }, {
        onAsk: ask(ctx),
        onEvent: (ev, d: any) => {
          if (ev === "revoked") ctx.io.out(`"${d.name}" can no longer connect; its push subscriptions are removed.\n`);
          else if (ev === "key-removed") ctx.io.out(d.removed ? `Key removed from ${d.machine}.\n` : `Key was not in ${d.machine}'s authorized_keys.\n`);
        },
      });
      return 0;
    } catch (e) {
      if (e instanceof Cancelled) { ctx.io.out("Cancelled.\n"); return 130; }
      throw e;
    }
  },
};

export const machinesCommand: CliCommand = {
  name: "machines",
  summary: "show what a phone gets: this computer, and the machines reached through its herdr-core",
  async run(ctx) {
    const r = await ctx.call<{ machines: Machine[]; excluded: unknown[]; core: string[] }>("machines");
    ctx.io.out(ctx.flags.json ? JSON.stringify(r, null, 2) + "\n" : formatMachines(r.machines, r.core));
    return 0;
  },
};

export const pairingCommands: CliCommand[] = [pairCommand, devicesCommand, revokeCommand, machinesCommand];
