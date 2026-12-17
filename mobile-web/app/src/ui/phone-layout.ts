/** The phone's own layout changes (design D7): the one store of the app, `services.store.layout`. */
import type { PhoneLayoutStore } from "../layout-overrides/store";
import { useSubscription } from "./hooks";
import { useServices } from "./services";

/** The store, re-rendering the caller when it changes. */
export function usePhoneLayout(): PhoneLayoutStore {
  const s = useServices().store.layout;
  useSubscription(s);
  return s;
}
