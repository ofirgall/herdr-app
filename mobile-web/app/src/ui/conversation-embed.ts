/**
 * The viewer's embedded conversation, loaded when a conversation screen first opens: the bundle touches
 * `document` at import and is large (Solid, the Markdown worker's glue), so it is not part of the app's first
 * load. Its lazy chunks (Mermaid, diagram parsers, highlight.js) load on their own as a turn needs them.
 * Tests replace this module with a fake.
 */
import type { MountOptions, Unmount } from "claude-markdown-viewer/embed";

export type { MountOptions, Unmount };
export interface Embed { mountConversation(el: HTMLElement, options: MountOptions): Unmount }

let loading: Promise<Embed> | undefined;

export function loadEmbed(): Promise<Embed> {
  loading ??= Promise.all([import("claude-markdown-viewer/embed"), import("claude-markdown-viewer/embed.css")]).then(
    ([m]) => m as Embed,
    (e) => { loading = undefined; throw e; },
  );
  return loading;
}
