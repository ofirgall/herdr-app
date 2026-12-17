/** Results of actions as toasts at the top (design D9). */
import { signal } from "@preact/signals";

export interface ToastItem {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
  error?: boolean;
}

export const TOAST_MS = 4000;
export const toasts = signal<ToastItem[]>([]);
let next = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

export function dismissToast(id: number): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  toasts.value = toasts.value.filter((t) => t.id !== id);
}

/** Shows a toast for 4 s; an error toast stays until dismissed. Returns its id. */
export function toast(text: string, o: { action?: ToastItem["action"]; error?: boolean } = {}): number {
  const id = next++;
  toasts.value = [...toasts.value, { id, text, ...(o.action ? { action: o.action } : {}), ...(o.error ? { error: true } : {}) }];
  if (!o.error) timers.set(id, setTimeout(() => dismissToast(id), TOAST_MS));
  return id;
}
