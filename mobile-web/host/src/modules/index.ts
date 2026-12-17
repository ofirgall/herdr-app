import type { HostModule } from "../host.ts";
import { pairingModule } from "../pairing/pair.ts";
import { logRotationModule } from "../service/rotate.ts";
import { tailscaleModule } from "../tailscale/serve.ts";
import { dataModule } from "../data/index.ts";
import { pushModule } from "../push/index.ts";
import { webModule } from "../web/index.ts";

/**
 * Host modules, started in this order before the HTTP server listens.
 * Each parallel feature adds one line here:
 *   import { pairingModule } from "./pairing.ts";  ...  pairingModule,
 */
export const modules: HostModule[] = [pairingModule, pushModule, logRotationModule, tailscaleModule, webModule, dataModule];
