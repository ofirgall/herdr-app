/** Small text helpers shared by the screens. */
import type { ConnectionStatus, Group } from "../core";

/** "12s", "4m", "2h", "3d" since `since` (ms). "" when unknown. */
export function ago(since: number | undefined, now: number): string {
  if (!since) return "";
  const s = Math.max(0, Math.floor((now - since) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

export const GROUP_LABEL: Record<Group, string> = {
  "needs-you": "Needs you",
  working: "Working",
  done: "Done",
  idle: "Idle",
};

/** What the Machines screen says about a connection. */
export function statusText(status: ConnectionStatus, version?: string): string {
  switch (status.kind) {
    case "connected": return version ? `Connected · core v${version.replace(/^v/, "")}` : "Connected";
    case "connecting": return "Connecting…";
    case "unreachable": return "Unreachable";
    case "too-old": return `Core too old — needs v${status.need}`;
    case "missing-core": return "herdr-core not installed";
    case "error": return status.message;
  }
}

/** The status dot's color class for a connection. */
export function statusTone(status: ConnectionStatus): "ok" | "busy" | "bad" {
  if (status.kind === "connected") return "ok";
  if (status.kind === "connecting") return "busy";
  return "bad";
}

/** Why a terminal's stream ended, from the CLOSE payload. */
export function closedText(payload: any): string {
  const code = payload?.exit_code;
  const signal = payload?.signal;
  if (typeof code === "number") return `exited with code ${code}`;
  if (signal !== undefined && signal !== null && signal !== "") return `killed by signal ${signal}`;
  const reason = payload?.reason;
  if (typeof reason === "string" && reason) return reason;
  return "the program ended";
}

/** A short, sanitized platform word for the key comment (`herdr-<device>`). */
export function deviceName(userAgent: string): string {
  if (/iPhone/i.test(userAgent)) return "iphone";
  if (/iPad/i.test(userAgent)) return "ipad";
  if (/Android/i.test(userAgent)) return "android";
  return "browser";
}

/** Rough terminal size for a viewport, for starting an agent before its screen is open. */
export function estimateTermSize(width: number, height: number, fontSize = 13): { cols: number; rows: number } {
  const cellW = fontSize * 0.6;
  const cellH = fontSize * 1.2;
  // Header, quick replies and key bar take about 200px.
  return { cols: Math.max(20, Math.floor((width - 16) / cellW)), rows: Math.max(8, Math.floor((height - 200) / cellH)) };
}

/** "vps/t3": where a terminal lives, as shown under the Terminal header. */
export const shortAddress = (machineName: string, address: string) => `${machineName}/${address}`;

/** "api|agents" (the desktop's `space|tab` title format) as "api · agents". */
export const spaceTab = (title: string): string => title.replace(/\s*\|\s*/g, " · ");
