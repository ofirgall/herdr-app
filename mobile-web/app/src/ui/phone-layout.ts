/**
 * The phone's own layout changes (design D7), as the screens reach them. One store per page, made
 * on first use over `localStorage`; tests swap it with `setPhoneLayout`.
 * TODO(phone-layout): move onto `Services` when the wiring task (5.2) puts the store there.
 */
import { PhoneLayoutStore } from "../layout-overrides/store";
import { useSubscription } from "./hooks";

let store: PhoneLayoutStore | undefined;

export function phoneLayout(): PhoneLayoutStore { return (store ??= new PhoneLayoutStore()); }
export function setPhoneLayout(next: PhoneLayoutStore | undefined): void { store = next; }

/** The store, re-rendering the caller when it changes. */
export function usePhoneLayout(): PhoneLayoutStore {
  const s = phoneLayout();
  useSubscription(s);
  return s;
}
