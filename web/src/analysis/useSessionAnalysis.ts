import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { ApiClientError } from "@/lib/api/client";
import { getStoredAnalysis } from "@/lib/api/endpoints";
import { queryKeys, shouldRetry } from "@/lib/api/queries";
import type { Axis } from "@/lib/generated/Axis";
import type { FitParams } from "@/lib/generated/FitParams";
import type { SessionMeta } from "@/lib/generated/SessionMeta";

import { type AnalysisProgress, getAnalysisClient, type AnalysisClient } from "./client";

const NO_OVERRIDES: string[] = [];

/**
 * How long a result stays after nothing shows it. A re-run takes about 0.3 s in the worker and
 * a result holds under 1 MB, so a few minutes keep a tab switch instant at a small cost.
 */
const CACHE_MS = 5 * 60_000;

interface Args {
  sessionId: string;
  /** A saved result to fetch the samples from; `sessionId` is then only the cache key. */
  resultId?: string;
  /** `SessionDetail.meta`; the analysis waits until it is there. */
  meta: SessionMeta | undefined;
  axis: Axis | null;
  params: FitParams;
  /** Chips to include although their health or coverage would exclude them. */
  overrides?: string[];
  /**
   * Show the analysis the daemon stored when the test ended, if it has one. Only right while
   * `params` are the ones the session recorded and there are no `overrides`.
   */
  stored?: boolean;
  client?: AnalysisClient;
}

/**
 * The analysis of one axis under given fit parameters. A result is kept for a few minutes after
 * the view closes, so reopening it or going back to earlier parameters does not run the fit
 * again. Deleting a session drops its results.
 */
export function useSessionAnalysis({
  sessionId,
  resultId,
  meta,
  axis,
  params,
  overrides = NO_OVERRIDES,
  stored = false,
  client = getAnalysisClient(),
}: Args) {
  const key = queryKeys.analysis(sessionId, axis ?? "X", params, overrides, meta?.created_at, resultId, stored);
  const serializedKey = JSON.stringify(key);
  const currentKeyRef = useRef<string>(serializedKey);
  currentKeyRef.current = serializedKey;

  const [progressState, setProgressState] = useState<{ key: string; progress: AnalysisProgress } | null>(null);
  const prefetchedScopeRef = useRef<string | null>(null);

  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      if (stored) {
        const found = await getStoredAnalysis(sessionId, axis!, signal);
        if (found) return { analysis: found.analysis, snippets: { perChip: found.snippets.per_chip }, stored: true };
      }
      const onProgress = (p: AnalysisProgress) => {
        if (serializedKey !== currentKeyRef.current) return;
        setProgressState({ key: serializedKey, progress: p });
      };
      return client.analyze({ sessionId, resultId, meta: meta!, axis: axis!, params, overrides }, signal, onProgress);
    },
    enabled: meta !== undefined && axis !== null,
    gcTime: CACHE_MS,
    // The answer depends only on the key, so a cached result never goes stale.
    staleTime: Infinity,
    // A failed analysis is deterministic, so only a download that may have hit a blip is retried.
    retry: (count, error) => error instanceof ApiClientError && shouldRetry(count, error),
  });

  const progress: AnalysisProgress =
    progressState?.key === serializedKey ? progressState.progress : { phase: "queued" };

  // A stored analysis needs no recordings, so there is nothing to have ready for the other axis.
  const analysedHere = query.isSuccess && !query.data.stored;
  useEffect(() => {
    if (!analysedHere || !meta || !axis || resultId !== undefined) return;
    const scope = `${sessionId}:${meta.created_at}`;
    if (prefetchedScopeRef.current === scope) return;
    prefetchedScopeRef.current = scope;
    // A vector direction is a belt segment, which has its own analysis and nothing to prefetch here.
    const otherAxes = meta.segments.map((s) => s.axis).filter((a): a is Axis => typeof a === "string" && a !== axis);
    const uniqueAxes = [...new Set(otherAxes)];
    for (const otherAxis of uniqueAxes) {
      client.prefetch({ sessionId, resultId, meta, axis: otherAxis });
    }
  }, [analysedHere, sessionId, resultId, meta, axis, client]);

  return { ...query, progress };
}
