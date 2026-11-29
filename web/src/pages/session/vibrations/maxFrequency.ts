import { useSyncExternalStore } from "react";

import { readPreference, subscribePreferences, writePreference } from "@/lib/localPreference";

/** The frequencies in Hz that the vibrations profile can be analysed up to. */
export const MAX_FREQUENCIES = [200, 300, 400, 600, 1000] as const;

/** Shake&Tune's range for this profile, five times its 200 Hz for the input shaper. */
export const DEFAULT_MAX_FREQUENCY = 1000;

const KEY = "wobblescope-vibrations-max-frequency";

export function parseMaxFrequency(value: string | null): number {
  return MAX_FREQUENCIES.find((hz) => String(hz) === value) ?? DEFAULT_MAX_FREQUENCY;
}

export function setMaxFrequency(hz: number): void {
  writePreference(KEY, String(hz));
}

export function useMaxFrequency(): number {
  return useSyncExternalStore(
    subscribePreferences,
    () => parseMaxFrequency(readPreference(KEY)),
    () => DEFAULT_MAX_FREQUENCY,
  );
}
