import { Icon } from "../components";
import { hrefOf } from "../route";

/** Placeholder until the Space screen lands; its props are fixed. */
export function SpaceScreen(_props: { machineId: string; spaceId: string }) {
  return (
    <div class="screen">
      <div class="topbar">
        <a class="back" href={hrefOf({ name: "spaces" })} aria-label="Back">{Icon.back()}</a>
        <h1>Space</h1>
        <span class="spacer" />
      </div>
      <div class="empty"><div class="big">Coming soon</div></div>
    </div>
  );
}
