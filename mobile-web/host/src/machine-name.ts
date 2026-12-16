/**
 * This computer's machine name, as the phone sees it: the short host name (`mac` for
 * `mac.local`). Pairing names this computer's machine entry with it, and the notifier puts
 * it in push URLs and tags (`/#/t/<name>/<address>`, `<name>/<address>`), so a tapped
 * notification finds the machine the phone stored at pairing.
 */
import { hostname as osHostname } from "node:os";

export function thisMachineName(hostname: string = osHostname()): string {
  return hostname.trim().split(".")[0] || "this-computer";
}
