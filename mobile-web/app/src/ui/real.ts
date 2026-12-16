/** The production wiring: SSH through the relay, the device key in IndexedDB, machines in localStorage. */
import { MachineStore } from "../core";
import { loadOrCreateDeviceKey } from "../ssh/keys";
import { openHerdrTransport } from "../ssh/ssh";
import { deviceName } from "./format";
import { detectPlatform } from "../host/platform";
import { createServices, type Services } from "./services";

export function createRealServices(): Services {
  return createServices({
    store: new MachineStore(),
    open: openHerdrTransport,
    deviceKey: () => loadOrCreateDeviceKey(deviceName(navigator.userAgent)),
    platform: detectPlatform(),
    deviceName: deviceName(navigator.userAgent),
  });
}
