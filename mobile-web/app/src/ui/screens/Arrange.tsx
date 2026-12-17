import { Icon } from "../components";
import { hrefOf } from "../route";

/** Placeholder until the Phone layout screen lands; its props are fixed. */
export function ArrangeScreen() {
  return (
    <div class="screen">
      <div class="topbar">
        <a class="back" href={hrefOf({ name: "spaces" })} aria-label="Back">{Icon.back()}</a>
        <h1>Phone layout</h1>
        <span class="spacer" />
      </div>
      <div class="empty"><div class="big">Coming soon</div></div>
    </div>
  );
}
