import { Icon } from "../components";
import { hrefOf } from "../route";

/** Placeholder until the Chat screen lands; its props are fixed. */
export function ChatScreen(_props: { machineId: string; id: string }) {
  return (
    <div class="screen">
      <div class="topbar">
        <a class="back" href={hrefOf({ name: "search" })} aria-label="Back">{Icon.back()}</a>
        <h1>Chat</h1>
        <span class="spacer" />
      </div>
      <div class="empty"><div class="big">Coming soon</div></div>
    </div>
  );
}
