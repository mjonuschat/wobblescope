import { useCallback, useMemo, useSyncExternalStore } from "react";

import type { Profile } from "@/lib/generated/Profile";
import type { SourceChoice } from "@/lib/generated/SourceChoice";

export const PROFILES: readonly Profile[] = ["balanced", "performance", "rethonance"];

const DEFAULT_PROFILE_KEY = "wobblescope-default-profile";
const selectionKey = (sessionId: string) => `wobblescope-selection:${sessionId}`;

export function parseProfile(value: unknown): Profile {
  return PROFILES.find((profile) => profile === value) ?? "balanced";
}

export function defaultChoice(profile: Profile): SourceChoice {
  return profile === "rethonance" ? "best_y" : "combined";
}

const listeners = new Set<() => void>();
/** What a browser that refuses storage access (privacy mode) keeps until the page closes. */
const fallback = new Map<string, string>();

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return fallback.get(key) ?? null;
  }
}

function write(key: string, value: string): void {
  fallback.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The browser blocks storage, so the choice is only kept in memory until the page closes.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changing a choice.
  const onStorage = () => listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function setDefaultProfile(profile: Profile): void {
  write(DEFAULT_PROFILE_KEY, profile);
}

function readDefaultProfile(): Profile {
  return parseProfile(read(DEFAULT_PROFILE_KEY));
}

export function useDefaultProfile(): Profile {
  return useSyncExternalStore(subscribe, readDefaultProfile, () => "balanced");
}

export interface SessionSelection {
  profile: Profile;
  choice: SourceChoice;
  setProfile(profile: Profile): void;
  setChoice(choice: SourceChoice): void;
}

interface Stored {
  profile: Profile;
  choice: SourceChoice;
}

function isChoice(value: unknown): value is SourceChoice {
  if (value === "combined" || value === "best_y") return true;
  return (
    typeof value === "object" &&
    value !== null &&
    "chip" in value &&
    typeof (value as { chip: unknown }).chip === "string"
  );
}

/** A stored selection, or null when absent, not JSON, or not the expected shape. */
function parseStored(raw: string | null): Stored | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { profile, choice } = value as { profile?: unknown; choice?: unknown };
    if (!PROFILES.includes(profile as Profile) || !isChoice(choice)) return null;
    return { profile: profile as Profile, choice };
  } catch {
    return null;
  }
}

export function useSessionSelection(sessionId: string): SessionSelection {
  const key = selectionKey(sessionId);
  // The raw string is a primitive, so the snapshot is stable until the stored value changes.
  const raw = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  const defaultProfile = useDefaultProfile();

  const setProfile = useCallback(
    (profile: Profile) => write(key, JSON.stringify({ profile, choice: defaultChoice(profile) })),
    [key],
  );
  const setChoice = useCallback(
    (choice: SourceChoice) => {
      const profile = parseStored(read(key))?.profile ?? readDefaultProfile();
      write(key, JSON.stringify({ profile, choice }));
    },
    [key],
  );

  return useMemo(() => {
    const stored = parseStored(raw);
    const profile = stored?.profile ?? defaultProfile;
    return { profile, choice: stored?.choice ?? defaultChoice(profile), setProfile, setChoice };
  }, [raw, defaultProfile, setProfile, setChoice]);
}
