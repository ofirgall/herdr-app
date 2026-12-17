import { classifyWebUrl } from "../../host/web";
import type { WebBlock } from "../../core";
import { Icon } from "../components";

/** A web pane in a tab: globe, `host:port` (or the file's name), the machine of another machine's space. */
export function WebRow({ web, machine, href, blocked }: { web: WebBlock; machine?: string; href: string; blocked: string | null }) {
  const target = classifyWebUrl(web.url);
  const note = target.kind === "proxy" ? blocked : null;
  const body = (
    <>
      <span class="web-icon">{Icon.globe()}</span>
      <span class="label">
        {target.label}
        {note ? <span class="web-note">{note}</span> : null}
      </span>
      {machine ? <span class="addr">{machine}</span> : null}
    </>
  );
  return note
    ? <div class="term-row web-row off" aria-disabled="true" title={web.url}>{body}</div>
    : <a class="term-row web-row" href={href} title={web.url}>{body}</a>;
}
