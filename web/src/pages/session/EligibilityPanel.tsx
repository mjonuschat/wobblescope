import { CircleCheckIcon, OctagonXIcon, TriangleAlertIcon } from "lucide-react";

import { pointLabel } from "@/components/charts/options";
import { Checkbox } from "@mjonuschat/ui-kit/ui/checkbox";
import { Label } from "@mjonuschat/ui-kit/ui/label";
import type { Analysis } from "@/lib/generated/Analysis";
import type { DatasetDecision } from "@/lib/generated/DatasetDecision";
import type { ProbePoint } from "@/lib/generated/ProbePoint";
import { Alert } from "@mjonuschat/ui-kit/Alert";

/** The chips with a dataset that health or coverage excludes, or that an override includes. */
function overridable(analysis: Analysis) {
  const chips = new Map<string, { overridden: boolean }>();
  for (const d of analysis.eligibility.decisions) {
    if (d.decision === "Included") continue;
    const entry = chips.get(d.chip) ?? { overridden: false };
    entry.overridden ||= d.decision === "Overridden";
    chips.set(d.chip, entry);
  }
  return chips;
}

export function explainReason(reason: string): string {
  if (reason === "degraded capture health") return "The capture looks unreliable. The health notes say why.";
  const missing = /^incomplete coverage: (.*)$/.exec(reason)?.[1];
  if (missing) return `The capture is incomplete: ${missing}`;
  return reason;
}

type Tone = "good" | "warn" | "bad";

export function verdict(d: DatasetDecision): { tone: Tone; headline: string; detail: string } {
  const detail = d.reasons.map(explainReason).join(" ");
  if (d.decision === "Excluded") return { tone: "bad", headline: "Left out", detail };
  if (d.decision === "Overridden") return { tone: "warn", headline: "Included at your request", detail };
  return { tone: "good", headline: "Good data", detail: "" };
}

export const TONES = {
  good: { Icon: CircleCheckIcon, className: "text-success" },
  warn: { Icon: TriangleAlertIcon, className: "text-warning" },
  bad: { Icon: OctagonXIcon, className: "text-destructive" },
} as const;

/** Whether a decision needs the user's eye: a chip left out, included on request, or dropped. */
function needsAttention(d: DatasetDecision): boolean {
  return d.decision !== "Included" || d.dropped !== null;
}

/** Whether the data of this axis holds anything to show; good data on every chip shows nothing. */
export function hasDataIssues(analysis: Analysis): boolean {
  return analysis.eligibility.decisions.some(needsAttention) || analysis.failures.length > 0;
}

export function EligibilityPanel({
  analysis,
  probePoints,
  overrides,
  onOverridesChange,
  readOnly = false,
  label,
}: {
  analysis: Analysis;
  probePoints: ProbePoint[];
  overrides: string[];
  onOverridesChange?: (overrides: string[]) => void;
  readOnly?: boolean;
  /** Names the block when more than one is on the page, such as "Axis X". */
  label?: string;
}) {
  if (!hasDataIssues(analysis)) return null;
  const { decisions } = analysis.eligibility;
  const manyPoints = new Set(decisions.map((d) => d.point)).size > 1;
  const overridableChips = overridable(analysis);
  // The override is per chip, so its checkbox sits under the chip's first decision that needs it.
  const checkboxAt = new Map<string, number>();
  decisions.forEach((d, index) => {
    if (d.decision !== "Included" && !checkboxAt.has(d.chip)) checkboxAt.set(d.chip, index);
  });
  return (
    <fieldset className="min-w-0" aria-label={label ? `Data quality, ${label}` : "Data quality"}>
      <Alert tone="warning" variant="inline">
        <ul className="space-y-2">
          {decisions.map((d, index) => {
            if (!needsAttention(d)) return null;
            const { headline, detail } = verdict(d);
            return (
              <li key={`${d.chip}-${d.point}`} className="space-y-0.5">
                <p>
                  <span className="font-mono font-medium">{d.chip}</span>
                  {manyPoints && <span className="text-muted-foreground"> at {pointLabel(d.point, probePoints)}</span>}:{" "}
                  {d.decision === "Included" ? "Included" : headline}
                </p>
                {detail && <p className="text-muted-foreground">{detail}</p>}
                {d.dropped !== null && <p>Could not be analysed: {d.dropped}</p>}
                {checkboxAt.get(d.chip) === index && (
                  <div className="flex items-center gap-2 pt-1 text-foreground">
                    <Checkbox
                      id={`include-${d.chip}`}
                      checked={overridableChips.get(d.chip)?.overridden ?? false}
                      disabled={readOnly}
                      onCheckedChange={(checked) =>
                        onOverridesChange?.(checked ? [...overrides, d.chip] : overrides.filter((c) => c !== d.chip))
                      }
                    />
                    <Label htmlFor={`include-${d.chip}`} className="text-foreground">
                      Include {d.chip} anyway
                    </Label>
                  </div>
                )}
              </li>
            );
          })}
          {analysis.failures.map((f) => (
            <li key={`${f.chip}-${f.point}`}>
              {f.chip} at {pointLabel(f.point, probePoints)} could not be processed: {f.error}
            </li>
          ))}
        </ul>
      </Alert>
    </fieldset>
  );
}
