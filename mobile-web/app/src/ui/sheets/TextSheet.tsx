/**
 * What the terminal's visible screen holds that a thumb can't select: URLs, paths, words and lines
 * (long-press on the output). Each has Copy and Paste into the prompt; a URL also has Open: a known web
 * pane's URL goes to the Web screen, any other to the browser.
 */
import { useMemo } from "preact/hooks";
import { webPanes, type Layout } from "../../core";
import { extractText, type Extracted } from "../../model/extract";
import { Sheet } from "../components";
import { navigate, webHref } from "../route";
import { useServices } from "../services";
import { closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import "../styles/text-sheet.css";

export interface TextSheetProps {
  /** The visible buffer's text. */
  text: string;
  machineId: string;
  layout?: Layout;
  /** Types the text into the terminal's prompt (a paste). */
  onPaste: (text: string) => void;
}

/** The newest-first non-empty lines of the screen, trimmed. */
export function screenLines(text: string, limit = 20): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const lines = text.replace(/\r/g, "").split("\n");
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
    const l = lines[i]!.trim();
    if (l.length < 2 || seen.has(l)) continue;
    seen.add(l);
    out.push(l);
  }
  return out;
}

/** Where Open goes for a URL: a web pane of this layout showing it, else the browser. */
export function webPaneFor(layout: Layout | undefined, machineId: string, url: string): string | undefined {
  if (!layout) return undefined;
  const norm = (u: string) => u.replace(/\/+$/, "");
  const hit = webPanes(layout).find((w) => norm(w.url) === norm(url));
  return hit ? webHref(machineId, hit.id) : undefined;
}

export function openUrl(href: string | undefined, url: string): void {
  if (href) { closeSheet(); navigate(href); return; }
  window.open(url, "_blank", "noopener,noreferrer");
}

export function TextSheet({ text, machineId, layout, onPaste }: TextSheetProps) {
  const { clipboard } = useServices();
  const found = useMemo<Extracted & { lines: string[] }>(() => ({ ...extractText(text), lines: screenLines(text) }), [text]);
  const copy = (v: string) => clipboard.writeText(v).then(() => toast("Copied"), () => toast("Couldn't copy", { error: true }));
  const paste = (v: string) => { closeSheet(); onPaste(v); };
  const item = (v: string, label: string, open?: () => void, key = v) => (
    <li class="text-item" key={key}>
      <span class="text-value">{label}</span>
      {open ? <button onClick={open}>Open</button> : null}
      <button onClick={() => void copy(v)}>Copy</button>
      <button onClick={() => paste(v)}>Paste</button>
    </li>
  );
  const none = !found.urls.length && !found.paths.length && !found.words.length && !found.lines.length;
  return (
    <Sheet label="Text on screen" onClose={closeSheet}>
      <h2>Text on screen</h2>
      {none ? <p>Nothing to pick on this screen.</p> : null}
      {found.urls.length ? (
        <section aria-label="URLs"><h3>URLs</h3>
          <ul class="text-list">{found.urls.map((u) => item(u, u, () => openUrl(webPaneFor(layout, machineId, u), u)))}</ul>
        </section>
      ) : null}
      {found.paths.length ? (
        <section aria-label="Paths"><h3>Paths</h3>
          <ul class="text-list">{found.paths.map((p) => item(p.path, p.line ? `${p.path}:${p.line}` : p.path, undefined, p.path))}</ul>
        </section>
      ) : null}
      {found.lines.length ? (
        <section aria-label="Lines"><h3>Lines</h3>
          <ul class="text-list">{found.lines.map((l) => item(l, l))}</ul>
        </section>
      ) : null}
      {found.words.length ? (
        <section aria-label="Words"><h3>Words</h3>
          <ul class="text-list">{found.words.map((w) => item(w, w))}</ul>
        </section>
      ) : null}
    </Sheet>
  );
}

export function openTextSheet(props: TextSheetProps): void { openSheet(<TextSheet {...props} />); }
