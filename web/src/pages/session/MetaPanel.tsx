import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { Field, Fields } from "@mjonuschat/ui-kit/Fields";
import { Panel } from "@mjonuschat/ui-kit/Panel";
import { pointLabel } from "@/components/charts/options";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@mjonuschat/ui-kit/ui/table";
import { formatTime } from "@/lib/format";
import type { Axis } from "@/lib/generated/Axis";
import type { Analysis } from "@/lib/generated/Analysis";
import type { Outcome } from "@/lib/generated/Outcome";
import type { SessionMeta } from "@/lib/generated/SessionMeta";

import { formatMap } from "./axesMapFormat";
import { angleLabel, RESOLUTIONS } from "@/pages/run/planning";
import { directionLabel } from "./belts/UnsupportedDirections";
import { TONES } from "./EligibilityPanel";
import { effectiveSettings } from "./fit";
import { subheadingClass } from "@mjonuschat/ui-kit/CardLabel";

function outcomeText(outcome: Outcome): string {
  if (outcome === "Complete") return "Complete";
  if ("Incomplete" in outcome) return `Incomplete: ${outcome.Incomplete.reason}`;
  return `Failed: ${outcome.Failed.reason}`;
}

function sourceText(meta: SessionMeta): string {
  return meta.source === "Capture" ? "Wobblescope" : "CSV";
}

function fileName(meta: SessionMeta): string | null {
  return meta.source === "Capture" ? null : meta.source.CsvImport.original_file_name;
}

const row = (label: string, value: React.ReactNode, className?: string) => (
  <Field key={label} label={label} className={className}>
    {value}
  </Field>
);

function positionText(position: [number, number, number] | null): string {
  if (!position) return "Not recorded";
  const [x, y, z] = position;
  return `X: ${x}, Y: ${y}, Z: ${z}`;
}

function ProbePoints({ points }: { points: SessionMeta["probe_points"] }) {
  const [open, setOpen] = useState(false);
  if (points.length === 0) return <>Not recorded</>;
  if (points.length === 1) return <>{positionText(points[0].position)}</>;
  return (
    <div>
      <div className="flex items-center gap-2">
        {open ? (
          <span className="text-muted-foreground">{points.length} points</span>
        ) : (
          positionText(points[0].position)
        )}
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? "Show only the first point" : `Show all ${points.length} points`}
          onClick={() => setOpen(!open)}
          className="rounded p-0.5 text-muted-foreground hover:text-foreground"
        >
          <ChevronDownIcon aria-hidden="true" className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>
      {open && (
        <ol className="mt-1 space-y-0.5">
          {points.map((p, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: points are recorded in order and have no id
            <li key={i}>
              <span className="text-muted-foreground">{i + 1}</span> {positionText(p.position)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * The recordings whose own segment showed a problem, which the chip's overall health hides.
 * Recordings of one chip with the same notes are listed once, so a fault that hit every
 * recording reads as one line.
 */
function degradedSegments(meta: SessionMeta) {
  const groups = new Map<string, { chip: string; notes: string[]; wheres: string[]; count: number }>();
  meta.segments.forEach((segment, index) => {
    for (const f of segment.files.filter((file) => file.health === "Degraded")) {
      const chip = meta.chips[f.chip]?.name ?? `chip ${f.chip}`;
      const where = meta.vibrations_run
        ? `Angle ${index + 1} (${angleLabel(segment.axis)}, ${pointLabel(segment.point, meta.probe_points)})`
        : `Segment ${index + 1} (${directionLabel(segment.axis)}, ${pointLabel(segment.point, meta.probe_points)})`;
      const key = `${chip}|${f.health_notes.join("\n")}`;
      const group = groups.get(key) ?? { chip, notes: f.health_notes, wheres: [], count: 0 };
      group.wheres.push(where);
      group.count += 1;
      groups.set(key, group);
    }
  });
  return [...groups.entries()].map(([key, g]) => ({
    key,
    where: g.count > 1 && g.count === meta.segments.length ? `All ${g.count} recordings` : g.wheres.join("; "),
    chip: g.chip,
    notes: g.notes,
  }));
}

/** How one axis used a chip, or `null` when the axis holds no dataset of the chip. */
function chipUse(analysis: Analysis, chip: string): { text: string; tone: keyof typeof TONES } | null {
  const own = analysis.eligibility.decisions.filter((d) => d.chip === chip);
  if (own.length === 0) return null;
  if (own.some((d) => d.decision === "Excluded")) return { text: "Left out", tone: "bad" };
  if (own.some((d) => d.dropped !== null)) return { text: "Could not be analysed", tone: "warn" };
  if (own.some((d) => d.decision === "Overridden")) return { text: "Included at your request", tone: "warn" };
  return { text: "Used", tone: "good" };
}

function UsedIn({ analyses, chip }: { analyses: { axis: Axis; analysis: Analysis }[]; chip: string }) {
  const uses = analyses.flatMap(({ axis, analysis }) => {
    const use = chipUse(analysis, chip);
    return use ? [{ axis, ...use }] : [];
  });
  if (uses.length === 0) return <>–</>;
  return (
    <ul className="space-y-0.5">
      {uses.map(({ axis, text, tone }) => {
        const { Icon, className } = TONES[tone];
        return (
          <li key={axis} className="flex items-center gap-2">
            <Icon aria-hidden="true" className={`size-4 shrink-0 ${className}`} />
            <span>
              <span className="font-mono text-muted-foreground">{axis}</span> {text}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function MetaPanel({
  meta,
  analysis = null,
  analyses = [],
  healthShownAbove = false,
}: {
  meta: SessionMeta;
  analysis?: Analysis | null;
  /** The analysis of each axis, which says how every chip was used. */
  analyses?: { axis: Axis; analysis: Analysis }[];
  /** The page already lists the chips' health notes, so this panel need not repeat them. */
  healthShownAbove?: boolean;
}) {
  const fit = analysis ? effectiveSettings(analysis) : null;
  const s = meta.settings;
  const degraded = degradedSegments(meta);
  const usesShaper = !meta.axes_map_run && !meta.vibrations_run;
  return (
    <Panel title="Session" label="Session details">
      <Fields aria-label="The recording">
        {row("Source", sourceText(meta))}
        {fileName(meta) !== null && row("File name", fileName(meta))}
        {row("Created", formatTime(meta.created_at))}
        {row(
          "Mode",
          meta.axes_map_run
            ? "Axes map calibration"
            : meta.vibrations_run
              ? "Vibrations profile"
              : (meta.mode ?? "Not recorded"),
        )}
        {row("Outcome", outcomeText(meta.outcome))}
        <Field label="Probe points" className={meta.vibrations_run ? undefined : "col-span-full"}>
          <ProbePoints points={meta.probe_points} />
        </Field>
        {meta.vibrations_run &&
          row(
            "Angular resolution",
            (
              RESOLUTIONS.find((r) => r.value === String(meta.vibrations_run?.angular_step ?? "motors")) ??
              RESOLUTIONS[0]
            ).label,
          )}
      </Fields>
      <Fields aria-label="The printer">
        {row("Printer", meta.printer?.name ?? "Not recorded")}
        {meta.printer?.klipper_version && row("Klipper", meta.printer.klipper_version, "col-span-2 lg:col-span-3")}
        {/* The input shaper's settings, which the axes map and vibrations runs do not use. */}
        {usesShaper &&
          meta.printer?.square_corner_velocity != null &&
          row("Square corner velocity", `${meta.printer.square_corner_velocity} mm/s`)}
        {usesShaper &&
          meta.printer?.damping_ratio_x != null &&
          row("Damping ratio X", String(meta.printer.damping_ratio_x))}
        {usesShaper &&
          meta.printer?.damping_ratio_y != null &&
          row("Damping ratio Y", String(meta.printer.damping_ratio_y))}
      </Fields>
      {meta.axes_map_run && (
        <Fields aria-label="Calibration settings">
          {row("Speed", `${meta.axes_map_run.speed} mm/s`)}
          {row("Acceleration", `${meta.axes_map_run.accel} mm/s²`)}
          {row("Z height", `${meta.axes_map_run.z_height} mm`)}
        </Fields>
      )}
      {meta.vibrations_run && (
        <Fields aria-label="Vibrations settings">
          {row("Size", `${meta.vibrations_run.size} mm`)}
          {row("Z height", `${meta.vibrations_run.z_height} mm`)}
          {row("Start speed", `${meta.vibrations_run.min_speed} mm/s`)}
          {row("End speed", `${meta.vibrations_run.max_speed} mm/s`)}
          {row("Speed step", `${meta.vibrations_run.speed_increment} mm/s`)}
          {row("Acceleration", `${meta.vibrations_run.accel} mm/s²`)}
          {row("Travel speed", `${meta.vibrations_run.travel_speed} mm/s`)}
          {row("Kinematics", meta.vibrations_run.kinematics)}
        </Fields>
      )}
      {s && (
        <Fields aria-label="Recorded sweep settings">
          {row("Frequency range", `${s.freq_start} to ${s.freq_end} Hz`)}
          {row("Ramp", `${s.hz_per_sec} Hz/s`)}
          {row("Accel per Hz", `${s.accel_per_hz} mm/s²`)}
          {s.sweeping_accel !== null && row("Sweeping accel", `${s.sweeping_accel} mm/s²`)}
          {s.sweeping_period !== null && row("Sweeping period", `${s.sweeping_period} s`)}
        </Fields>
      )}
      {analysis && (
        <Fields aria-label="How it was analysed">
          {fit && row("Analysed up to", `${fit.max_freq} Hz`)}
          {row("Analysis version", analysis.core_version)}
        </Fields>
      )}
      {meta.notes.length > 0 && (
        <ul className="list-disc pl-5 text-sm">
          {meta.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <Table>
        <caption className="sr-only">Chips</caption>
        <TableHeader>
          <TableRow>
            <TableHead>Chip</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Axes map</TableHead>
            <TableHead>Rate (nominal / observed)</TableHead>
            <TableHead>Health</TableHead>
            <TableHead>Used in</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {meta.chips.map((c) => (
            <TableRow key={c.name} className="align-top">
              <TableCell className="font-mono">{c.name}</TableCell>
              <TableCell>{c.chip_type ?? "–"}</TableCell>
              <TableCell className="font-mono">{c.axes_map === null ? "–" : formatMap(c.axes_map)}</TableCell>
              <TableCell className="font-mono">
                {c.nominal_rate_hz ?? "–"} / {c.observed_rate_hz?.toFixed(0) ?? "–"} Hz
              </TableCell>
              <TableCell className="whitespace-normal">
                {c.health}
                {c.health_notes.length > 0 && degraded.length === 0 && !healthShownAbove && (
                  <span className="text-muted-foreground"> ({c.health_notes.join("; ")})</span>
                )}
              </TableCell>
              <TableCell className="whitespace-normal">
                <UsedIn analyses={analyses} chip={c.name} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {degraded.length > 0 && !healthShownAbove && (
        <div className="space-y-1 text-sm">
          <h3 className={subheadingClass}>Degraded segments</h3>
          <ul className="list-disc pl-5 text-muted-foreground">
            {degraded.map((d) => (
              <li key={d.key}>
                {d.where}: {d.chip}
                {d.notes.length > 0 && (
                  <ul className="list-[circle] pl-5">
                    {d.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}
