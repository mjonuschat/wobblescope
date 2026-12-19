import { type ReactNode, useState } from "react";

import { useSessionAnalysis } from "@/analysis/useSessionAnalysis";
import { Panel } from "@mjonuschat/ui-kit/Panel";
import { axisTabClass, axisTabsListClass } from "@/lib/axisTabs";
import { useResultsLayout } from "@/lib/resultsLayout";
import { Waiting } from "@/components/Waiting";
import { Button } from "@mjonuschat/ui-kit/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@mjonuschat/ui-kit/ui/tabs";
import { useSession } from "@/lib/api/queries";
import type { Axis } from "@/lib/generated/Axis";
import type { FitParams } from "@/lib/generated/FitParams";
import type { SessionMeta } from "@/lib/generated/SessionMeta";

import { analysisFailed } from "./analysisFailed";
import { AxesMapResults } from "./AxesMapResults";
import { AxisPairResults, type PairColumn } from "./AxisPairResults";
import { AxisResults } from "./AxisResults";
import { FitSettingsForm } from "./FitSettingsForm";
import { MetaPanel } from "./MetaPanel";
import { BeltResults } from "./belts/BeltResults";
import { UnsupportedDirections } from "./belts/UnsupportedDirections";
import { VibrationsResults } from "./vibrations/VibrationsResults";
import { SaveResultButton } from "./SaveResultDialog";
import { ExportReportButton } from "@/report/ExportReportButton";
import type { ReportInput } from "@/report/reportData";
import { RecommendationPanel, UNAVAILABLE_TEXT } from "./RecommendationPanel";
import { recommendedChips } from "./recommendedChips";
import { sessionAxes } from "./axes";
import { baselineFor, baselineForAxes } from "./fit";
import { reportUnavailableReason } from "./selectedRecommendation";
import { useSessionSelection } from "./selectionStore";
import { type AxisInput, useSelection } from "./useSelection";

type AnalysisQuery = ReturnType<typeof useSessionAnalysis>;

function analysisPlaceholder(query: AnalysisQuery, axis: Axis): ReactNode {
  if (query.isPending) {
    const { progress } = query;
    const message =
      progress.phase === "queued"
        ? "Waiting for the previous analysis…"
        : progress.phase === "downloading"
          ? `Downloading samples for axis ${axis}…`
          : `Analysing axis ${axis}…`;
    const download = progress.phase === "downloading" ? { loaded: progress.loaded, total: progress.total } : undefined;
    return <Waiting download={download}>{message}</Waiting>;
  }
  if (query.isError) {
    return (
      <p role="alert" className="rounded-lg border border-destructive p-4 text-sm text-destructive">
        {analysisFailed(query.error.message)}
      </p>
    );
  }
  return null;
}

function AnalysisView({
  sessionId,
  query,
  axis,
  meta,
  overrides,
  recommendedChips,
  onOverridesChange,
}: {
  sessionId: string;
  query: AnalysisQuery;
  axis: Axis;
  meta: SessionMeta;
  overrides: string[];
  recommendedChips: string[];
  onOverridesChange: (overrides: string[]) => void;
}) {
  const placeholder = analysisPlaceholder(query, axis);
  if (placeholder || !query.data) return placeholder;
  return (
    <AxisResults
      result={query.data}
      meta={meta}
      overrides={overrides}
      source={{ sessionId, axis }}
      recommendedChips={recommendedChips}
      onOverridesChange={onOverridesChange}
    />
  );
}

export function SessionResults({ id, header = defaultHeader }: { id: string; header?: Header }) {
  const session = useSession(id);
  if (session.isPending) {
    return (
      <div className="space-y-4">
        {header(null)}
        <Waiting>Loading session…</Waiting>
      </div>
    );
  }
  if (session.isError) {
    return (
      <div className="space-y-4">
        {header(null)}
        <p role="alert" className="text-sm text-destructive">
          {session.error.message}
        </p>
      </div>
    );
  }
  const { meta, summary } = session.data;
  switch (summary.kind) {
    case "belts":
      return <BeltResults id={id} meta={meta} header={header} />;
    case "axesmap":
      return (
        <div className="space-y-4">
          <AxesMapResults id={id} meta={meta} header={header} />
          <MetaPanel meta={meta} healthShownAbove />
        </div>
      );
    case "vibrations":
      return (
        <div className="space-y-4">
          <VibrationsResults id={id} meta={meta} header={header} />
          <MetaPanel meta={meta} />
        </div>
      );
    case "other":
      return (
        <div className="space-y-4">
          {header(null)}
          <UnsupportedDirections meta={meta} />
        </div>
      );
    case "axes":
      return <Loaded id={id} meta={meta} header={header} />;
  }
}

/**
 * What shows above the analysis. It gets the page's actions (Save result and Export report), or
 * null while there is nothing to act on yet, and the belt similarity rows, or null when there are
 * none, and places them where the page wants them.
 */
export type Header = (actions: ReactNode, summary?: ReactNode) => ReactNode;

const defaultHeader: Header = (actions, summary) =>
  summary ? (
    <Panel title="Result" action={actions}>
      {summary}
    </Panel>
  ) : actions ? (
    <div className="flex justify-end">{actions}</div>
  ) : null;

function Loaded({ id, meta, header }: { id: string; meta: SessionMeta; header: Header }) {
  const layout = useResultsLayout();
  const [selected, setSelected] = useState<Axis | null>(null);
  // The settings the user applied. Until they do, the fit starts from what the session recorded.
  const [applied, setApplied] = useState<FitParams | null>(null);
  const [overrides, setOverrides] = useState<string[]>([]);
  const [reanalyse, setReanalyse] = useState(false);

  // Only a session of X and Y segments gets here, so no vector is dropped.
  const axes = sessionAxes(meta);
  const axis = selected && axes.includes(selected) ? selected : (axes[0] ?? null);
  const together = layout === "side-by-side" && axes.length >= 2;
  const baseline = together ? baselineForAxes(meta, axes) : baselineFor(meta, axis ?? "X");
  const params = applied ?? baseline.params;
  // The daemon analysed with the recorded settings, so anything else is analysed here.
  const stored = applied === null && overrides.length === 0 && !reanalyse;
  // Every axis is analysed, so that a save keeps both and a switch of tab shows at once.
  const queries = [
    useSessionAnalysis({ sessionId: id, meta, axis: axes[0] ?? null, params, overrides, stored }),
    useSessionAnalysis({ sessionId: id, meta, axis: axes[1] ?? null, params, overrides, stored }),
  ];
  const queryOf = (a: Axis) => queries[Math.max(0, axes.indexOf(a))];
  const query = queryOf(axis ?? "X");

  // An axis the session lacks, or whose analysis failed, has no picks; Best Y then says so.
  const inputOf = (a: Axis): AxisInput => {
    if (!axes.includes(a)) return { state: "absent" };
    const q = queryOf(a);
    if (q.data) return { state: "ready", analysis: q.data.analysis };
    if (q.isError) return { state: "absent" };
    return { state: "pending" };
  };
  const x = inputOf("X");
  const y = inputOf("Y");
  const { profile, choice, setProfile, setChoice } = useSessionSelection(id);
  const { selection, pending, error, pendingAxes } = useSelection({ profile, choice, x, y });
  const chips = [
    ...new Set([x, y].flatMap((input) => (input.state === "ready" ? input.analysis.per_chip.map((c) => c.chip) : []))),
  ];
  // While an axis is pending its chips are not known yet, so a stored chip is not called unavailable.
  if ((pending || pendingAxes.length > 0) && typeof choice === "object" && !chips.includes(choice.chip))
    chips.push(choice.chip);

  const supplying = recommendedChips(selection);
  const shownStored = queries.map((q) => q.data).find((data) => data?.stored);

  const save =
    axis === null ? null : (
      <SaveResultButton
        sessionId={id}
        meta={meta}
        params={params}
        overrides={overrides}
        axes={axes.map((a) => ({ axis: a, result: queryOf(a).data ?? null, failed: queryOf(a).isError }))}
        selection={selection}
        selectionFailed={error}
      />
    );
  const readyAxes = axes.flatMap((a) => {
    const data = queryOf(a).data;
    return data ? [{ axis: a, analysis: data.analysis }] : [];
  });
  // Any axis the report would cover whose pick the selection could not actually find; `no_axis` is
  // not a failure here, since the report simply has no row for an axis the session lacks.
  const reportUnavailable = selection
    ? reportUnavailableReason(
        readyAxes.map(({ axis: a }) => a),
        selection,
      )
    : null;
  const reportInput: Omit<ReportInput, "exportedAt"> | null =
    selection === null || pending || readyAxes.length !== axes.length || reportUnavailable !== null
      ? null
      : { meta, axes: readyAxes, selection, saved: null };
  const actions =
    axis === null ? null : (
      <>
        {save}
        <ExportReportButton
          input={reportInput}
          source={{ sessionId: id, meta }}
          reason={reportUnavailable ? UNAVAILABLE_TEXT[reportUnavailable] : null}
        />
      </>
    );
  const column = (a: Axis): PairColumn => ({
    axis: a,
    result: queryOf(a).data ?? null,
    placeholder: analysisPlaceholder(queryOf(a), a),
    source: { sessionId: id, axis: a },
  });

  return (
    <div className="space-y-4">
      {header(actions)}
      {shownStored && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">
            Analysed by version {shownStored.analysis.core_version} when the test ended.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setReanalyse(true)}>
            Re-analyse
          </Button>
        </div>
      )}
      {axis === null ? (
        <p className="text-sm">This session has no recordings to analyse.</p>
      ) : (
        <>
          <RecommendationPanel
            axes={axes.map((a) => ({
              axis: a,
              analysis: queryOf(a).data?.analysis ?? null,
              analysing: queryOf(a).isPending,
            }))}
            profile={profile}
            choice={choice}
            chips={chips}
            selection={selection}
            pending={pending}
            selectionFailed={error}
            onProfile={setProfile}
            onChoice={setChoice}
            probePoints={meta.probe_points}
          />
          {together ? (
            <AxisPairResults
              columns={[column(axes[0]), column(axes[1])]}
              meta={meta}
              overrides={overrides}
              recommendedChips={supplying}
              onOverridesChange={setOverrides}
            />
          ) : (
            <>
              <Tabs value={axis} onValueChange={(value) => setSelected(value as Axis)}>
                <TabsList variant="line" className={axisTabsListClass}>
                  {axes.map((a) => (
                    <TabsTrigger key={a} value={a} className={axisTabClass}>
                      Axis {a}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              <AnalysisView
                sessionId={id}
                query={query}
                axis={axis}
                meta={meta}
                overrides={overrides}
                recommendedChips={supplying}
                onOverridesChange={setOverrides}
              />
            </>
          )}
          <FitSettingsForm
            key={applied ? "applied" : together ? "both" : axis}
            baseline={baseline}
            applied={applied}
            onApply={setApplied}
            onReset={() => setApplied(null)}
          />
        </>
      )}
      <MetaPanel
        meta={meta}
        analysis={query.data?.analysis ?? null}
        analyses={(["X", "Y"] as Axis[]).flatMap((a) => {
          if (!axes.includes(a)) return [];
          const ready = queryOf(a).data?.analysis;
          return ready ? [{ axis: a, analysis: ready }] : [];
        })}
      />
    </div>
  );
}
