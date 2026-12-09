import { useState } from "react";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@mjonuschat/ui-kit/ui/table";
import type { VibrationsResult } from "@/lib/generated/VibrationsResult";
import type { Zone } from "@/lib/generated/Zone";

import { subheadingClass } from "@mjonuschat/ui-kit/CardLabel";

export const round1 = (value: number) => Number(value.toFixed(1));

/** A zone's end is one past its last sample, which can point past the grid. Keep it on it. */
export const at = (values: number[], index: number) => values[Math.max(0, Math.min(index, values.length - 1))];

const heading = subheadingClass;

function Badge({ n }: { n: number }) {
  return (
    <span className="inline-flex size-5 items-center justify-center rounded-full bg-success text-[11px] font-medium text-success-foreground">
      {n}
    </span>
  );
}

const SORT_BUTTON =
  "inline-flex items-center gap-1 rounded-sm bg-transparent p-0 font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

type SortKey = "range" | "vibration";
type SortDirection = "ascending" | "descending";

function SortTriangle({ direction, isActive }: { direction: "up" | "down"; isActive: boolean }) {
  return (
    <svg
      width="10"
      height="6"
      viewBox="0 0 10 6"
      fill="currentColor"
      aria-hidden="true"
      data-testid={`sort-caret-${direction}`}
      data-active={isActive}
      className={`shrink-0 ${isActive ? "text-primary" : "text-muted-foreground/50"}`}
    >
      <polygon points={direction === "up" ? "5,0 10,6 0,6" : "0,0 10,0 5,6"} />
    </svg>
  );
}

function SortCarets({ active }: { active: SortDirection | null }) {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 flex-col items-center justify-center gap-0.5 leading-none">
      <SortTriangle direction="up" isActive={active === "ascending"} />
      <SortTriangle direction="down" isActive={active === "descending"} />
    </span>
  );
}

/** Lists the zones in the order of their position or of how quiet they are, the quietest first. A
 * zone keeps the number it has in the plot, which counts them by position. */
function ZoneTable({
  title,
  unit,
  empty,
  zones,
  range,
}: {
  title: string;
  unit: string;
  empty: string;
  zones: Zone[];
  range: (zone: Zone) => string;
}) {
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({
    key: "range",
    direction: "ascending",
  });
  const sortable = zones.length > 1;
  const rows = zones.map((zone, index) => ({ zone, number: index + 1 }));
  const compare = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    sort.key === "vibration" ? a.zone.energy - b.zone.energy || a.number - b.number : a.number - b.number;
  rows.sort((a, b) => (sort.direction === "ascending" ? compare(a, b) : -compare(a, b)));
  const toggleSort = (key: SortKey) =>
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === "ascending" ? "descending" : "ascending" }
        : { key, direction: "ascending" },
    );
  const sortHeader = (key: SortKey, label: string, alignRight: boolean) =>
    sortable ? (
      <button
        type="button"
        onClick={() => toggleSort(key)}
        className={`${SORT_BUTTON} ${alignRight ? "w-full justify-end text-right" : "justify-start"}${sort.key === key ? " text-foreground" : ""}`}
      >
        {label}
        <SortCarets active={sort.key === key ? sort.direction : null} />
      </button>
    ) : (
      label
    );
  return (
    <section className="space-y-2">
      <h3 className={heading}>{title}</h3>
      {zones.length === 0 ? (
        <p className="text-sm">{empty}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">#</TableHead>
              <TableHead aria-sort={sortable ? (sort.key === "range" ? sort.direction : "none") : undefined}>
                {sortHeader("range", `Range (${unit})`, false)}
              </TableHead>
              <TableHead
                className="text-right"
                aria-sort={sortable ? (sort.key === "vibration" ? sort.direction : "none") : undefined}
              >
                {sortHeader("vibration", "Avg. vibration (% of max)", true)}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ zone, number }) => (
              <TableRow key={`${zone.start}-${zone.end}`}>
                <TableCell>
                  <Badge n={number} />
                </TableCell>
                <TableCell className="tabular-nums">{range(zone)}</TableCell>
                <TableCell className="text-right tabular-nums">{zone.energy.toFixed(1)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

export function GoodSpeedRanges({ result }: { result: VibrationsResult }) {
  return (
    <ZoneTable
      title="Recommended speed ranges"
      unit="mm/s"
      empty="No recommended speed ranges were found."
      zones={result.good_speeds}
      range={(zone) => `${round1(at(result.speeds, zone.start))} to ${round1(at(result.speeds, zone.end - 1))}`}
    />
  );
}

export function GoodAngleRanges({ result }: { result: VibrationsResult }) {
  return (
    <ZoneTable
      title="Good angle ranges"
      unit="degrees"
      empty="No good angle ranges were found."
      zones={result.good_angles}
      range={(zone) => `${round1(at(result.angles, zone.start))} to ${round1(at(result.angles, zone.end - 1))}`}
    />
  );
}

export function VibrationsSummary({ result }: { result: VibrationsResult }) {
  return (
    <div className="space-y-3">
      <GoodSpeedRanges result={result} />
      {result.analysed_up_to !== null && (
        <div className="space-y-1">
          <h3 className={heading}>{`Analysed up to ${round1(result.analysed_up_to)} mm/s`}</h3>
          <p className="text-sm text-muted-foreground">
            Faster steps have too little constant-speed motion at this stroke to analyse. A longer stroke reaches higher
            speeds.
          </p>
        </div>
      )}
    </div>
  );
}
