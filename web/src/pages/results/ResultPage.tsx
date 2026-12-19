import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import type { AnalysisResult } from "@/analysis/protocol";
import { useSessionAnalysis } from "@/analysis/useSessionAnalysis";
import { ArrowLeftIcon } from "lucide-react";

import { DownloadProgress } from "@/components/DownloadProgress";
import { axisTabClass, axisTabsListClass } from "@/lib/axisTabs";
import { Waiting } from "@/components/Waiting";
import { Button } from "@mjonuschat/ui-kit/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@mjonuschat/ui-kit/ui/tabs";
import { useCopyResult, useResult } from "@/lib/api/queries";
import { formatTime } from "@/lib/format";
import type { Axis } from "@/lib/generated/Axis";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { Profile } from "@/lib/generated/Profile";
import type { ResultDetail } from "@/lib/generated/ResultDetail";
import type { Selection } from "@/lib/generated/Selection";
import type { SourceChoice } from "@/lib/generated/SourceChoice";

import { AxisPairResults } from "../session/AxisPairResults";
import { AxisResults } from "../session/AxisResults";
import { MetaPanel } from "../session/MetaPanel";
import { ResultNameDialog } from "../session/ResultNameDialog";
import { RecommendationPanel, UNAVAILABLE_TEXT } from "../session/RecommendationPanel";
import { recommendedChips } from "../session/recommendedChips";
import { reportUnavailableReason } from "../session/selectedRecommendation";
import { defaultChoice } from "../session/selectionStore";
import { type AxisInput, useSelection } from "../session/useSelection";
import { compareAnalyses } from "./compare";
import { Alert } from "@mjonuschat/ui-kit/Alert";
import { PageHeader } from "@mjonuschat/ui-kit/PageHeader";
import { useResultsLayout } from "@/lib/resultsLayout";
import { ExportReportButton } from "@/report/ExportReportButton";
import type { ReportInput } from "@/report/reportData";

type AxisSnapshot = ResultDetail["record"]["axes"][number];

/**
 * Runs the saved samples through the current core in the background and says whether the
 * saved answer still holds. It never changes what the page shows.
 */
function Comparison({ rid, detail, axis }: { rid: string; detail: ResultDetail; axis: AxisSnapshot }) {
  const { record, meta } = detail;
  const fresh = useSessionAnalysis({
    sessionId: `result:${rid}`,
    resultId: rid,
    meta,
    axis: axis.axis,
    params: record.fit_params,
    overrides: record.overrides,
  });
  if (fresh.isPending) {
    const { progress } = fresh;
    const message =
      progress.phase === "queued"
        ? "Waiting for the previous analysis…"
        : progress.phase === "downloading"
          ? "Downloading the saved samples…"
          : "Checking the saved data with a fresh analysis…";
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">{message}</p>
        {progress.phase === "downloading" && <DownloadProgress loaded={progress.loaded} total={progress.total} />}
      </div>
    );
  }
  if (fresh.isError) {
    return (
      <p className="text-sm text-muted-foreground">The saved data could not be re-analysed: {fresh.error.message}</p>
    );
  }
  const { sameAnswer, differences } = compareAnalyses(axis.analysis, fresh.data.analysis);
  const versionDiffers = record.core_version !== fresh.data.analysis.core_version;
  return (
    <div className="space-y-2">
      {versionDiffers && (
        <Alert tone="warning">
          This result was saved with core {record.core_version} and re-analysed with core{" "}
          {fresh.data.analysis.core_version}. Differences below may come from the version.
        </Alert>
      )}
      {sameAnswer ? (
        <p className="text-sm text-muted-foreground">
          The saved data is intact: a fresh analysis gives the same answer.
        </p>
      ) : (
        <Alert tone="warning" role="alert" title="A fresh analysis of the saved data gives a different answer:">
          <ul className="list-disc pl-5">
            {differences.map((d) => (
              <li key={d}>
                {axis.axis} {d}
              </li>
            ))}
          </ul>
        </Alert>
      )}
    </div>
  );
}

function resultOf(axis: AxisSnapshot): AnalysisResult {
  return {
    analysis: axis.analysis,
    snippets: {
      perChip: axis.snippets.per_chip,
    },
  };
}

interface Shown {
  selection: Selection | null;
  pending: boolean;
  error: boolean;
}

function PairView({
  rid,
  detail,
  axes,
  supplying,
}: {
  rid: string;
  detail: ResultDetail;
  axes: [AxisSnapshot, AxisSnapshot];
  supplying: string[];
}) {
  return (
    <div className="space-y-4">
      {axes.map((axis) => (
        <Comparison key={axis.axis} rid={rid} detail={detail} axis={axis} />
      ))}
      <AxisPairResults
        columns={[
          {
            axis: axes[0].axis,
            result: resultOf(axes[0]),
            source: { sessionId: `result:${rid}`, resultId: rid, axis: axes[0].axis },
          },
          {
            axis: axes[1].axis,
            result: resultOf(axes[1]),
            source: { sessionId: `result:${rid}`, resultId: rid, axis: axes[1].axis },
          },
        ]}
        meta={detail.meta}
        overrides={detail.record.overrides}
        recommendedChips={supplying}
        readOnly
      />
    </div>
  );
}

function AxisView({
  rid,
  detail,
  axis,
  supplying,
}: {
  rid: string;
  detail: ResultDetail;
  axis: AxisSnapshot;
  supplying: string[];
}) {
  const { record, meta } = detail;
  const result = resultOf(axis);
  return (
    <div className="space-y-4">
      <Comparison rid={rid} detail={detail} axis={axis} />
      <AxisResults
        result={result}
        meta={meta}
        overrides={record.overrides}
        source={{ sessionId: `result:${rid}`, resultId: rid, axis: axis.axis }}
        recommendedChips={supplying}
        readOnly
      />
    </div>
  );
}

/**
 * The selection a record from before profiles was saved with: Balanced with Combined, which is
 * the worst case it stored for each axis.
 */
function legacySelection(axes: AxisSnapshot[]): Selection {
  const ofAxis = (axis: Axis): AxisSelection => {
    const saved = axes.find((a) => a.axis === axis);
    if (!saved) return { axis, chip: null, pick: null, contributors: [], snippet: null, unavailable: "no_axis" };
    const { worst_case: worst } = saved.analysis;
    const snippet = saved.snippets.worst_case;
    if (!worst || snippet === null) {
      return { axis, chip: null, pick: null, contributors: [], snippet: null, unavailable: "no_recommendation" };
    }
    return {
      axis,
      chip: null,
      pick: { name: worst.best.name, freq: worst.best.freq },
      contributors: [],
      snippet,
      unavailable: null,
    };
  };
  return { profile: "balanced", choice: "combined", best_y: null, axes: [ofAxis("X"), ofAxis("Y")] };
}

interface Explored {
  profile: Profile;
  choice: SourceChoice;
}

/** Offers to write the explored selection as a new result, leaving the saved one alone. */
function SaveAsNewButton({
  rid,
  defaultLabel,
  selection,
}: {
  rid: string;
  defaultLabel: string | null;
  /** The explored selection; null while it is being computed or when it failed. */
  selection: Selection | null;
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const copy = useCopyResult();

  function close(next: boolean) {
    setOpen(next);
    if (!next) copy.reset();
  }

  function submit(name: string) {
    if (selection === null || copy.isPending) return;
    const label = name === "" ? null : name;
    copy.mutate(
      { rid, body: { label, selection } },
      {
        onSuccess: (summary) => {
          close(false);
          toast.success(`Saved as ${label ?? summary.id}`, {
            action: {
              label: "Open",
              onClick: () => void navigate({ to: "/results/$rid", params: { rid: summary.id } }),
            },
          });
        },
      },
    );
  }

  return (
    <>
      <Button type="button" variant="outline" disabled={selection === null} onClick={() => setOpen(true)}>
        Save as new
      </Button>
      <ResultNameDialog
        open={open}
        onOpenChange={close}
        title="Save as new result"
        description="Writes this recommendation as a new result. The saved result stays as it is."
        defaultName={defaultLabel ?? ""}
        submitLabel="Save"
        pending={copy.isPending}
        error={copy.isError ? copy.error.message : null}
        onSubmit={submit}
      />
    </>
  );
}

export function ResultPage({ rid }: { rid: string }) {
  const query = useResult(rid);

  if (query.isPending) return <Waiting>Loading result…</Waiting>;
  if (query.isError) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">
          {query.error.message}
        </p>
        <Link to="/results" className="text-sm underline">
          Back to results
        </Link>
      </div>
    );
  }

  return <ResultContent rid={rid} detail={query.data} />;
}

function ResultContent({ rid, detail }: { rid: string; detail: ResultDetail }) {
  const [selected, setSelected] = useState<Axis | null>(null);
  const layout = useResultsLayout();
  const { record, meta } = detail;
  const saved = record.selection ?? legacySelection(record.axes);
  // What the user picked on top of the saved selection; null while the controls match it.
  const [picked, setPicked] = useState<Explored | null>(null);
  const explored =
    picked !== null &&
    (picked.profile !== saved.profile || JSON.stringify(picked.choice) !== JSON.stringify(saved.choice))
      ? picked
      : null;
  const profile = explored?.profile ?? saved.profile;
  const choice = explored?.choice ?? saved.choice;
  const inputOf = (a: Axis): AxisInput => {
    // The saved picks are shown as stored, so nothing is computed until the controls move.
    if (explored === null) return { state: "pending" };
    const snapshot = record.axes.find((s) => s.axis === a);
    return snapshot ? { state: "ready", analysis: snapshot.analysis } : { state: "absent" };
  };
  const computed = useSelection({ profile, choice, x: inputOf("X"), y: inputOf("Y") });
  const shown: Shown = explored === null ? { selection: saved, pending: false, error: false } : computed;
  const { selection, error } = shown;
  const chips = [...new Set(record.axes.flatMap((a) => a.analysis.per_chip.map((c) => c.chip)))];
  const axes = record.axes.map((a) => a.axis);
  const axis = record.axes.find((a) => a.axis === selected) ?? record.axes[0];
  const pair =
    layout === "side-by-side" && record.axes.length >= 2
      ? ([record.axes[0], record.axes[1]] as [AxisSnapshot, AxisSnapshot])
      : null;

  const exploring = explored !== null && (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm text-muted-foreground">Not saved</p>
      <Button type="button" variant="outline" onClick={() => setPicked(null)}>
        Back to saved
      </Button>
      <SaveAsNewButton rid={rid} defaultLabel={record.label} selection={selection} />
    </div>
  );
  const panel = (
    <RecommendationPanel
      axes={record.axes.map((a) => ({ axis: a.axis, analysis: a.analysis }))}
      profile={profile}
      choice={choice}
      chips={chips}
      selection={selection}
      pending={shown.pending}
      selectionFailed={error}
      onProfile={(next) => setPicked({ profile: next, choice: defaultChoice(next) })}
      onChoice={(next) => setPicked({ profile, choice: next })}
      probePoints={meta.probe_points}
      actions={exploring}
    />
  );
  const supplying = recommendedChips(selection);
  // Any axis the report would cover whose pick the selection could not actually find; `no_axis` is
  // not a failure here, since the report simply has no row for an axis the session lacks.
  const reportUnavailable = selection ? reportUnavailableReason(axes, selection) : null;
  const reportInput: Omit<ReportInput, "exportedAt"> | null =
    shown.pending || shown.error || selection === null || reportUnavailable !== null
      ? null
      : {
          meta,
          axes: record.axes.map((a) => ({ axis: a.axis, analysis: a.analysis })),
          selection,
          saved: {
            id: record.id,
            label: record.label,
            createdAt: record.created_at,
            daemonVersion: record.daemon_version,
            explored: explored !== null,
          },
        };

  return (
    <div className={`mx-auto space-y-6 ${pair ? "max-w-[1600px]" : "max-w-5xl"}`}>
      <PageHeader
        title={record.label ?? record.id}
        leading={
          <Button
            render={<Link to="/results" />}
            nativeButton={false}
            variant="outline"
            size="icon"
            aria-label="Back to results"
          >
            <ArrowLeftIcon />
          </Button>
        }
        actions={
          <ExportReportButton
            input={reportInput}
            source={{ sessionId: `result:${rid}`, resultId: rid, meta }}
            reason={reportUnavailable ? UNAVAILABLE_TEXT[reportUnavailable] : null}
          />
        }
      />
      <p className="text-sm text-muted-foreground">
        Saved {formatTime(record.created_at)} from session{" "}
        <Link to="/sessions/$id" params={{ id: record.session_id }} className="underline">
          {record.session_id}
        </Link>
        , core {record.core_version}
      </p>
      <MetaPanel meta={meta} analyses={record.axes.map((a) => ({ axis: a.axis, analysis: a.analysis }))} />
      {axis === undefined ? (
        <p className="text-sm">This result holds no analysed axis.</p>
      ) : pair ? (
        <>
          {panel}
          <PairView rid={rid} detail={detail} axes={pair} supplying={supplying} />
        </>
      ) : (
        <>
          {panel}
          <Tabs value={axis.axis} onValueChange={(value) => setSelected(value as Axis)}>
            <TabsList variant="line" className={axisTabsListClass}>
              {axes.map((a) => (
                <TabsTrigger key={a} value={a} className={axisTabClass}>
                  Axis {a}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <AxisView key={axis.axis} rid={rid} detail={detail} axis={axis} supplying={supplying} />
        </>
      )}
    </div>
  );
}
