import { type ReactNode, useState } from "react";

import { useBelts } from "@/analysis/useBelts";
import { ExportBeltsReportButton } from "@/report/ExportReportButton";
import { Tabs, TabsList, TabsTrigger } from "@mjonuschat/ui-kit/ui/tabs";
import { chipLabel } from "@/lib/format";
import type { BeltHealth } from "@/lib/generated/BeltHealth";
import type { BeltImbalance } from "@/lib/generated/BeltImbalance";
import type { SessionMeta } from "@/lib/generated/SessionMeta";

import type { Header } from "../SessionResults";
import { BeltView } from "./BeltView";
import { type BeltNames, beltNames } from "./beltNames";
import { imbalanceText } from "./beltText";
import { healthGrade } from "./healthGrade";

/** Shake&Tune's default; the chart zoom covers closer looks. */
const MAX_FREQ = 200;

/** The similarity, belt level and health rows, styled like the progress panel's labelled rows. */
function BeltSummary({
  similarity,
  health,
  imbalance,
  names,
}: {
  names: BeltNames;
  similarity: number;
  health: BeltHealth;
  imbalance: BeltImbalance;
}) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Estimated similarity</dt>
      <dd>{Number.isFinite(similarity) ? `${similarity.toFixed(1)}%` : "\u2013"}</dd>
      <dt className="text-muted-foreground">Belt level</dt>
      <dd>{imbalanceText(imbalance, names)}</dd>
      <dt className="text-muted-foreground">Mechanical health</dt>
      <dd>{healthGrade(health)} (experimental)</dd>
    </dl>
  );
}

/** The chip switcher; it sits in the Result card and drives both cards below it. */
function ChipTabs({ chips, chip, onChange }: { chips: string[]; chip: string; onChange: (chip: string) => void }) {
  return (
    <Tabs value={chip} onValueChange={onChange}>
      <TabsList variant="line">
        {chips.map((name) => (
          <TabsTrigger key={name} value={name} className="after:bg-primary">
            {chipLabel(name)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/**
 * Owns the chip so the top card and the comparison card below it show the same
 * analysis.
 */
export function BeltResults({ id, meta, header }: { id: string; meta: SessionMeta; header: Header }) {
  const chips = meta.chips.map((c) => c.name);
  const names = beltNames(meta);
  const [selected, setSelected] = useState<string | null>(null);
  const chip = selected && chips.includes(selected) ? selected : chips[0];
  const [includedChip, setIncludedChip] = useState<string | null>(null);
  const query = useBelts({
    sessionId: id,
    meta,
    chip: chip ?? "",
    maxFreq: MAX_FREQ,
    includeExcluded: includedChip === chip,
    enabled: chip !== undefined,
  });

  const analysis = query.data ?? null;
  const result = analysis ? analysis.result : null;
  // Absent once the comparison has resolved with no result (a belt missing, excluded or failed);
  // shown disabled while it is still pending.
  const showExport = query.isPending || result !== null;
  const summary: ReactNode =
    chip === undefined ? null : (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <ChipTabs chips={chips} chip={chip} onChange={setSelected} />
          {showExport && (
            <div className="ml-auto flex items-center gap-2">
              <ExportBeltsReportButton input={analysis && result ? { meta, analysis } : null} />
            </div>
          )}
        </div>
        {result && (
          <BeltSummary
            similarity={result.similarity}
            health={result.health}
            imbalance={result.imbalance}
            names={names}
          />
        )}
      </div>
    );

  return (
    <div className="space-y-4">
      {header(null, summary)}
      {chip === undefined ? (
        <p className="text-sm">This session has no recordings to analyse.</p>
      ) : (
        <BeltView chip={chip} query={query} names={names} onInclude={() => setIncludedChip(chip)} />
      )}
    </div>
  );
}
