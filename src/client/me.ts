import { useSyncExternalStore } from "react";
import { NOBODY } from "../shared/types";

/** The name this device posts under. Kept on the device, because the board has no accounts. */
const KEY = "projects:name";
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
addEventListener("storage", (e) => { if (e.key === KEY) tell(); });

export const myName = () => localStorage.getItem(KEY)?.trim() ?? "";
export const setMyName = (name: string) => { localStorage.setItem(KEY, name.trim()); tell(); };
export const useMyName = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, myName);

/** Who may reword something: whoever wrote it, or anyone if it was never signed. */
export const canEdit = (author: string, me: string) => author === NOBODY || author === me;
