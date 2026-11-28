const listeners = new Set<() => void>();
/** What a browser that refuses storage access (privacy mode) keeps until the page closes. */
const fallback = new Map<string, string>();

export function readPreference(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return fallback.get(key) ?? null;
  }
}

export function writePreference(key: string, value: string): void {
  fallback.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The browser blocks storage, so the choice is only kept in memory until the page closes.
  }
  for (const listener of listeners) listener();
}

/** For `useSyncExternalStore`: tells `listener` when a preference changes here or in another tab. */
export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = () => listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
