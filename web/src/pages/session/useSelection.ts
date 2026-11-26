import { useEffect, useState } from "react";

import { type AnalysisClient, getAnalysisClient } from "@/analysis/client";
import type { Analysis } from "@/lib/generated/Analysis";
import type { Axis } from "@/lib/generated/Axis";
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

/** What a selection or a failure was computed for. Analyses compare by identity. */
interface Inputs {
  profile: Profile;
  choiceKey: string;
  x: Analysis | null;
  y: Analysis | null;
}

type Outcome = { inputs: Inputs; selection: Selection } | { inputs: Inputs; error: true };

const sameInputs = (a: Inputs, b: Inputs) =>
  a.profile === b.profile && a.choiceKey === b.choiceKey && a.x === b.x && a.y === b.y;

/**
 * The profile's picks from the chosen source for both axes, computed by the worker. Best Y needs
 * both axes, so it waits until neither is pending; any other choice is computed as soon as one
 * axis is ready, with the pending axis as `null`, and again when that axis arrives. `pendingAxes`
 * names the axes still being analysed. `selection` is only ever one computed for exactly the
 * current profile, choice and analyses; while those differ from it, `pending` holds. A failed
 * computation sets `error` until the inputs change.
 */
export function useSelection({ profile, choice, x, y, client = getAnalysisClient() }: Args) {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const pendingAxes = (
    [
      ["X", x],
      ["Y", y],
    ] as const
  )
    .filter(([, input]) => input.state === "pending")
    .map(([axis]) => axis satisfies Axis);
  const anyReady = x.state === "ready" || y.state === "ready";
  const waiting = pendingAxes.length > 0 && (choice === "best_y" || !anyReady);
  const xAnalysis = analysisOf(x);
  const yAnalysis = analysisOf(y);
  // A chip choice is a new object on every render of a caller that builds it inline.
  const choiceKey = JSON.stringify(choice);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `choiceKey` stands for `choice`.
  useEffect(() => {
    if (waiting) return;
    let current = true;
    const inputs: Inputs = { profile, choiceKey, x: xAnalysis, y: yAnalysis };
    client.select({ profile, choice, x: xAnalysis, y: yAnalysis }).then(
      (selection) => {
        if (current) setOutcome({ inputs, selection });
      },
      () => {
        if (current) setOutcome({ inputs, error: true });
      },
    );
    return () => {
      current = false;
    };
  }, [client, waiting, profile, choiceKey, xAnalysis, yAnalysis]);

  const matching =
    outcome && sameInputs(outcome.inputs, { profile, choiceKey, x: xAnalysis, y: yAnalysis }) ? outcome : null;
  const selection = !waiting && matching && "selection" in matching ? matching.selection : null;
  const error = !waiting && matching !== null && "error" in matching;
  return { selection, pending: !error && selection === null, error, pendingAxes };
}
