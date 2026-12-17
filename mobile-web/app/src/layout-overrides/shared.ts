import type { KeyValueStorage } from "../core/machines";
import { PhoneLayoutStore } from "./store";

const stores = new WeakMap<object, PhoneLayoutStore>();

/**
 * The one `PhoneLayoutStore` of a storage: every `MachineStore` on the same storage (and so the app's
 * screens, which reach it as `store.layout`) shares it, so a change or a forgotten machine is seen everywhere.
 * Without storage (tests), each call makes a store of its own.
 */
export function phoneLayoutFor(storage: KeyValueStorage | null): PhoneLayoutStore {
  if (!storage) return new PhoneLayoutStore(null);
  let s = stores.get(storage);
  if (!s) stores.set(storage, (s = new PhoneLayoutStore(storage)));
  return s;
}
