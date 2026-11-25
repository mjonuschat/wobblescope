import { useEffect, useState } from "react";

import { type AnalysisClient, getAnalysisClient } from "@/analysis/client";
import type { Analysis } from "@/lib/generated/Analysis";
import type { Profile } from "@/lib/generated/Profile";
import type { Selection } from "@/lib/generated/Selection";
import type { SourceChoice } from "@/lib/generated/SourceChoice";

/** One axis as the selection sees it. A session without the axis, or an analysis that failed, is `absent`. */
export type AxisInput = { state: "pending" } | { state: "absent" } | { state: "ready"; analysis: Analysis };

interface Args {
  profile: Profile;
  choice: SourceChoice;
  x: AxisInput;
  y: AxisInput;
  client?: AnalysisClient;
}

const analysisOf = (input: AxisInput): Analysis | null => (input.state === "ready" ? input.analysis : null);

/**
 * The profile's picks from the chosen source for both axes, computed by the worker once neither
 * axis is pending. The previous selection stays while a new one is computed. `pending` holds
 * while an axis is pending and until the first selection arrives.
 */
export function useSelection({ profile, choice, x, y, client = getAnalysisClient() }: Args) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const waiting = x.state === "pending" || y.state === "pending";
  const xAnalysis = analysisOf(x);
  const yAnalysis = analysisOf(y);
  // A chip choice is a new object on every render of a caller that builds it inline.
  const choiceKey = JSON.stringify(choice);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `choiceKey` stands for `choice`.
  useEffect(() => {
    if (waiting) return;
    let current = true;
    client.select({ profile, choice, x: xAnalysis, y: yAnalysis }).then(
      (next) => {
        if (current) setSelection(next);
      },
      // The worker answers `select` from memory; a failure leaves the previous selection.
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, waiting, profile, choiceKey, xAnalysis, yAnalysis]);

  return { selection, pending: waiting || selection === null };
}
