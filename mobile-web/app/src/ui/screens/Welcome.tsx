import { iosTab } from "../../host/platform";
import { Icon } from "../components";
import { hrefOf } from "../route";
import { useServices } from "../services";

/**
 * iOS Safari tab: how to install. Pairing must happen in the installed app, because iOS keeps
 * the home screen app's storage apart from Safari's.
 */
export function InstallSteps() {
  return (
    <section class="card onboard-card" aria-label="Add to Home Screen">
      <h2>Add Herdr to your Home Screen</h2>
      <ol class="steps">
        <li><span class="step-n">1</span><span>Tap <strong>Share</strong> {Icon.share()} in Safari's toolbar.</span></li>
        <li><span class="step-n">2</span><span>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</span></li>
        <li><span class="step-n">3</span><span>Open <strong>Herdr</strong> from the new icon.</span></li>
      </ol>
      <p class="muted">Pair from the installed app, not from this tab: iOS keeps the two apart, and only the installed app gets notifications.</p>
    </section>
  );
}

/** First run: no machines and no pairing. */
export function WelcomeScreen() {
  const { platform } = useServices();
  const tab = iosTab(platform);
  return (
    <div class="screen onboard">
      <div class="hero">
        <img src="icon.svg" alt="" width="64" height="64" />
        <h1>Herdr on your phone</h1>
        <p class="muted">Your agents and terminals, from the computer that runs Herdr.</p>
      </div>
      {tab ? (
        <InstallSteps />
      ) : (
        <>
          <section class="card onboard-card">
            <h2>Pair with your computer</h2>
            <p class="muted">On the computer, run <code>herdr-mobile pair</code>. It prints a code: type it here and confirm on the computer. Agents on it and on the machines it reaches show up here.</p>
            <a class="btn primary block" href={hrefOf({ name: "pair" })}>Pair with your computer</a>
          </section>
          <a class="btn block secondary-action" href={hrefOf({ name: "add-machine" })}>Add a machine by hand</a>
          <p class="muted small-note">By hand: for a machine with a relay you run yourself, without the Herdr host service.</p>
        </>
      )}
    </div>
  );
}
