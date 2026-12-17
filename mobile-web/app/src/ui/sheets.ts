/** The stack of open bottom sheets: the top one shows; closing it shows the one under it (design D9). */
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";

export const sheets = signal<ComponentChildren[]>([]);

export function openSheet(node: ComponentChildren): void { sheets.value = [...sheets.value, node]; }
export function closeSheet(): void { sheets.value = sheets.value.slice(0, -1); }
export function closeAllSheets(): void { sheets.value = []; }
