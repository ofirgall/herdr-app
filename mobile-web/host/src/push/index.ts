import { thisMachineName } from "../machine-name.ts";
import type { CliCommand } from "../cli-types.ts";
import type { Host, HostModule } from "../host.ts";
import { DEFAULT_AWAY_MS, DEFAULT_GRACE_MS, VapidKeys, validSubject } from "./keys.ts";
import { idleReader } from "./idle.ts";
import { CommandWatcher } from "./commands.ts";
import { registerJobNotifier } from "./jobs.ts";
import { Notifier } from "./notifier.ts";
import { addPushRoutes } from "./routes.ts";
import { Sender, endpointTail, shortAgent, type PushPayload, type SendResult } from "./send.ts";
import { PushStore } from "./store.ts";
import { onDeviceRevoked } from "../pairing/pair";
import { mdpOf } from "../mdp/index.ts";

export interface PushTestResult extends SendResult { line: string }

/** Push: VAPID keys, subscriptions and prefs API, the notifier, `push-keys` and `push-test` control commands. */
export const pushModule: HostModule = (host: Host) => {
  const keys = new VapidKeys(host.state, undefined, undefined, () => host.url);
  keys.get(); // made on the first start, kept after that
  const store = new PushStore(host.state);
  const sender = new Sender({ keys, store, log: host.log });
  const notifier = new Notifier({
    core: host.core,
    store,
    sender,
    state: host.state,
    graceMs: () => {
      const g = keys.pushSettings().graceMs;
      return typeof g === "number" && g >= 0 ? g : DEFAULT_GRACE_MS;
    },
    machineName: () => thisMachineName(),
    awayMs: () => {
      const a = keys.pushSettings().awayMs;
      return typeof a === "number" && a >= 0 ? a : DEFAULT_AWAY_MS;
    },
    idleMs: idleReader(host.runner),
    // The viewer module starts after this one: look it up at each push.
    conversation: (address) => mdpOf(host)?.conversations.of(address),
    log: host.log,
  });

  addPushRoutes(host, keys, store, notifier);

  host.status.add("push", () => {
    const subscriptions = store.count();
    const errors = [...store.lastError.values()].sort((a, b) => b.at - a.at);
    return { push: subscriptions > 0, pushSubscriptions: subscriptions, ...(errors[0] ? { pushLastError: errors[0].message } : {}) };
  });

  // A revoked device loses its subscriptions and prefs (spec: Revoke a lost phone).
  onDeviceRevoked(host, (device) => store.removeDevice(device.id));

  host.control.add("push-keys", ({ args }) => {
    const a = (args ?? {}) as { force?: boolean; subject?: string };
    if (a.force) {
      const v = keys.regenerate();
      const dropped = store.dropAllSubscriptions();
      return { regenerated: true, droppedSubscriptions: dropped, subject: v.subject, publicKey: v.publicKey };
    }
    if (a.subject !== undefined) {
      if (!validSubject(a.subject)) throw new Error("the subject must be mailto:name@host or an https:// URL");
      return { subject: keys.setSubject(a.subject).subject };
    }
    const v = keys.get();
    return { subject: keys.details().subject, publicKey: v.publicKey, createdAt: v.createdAt, subscriptions: store.count() };
  });

  host.control.add("push-test", async ({ args }) => {
    const a = (args ?? {}) as { title?: string; body?: string };
    const payload: PushPayload = { t: a.title || "Herdr test", b: a.body ?? (a.title ? "" : "Notifications work."), u: "/#/", tag: "herdr/test", n: 0 };
    const out: PushTestResult[] = [];
    for (const d of store.all()) {
      const results = await Promise.all(d.subscriptions.map((s) => sender.send(d.deviceId, s, { ...payload, n: notifier.badgeFor(store.prefs(d.deviceId)) }, "normal")));
      for (const r of results) out.push({ ...r, line: formatResult(r) });
    }
    return { results: out };
  });

  // Command-done pushes; `data.pushes: false` in settings.json turns the new push kinds off (design: rollback).
  const s = keys.pushSettings() as Record<string, any>;
  const commands = s["data.pushes"] === false || s.data?.pushes === false ? null : new CommandWatcher({ core: host.core, notifier, state: host.state, machineName: () => thisMachineName(), log: host.log });

  if (commands) registerJobNotifier(host, notifier); // ez job pushes (push/jobs.ts), off with `data.pushes: false`
  host.onStopping(() => { notifier.stop(); commands?.stop(); });
  notifier.start();
  commands?.start();
};

export function formatResult(r: SendResult): string {
  return `${r.deviceId}  ${shortAgent(r.userAgent)}  ${endpointTail(r.endpoint)}  ${r.ok ? `ok (${r.status})` : r.removed ? `removed, ${r.error}` : `failed: ${r.error}`}`;
}

export const pushKeysCommand: CliCommand = {
  name: "push-keys",
  summary: "show the push keys; --force makes new ones (drops subscriptions); <mailto:..> sets the contact",
  async run(ctx, args) {
    const force = args.includes("--force");
    const subject = args.find((a) => !a.startsWith("--"));
    if (!(await ctx.running())) { ctx.io.err("The host is not running. Start it with: herdr-mobile start\n"); return 1; }
    if (force) {
      const ok = await ctx.io.readLine("This makes new push keys and drops every subscription: phones must turn notifications on again. Continue? [y/N] ");
      if (!ok || !/^y/i.test(ok.trim())) { ctx.io.out("Cancelled.\n"); return 1; }
    }
    try {
      const r = await ctx.call<any>("push-keys", { force, subject });
      if (r.regenerated) ctx.io.out(`New push keys made; ${r.droppedSubscriptions} subscription(s) dropped.\ncontact: ${r.subject}\n`);
      else if (subject) ctx.io.out(`Push contact set to ${r.subject}\n`);
      else ctx.io.out(`public key: ${r.publicKey}\ncontact: ${r.subject}\nsubscriptions: ${r.subscriptions}\n`);
      return 0;
    } catch (e) {
      ctx.io.err(`${(e as Error).message}\n`);
      return 1;
    }
  },
};

export const pushTestCommand: CliCommand = {
  name: "push-test",
  summary: 'send a test notification to every subscription: push-test ["Title" "Body"]',
  async run(ctx, args) {
    if (!(await ctx.running())) { ctx.io.err("The host is not running. Start it with: herdr-mobile start\n"); return 1; }
    try {
      const r = await ctx.call<{ results: PushTestResult[] }>("push-test", { title: args[0], body: args[1] });
      if (!r.results.length) { ctx.io.out("No subscriptions. Turn on notifications in the app's Settings first.\n"); return 1; }
      for (const x of r.results) ctx.io.out(`${x.line}\n`);
      return r.results.every((x) => x.ok) ? 0 : 1;
    } catch (e) {
      ctx.io.err(`${(e as Error).message}\n`);
      return 1;
    }
  },
};

export const pushCommands: CliCommand[] = [pushKeysCommand, pushTestCommand];
