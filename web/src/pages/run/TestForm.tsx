import { ChevronDownIcon, MinusIcon, PlayIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@mjonuschat/ui-kit/ui/button";
import { Label } from "@mjonuschat/ui-kit/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@mjonuschat/ui-kit/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@mjonuschat/ui-kit/ui/select";
import { Slider } from "@mjonuschat/ui-kit/ui/slider";
import { Separator } from "@mjonuschat/ui-kit/ui/separator";
import { Switch } from "@mjonuschat/ui-kit/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@mjonuschat/ui-kit/ui/tooltip";
import { UnitInput } from "@/components/UnitInput";
import { ApiClientError } from "@/lib/api/client";
import { useStartTest } from "@/lib/api/queries";
import type { Axis } from "@/lib/generated/Axis";
import type { CheckFailure } from "@/lib/generated/CheckFailure";
import type { ChipsSnapshot } from "@/lib/generated/ChipsSnapshot";
import type { Mode } from "@/lib/generated/Mode";
import type { PrinterSettings } from "@/lib/generated/PrinterSettings";
import type { TestKind } from "@/lib/generated/TestKind";
import { formatMm, parseNumber } from "@/lib/parse";

import { reportError } from "@/lib/notify";
import { ChoiceRow, FieldError, FormCard, HomeButton, ResetButton, usePrinterProblem } from "./FormParts";
import {
  OVERRIDE_FIELDS,
  type OverrideKey,
  POINT_PATTERNS,
  type PointPattern,
  patternPoints,
  zStrength,
} from "./planning";
import { Alert } from "@mjonuschat/ui-kit/Alert";

const isModeField = (key: OverrideKey) => key === "sweeping_accel" || key === "sweeping_period";

/** The limits the daemon accepts for a sweep's start and end, in Hz. */
const FREQ_MIN = 1;
const FREQ_MAX = 300;

const FIELD_STEPS: Partial<Record<OverrideKey, number>> = { hz_per_sec: 0.1, sweeping_period: 0.1 };

/** Klipper reads a sweeping period of 0 as pulse mode; 1.2 s is its default sweeping period when sweep mode is on. */
const SWEEP_PERIOD_FALLBACK = 1.2;

const FREQ_KEYS = ["freq_start", "freq_end"] as const;

const AXIS_ORDER: Axis[] = ["X", "Y"];

const NO_RESONANCE_TESTER =
  "The printer's config has no [resonance_tester] section, so Klipper has no TEST_RESONANCES command. Add one and restart Klipper.";

const OLD_SOFTWARE_WARNING =
  "This printer runs software older than Klipper v0.12.0 or Kalico v2026.01.00. A belt test may be refused after the toolhead moves to the test point.";

interface PointRow {
  x: string;
  y: string;
  z: string;
}

interface Props {
  /** Which test the form sets up. */
  kind: TestKind;
  settings: PrinterSettings;
  /** The acceleration limit of a Z sweep, when this test is one. */
  zMaxAccel?: number | null;
  chipList: ChipsSnapshot;
  /** The chips that will record. */
  chips: string[];
  onChipsChange: (chips: string[]) => void;
  /** Why a test cannot start now, or `null`. */
  blocked: string | null;
  /** Called with the new test's id after the daemon accepted the test. */
  onStarted: (id: string) => void;
}

function rowFrom(point: [number, number, number] | null): PointRow {
  return point ? { x: formatMm(point[0]), y: formatMm(point[1]), z: formatMm(point[2]) } : { x: "", y: "", z: "" };
}

/** The daemon names the field it refuses as a `field: reason` prefix. */
function fieldOf(message: string): { field: string; text: string } | null {
  const match = /^([a-z_]+): (.*)$/s.exec(message);
  return match ? { field: match[1], text: match[2] } : null;
}

/** The X, Y and Z inputs of one test point; ids and labels are what the tests and error links rely on. */
function PointInputs({
  row,
  index,
  labelled,
  onChange,
}: {
  row: PointRow;
  index: number;
  labelled: boolean;
  onChange: (axis: "x" | "y" | "z", value: string) => void;
}) {
  return (
    <>
      {(["x", "y", "z"] as const).map((axis) => (
        <div key={axis} className="min-w-0 flex-1 space-y-1 sm:flex-none">
          <Label htmlFor={`point-${index}-${axis}`} className={labelled ? undefined : "sr-only"}>
            {axis.toUpperCase()}
          </Label>
          <UnitInput
            id={`point-${index}-${axis}`}
            aria-label={`Point ${index + 1} ${axis.toUpperCase()}`}
            unit="mm"
            step={1}
            className="w-full sm:w-32"
            value={row[axis]}
            onChange={(e) => onChange(axis, e.target.value)}
          />
        </div>
      ))}
    </>
  );
}

const FIELD_ERRORS = ["chips", "axes", "points", ...OVERRIDE_FIELDS.map((f) => f.key)];

/** What to tell the user of a failed start when no field or list of reasons shows it. */
function generalMessage(error: Error): string | null {
  const body = error instanceof ApiClientError ? error.body : null;
  const named = body?.error === "invalid_request" ? fieldOf(body.message) : null;
  const failures = body?.error === "preflight_failed" ? body.failures : [];
  if (!named && failures.length === 0) return error.message;
  return named && !FIELD_ERRORS.includes(named.field) ? `${named.field}: ${named.text}` : null;
}

function reportGeneral(error: Error) {
  const message = generalMessage(error);
  if (message) reportError(message);
}

export function TestForm({
  kind,
  settings,
  zMaxAccel = null,
  chipList,
  chips,
  onChipsChange,
  blocked,
  onStarted,
}: Props) {
  const start = useStartTest();
  const belts = kind === "belts";
  const [axes, setAxes] = useState<Axis[]>(["X", "Y"]);
  const [chosenMode, setChosenMode] = useState<Mode | null>(null);
  const [texts, setTexts] = useState<Partial<Record<OverrideKey, string>>>({});
  const [points, setPoints] = useState<PointRow[]>(() => [rowFrom(settings.default_point)]);
  const editPoints = (change: (old: PointRow[]) => PointRow[]) => setPoints(change);
  const limits = settings.axis_limits;
  const patternZ = settings.default_point?.[2] ?? (limits ? Math.min(Math.max(20, limits.z.min), limits.z.max) : 20);
  function choosePattern(next: PointPattern) {
    if (limits) setPoints(patternPoints(next, limits, patternZ).map((point) => rowFrom(point)));
  }
  const mode = chosenMode ?? settings.default_mode;

  const overrides: Partial<Record<OverrideKey, number>> = {};
  const typos: Partial<Record<OverrideKey, string>> = {};
  for (const { key } of OVERRIDE_FIELDS) {
    const value = parseNumber(texts[key] ?? "");
    if (value === undefined) continue;
    if (Number.isNaN(value)) typos[key] = "Enter a number.";
    else overrides[key] = value;
  }
  const sweepOnly = (key: OverrideKey) => mode === "Pulse" && (key === "sweeping_accel" || key === "sweeping_period");

  const fullStrength = settings.settings.accel_per_hz.value;
  const freqEnd = overrides.freq_end ?? settings.settings.freq_end.value;
  const sweeping = mode === "Sweep" ? (overrides.sweeping_accel ?? settings.settings.sweeping_accel.value ?? 0) : 0;
  const zFit =
    zMaxAccel !== null && fullStrength !== null && freqEnd !== null && freqEnd > 0
      ? zStrength(fullStrength, zMaxAccel, sweeping, freqEnd)
      : null;
  const lowered = zFit !== null && fullStrength !== null && zFit.fitted < fullStrength;

  /**
   * The value a field starts from: the printer's, except that a sweep needs a period above 0 and a
   * Z sweep's strength is fitted to the printer's limit.
   */
  const defaultOf = (key: OverrideKey): number | null => {
    const value = settings.settings[key].value;
    if (key === "accel_per_hz" && zFit && lowered) return Math.max(0, zFit.fitted);
    return key === "sweeping_period" && mode === "Sweep" && !(value !== null && value > 0)
      ? SWEEP_PERIOD_FALLBACK
      : value;
  };

  const parsedPoints = points.map((p) => [parseNumber(p.x), parseNumber(p.y), parseNumber(p.z)]);
  const pointsValid =
    parsedPoints.length > 0 && parsedPoints.every((p) => p.every((v) => v !== undefined && !Number.isNaN(v)));
  const missing = OVERRIDE_FIELDS.filter(
    ({ key }) => settings.settings[key].needed && defaultOf(key) === null && overrides[key] === undefined,
  );

  let problem = usePrinterProblem(blocked);
  if (!problem && !settings.resonance_tester_configured) problem = NO_RESONANCE_TESTER;
  if (!problem && chips.length === 0) problem = "Choose at least one chip.";
  if (!problem && !belts && axes.length === 0) problem = "Choose at least one axis.";
  if (!problem && !pointsValid) problem = "Give every test point an X, Y and Z.";
  if (!problem && belts && points.length !== 1) problem = "A belt test uses one test point.";
  if (!problem && missing.length > 0) {
    problem = `Set ${missing.map((m) => m.label.toLowerCase()).join(", ")}: the printer does not report it.`;
  }
  if (!problem && Object.keys(typos).length > 0) problem = "Fix the settings that are not numbers.";
  if (!problem && zFit?.tooWeak && overrides.accel_per_hz === undefined) {
    problem = `This test needs max_accel and max_z_accel of at least ${zFit.halfLimit} mm/s².`;
  }

  const error = start.error;
  const body = error instanceof ApiClientError ? error.body : null;
  const named = body?.error === "invalid_request" ? fieldOf(body.message) : null;
  const failures: CheckFailure[] = body?.error === "preflight_failed" ? body.failures : [];
  const errorFor = (field: string) => (named?.field === field ? named.text : undefined);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (problem || start.isPending) return;
    start.mutate(
      {
        chips,
        kind,
        ...(belts ? {} : { axes }),
        mode,
        overrides: Object.fromEntries(
          Object.entries({
            ...(mode === "Sweep" && defaultOf("sweeping_period") !== settings.settings.sweeping_period.value
              ? { sweeping_period: SWEEP_PERIOD_FALLBACK }
              : {}),
            ...overrides,
          }).filter(
            ([key, value]) =>
              !sweepOnly(key as OverrideKey) &&
              // A typed strength is sent even when it is the printer's own, or the daemon would fit it.
              ((key === "accel_per_hz" && lowered) || value !== settings.settings[key as OverrideKey].value),
          ),
        ),
        points: parsedPoints.map((p) => p as [number, number, number]),
      },
      { onSuccess: (started) => onStarted(started.id), onError: reportGeneral },
    );
  }

  const clampFreq = (value: number) => Math.min(FREQ_MAX, Math.max(FREQ_MIN, value));
  const rangeStart = clampFreq(overrides.freq_start ?? settings.settings.freq_start.value ?? FREQ_MIN);
  const rangeEnd = clampFreq(overrides.freq_end ?? settings.settings.freq_end.value ?? FREQ_MAX);

  const patternMenu =
    limits && !belts ? (
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="outline" />}>
          Pattern
          <ChevronDownIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {POINT_PATTERNS.map(({ value, label }) => (
            <DropdownMenuItem key={value} onClick={() => choosePattern(value)}>
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  const anyOverride = OVERRIDE_FIELDS.some(({ key }) => (texts[key] ?? "") !== "");
  const resetButton = <ResetButton disabled={!anyOverride} onClick={() => setTexts({})} />;

  const overrideInput = (key: OverrideKey, unit: string, extra: { label?: string; className?: string } = {}) => {
    const setting = settings.settings[key];
    const initial = defaultOf(key);
    const required = setting.needed && initial === null;
    const placeholder = initial !== null ? String(initial) : required ? "required" : "printer default";
    return (
      <UnitInput
        id={`override-${key}`}
        unit={unit}
        step={FIELD_STEPS[key] ?? 1}
        aria-label={extra.label}
        className={extra.className}
        placeholder={placeholder}
        value={texts[key] ?? (initial !== null ? String(initial) : "")}
        disabled={!setting.overridable}
        aria-required={required}
        aria-invalid={Boolean(typos[key] ?? errorFor(key))}
        aria-describedby={`error-${key}`}
        onChange={(e) => setTexts((old) => ({ ...old, [key]: e.target.value }))}
      />
    );
  };

  const overrideField = ({ key, label, unit }: (typeof OVERRIDE_FIELDS)[number]) => {
    const setting = settings.settings[key];
    const required = setting.needed && defaultOf(key) === null;
    return (
      <div key={key} className="space-y-1">
        <Label htmlFor={`override-${key}`}>
          {label}
          {required ? " *" : ""}
        </Label>
        {overrideInput(key, unit)}
        {key === "accel_per_hz" && zFit && lowered && overrides.accel_per_hz === undefined && (
          <p className="text-xs text-muted-foreground">
            {`Lowered to fit max_z_accel of ${zMaxAccel}. Full strength needs max_accel and max_z_accel of ${zFit.fullLimit} mm/s².`}
          </p>
        )}
        <FieldError name={key} text={typos[key] ?? errorFor(key)} />
      </div>
    );
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <FormCard title="Setup">
        <div className="space-y-5">
          {!settings.resonance_tester_configured && (
            <Alert tone="warning" variant="inline">
              {NO_RESONANCE_TESTER}
            </Alert>
          )}
          {belts && settings.version_support === "too_old" && (
            <Alert tone="warning" variant="inline">
              {OLD_SOFTWARE_WARNING}
            </Alert>
          )}
          <ChoiceRow label="Chips" error={<FieldError name="chips" text={errorFor("chips")} />}>
            {chipList.chips.length === 0 ? (
              <p className="text-sm">Klipper's config lists no supported accelerometer.</p>
            ) : (
              <div className="flex flex-wrap gap-x-6 gap-y-3">
                {chipList.chips.map((chip, index) => {
                  const unavailable = chip.availability.state === "unavailable";
                  return (
                    <div
                      key={chip.section}
                      className="flex items-center gap-2"
                      title={chip.availability.state === "unavailable" ? chip.availability.reason : undefined}
                    >
                      <Switch
                        id={`chip-${index}`}
                        checked={chips.includes(chip.section)}
                        disabled={unavailable}
                        onCheckedChange={(on) =>
                          onChipsChange(
                            on
                              ? chipList.chips
                                  .map((c) => c.section)
                                  .filter((n) => n === chip.section || chips.includes(n))
                              : chips.filter((n) => n !== chip.section),
                          )
                        }
                      />
                      <Label htmlFor={`chip-${index}`} className="font-mono text-foreground">
                        {chip.section}
                      </Label>
                    </div>
                  );
                })}
              </div>
            )}
          </ChoiceRow>
          {!belts && (
            <ChoiceRow label="Axes" error={<FieldError name="axes" text={errorFor("axes")} />}>
              <div className="flex gap-6">
                {AXIS_ORDER.map((axis) => (
                  <div key={axis} className="flex items-center gap-2">
                    <Switch
                      id={`axis-${axis}`}
                      checked={axes.includes(axis)}
                      onCheckedChange={(on) =>
                        setAxes((old) =>
                          on ? AXIS_ORDER.filter((a) => a === axis || old.includes(a)) : old.filter((a) => a !== axis),
                        )
                      }
                    />
                    <Label htmlFor={`axis-${axis}`} className="text-foreground">
                      {axis}
                    </Label>
                  </div>
                ))}
              </div>
            </ChoiceRow>
          )}
          <div className="grid grid-cols-2 items-start gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="mode">Mode</Label>
              <Select
                value={mode}
                onValueChange={(value) => {
                  setChosenMode(value as Mode);
                  setTexts(({ sweeping_period: _stale, ...rest }) => rest);
                }}
              >
                <SelectTrigger id="mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Pulse">Pulse</SelectItem>
                  <SelectItem value="Sweep">Sweep</SelectItem>
                </SelectContent>
              </Select>
              <FieldError name="mode" text={errorFor("mode")} />
            </div>
            {OVERRIDE_FIELDS.filter(({ key }) => isModeField(key) && !sweepOnly(key)).map(overrideField)}
          </div>
          {belts && (
            <ChoiceRow label="Test point" error={<FieldError name="points" text={errorFor("points")} />}>
              <div className="flex items-end gap-2">
                <PointInputs
                  row={points[0]}
                  index={0}
                  labelled
                  onChange={(axis, value) => setPoints([{ ...points[0], [axis]: value }])}
                />
              </div>
            </ChoiceRow>
          )}
        </div>
      </FormCard>

      <FormCard title="Parameters" action={resetButton}>
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2 space-y-2">
            <p className="text-sm font-medium">Frequency range</p>
            <div className="flex items-center gap-4">
              {overrideInput("freq_start", "Hz", { label: "Start frequency", className: "w-28 shrink-0" })}
              <Slider
                min={FREQ_MIN}
                max={FREQ_MAX}
                step={1}
                value={[Math.min(rangeStart, rangeEnd), Math.max(rangeStart, rangeEnd)]}
                thumbLabels={["Range start", "Range end"]}
                onValueChange={(next) => {
                  const [low, high] = next as number[];
                  if (low !== rangeStart) setTexts((old) => ({ ...old, freq_start: String(low) }));
                  if (high !== rangeEnd) setTexts((old) => ({ ...old, freq_end: String(high) }));
                }}
              />
              {overrideInput("freq_end", "Hz", { label: "End frequency", className: "w-28 shrink-0" })}
            </div>
            <FieldError name="freq_start" text={typos.freq_start ?? errorFor("freq_start")} />
            <FieldError name="freq_end" text={typos.freq_end ?? errorFor("freq_end")} />
          </div>
          {OVERRIDE_FIELDS.filter(
            ({ key }) => !isModeField(key) && !(FREQ_KEYS as readonly string[]).includes(key),
          ).map(overrideField)}
        </div>
      </FormCard>

      {!belts && (
        <FormCard title="Points" action={patternMenu}>
          <div className="space-y-2">
            {points.map((row, i) => {
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id and are edited by position
                <div key={i} className="flex items-end gap-2">
                  <PointInputs
                    row={row}
                    index={i}
                    labelled={i === 0}
                    onChange={(axis, value) =>
                      editPoints((old) => old.map((r, j) => (j === i ? { ...r, [axis]: value } : r)))
                    }
                  />
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={`Remove point ${i + 1}`}
                      className={points.length === 1 ? "invisible" : undefined}
                      onClick={() => editPoints((old) => old.filter((_, j) => j !== i))}
                    >
                      <MinusIcon />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={`Add a point after point ${i + 1}`}
                      onClick={() =>
                        editPoints((old) => [
                          ...old.slice(0, i + 1),
                          rowFrom(settings.default_point),
                          ...old.slice(i + 1),
                        ])
                      }
                    >
                      <PlusIcon />
                    </Button>
                  </div>
                </div>
              );
            })}
            <FieldError name="points" text={errorFor("points")} />
          </div>
        </FormCard>
      )}

      <Separator />

      <div className="flex items-start justify-between gap-4">
        <div className="space-y-2">
          {failures.length > 0 && (
            <div role="alert" className="space-y-1 text-sm text-destructive">
              <p>The test did not start:</p>
              <ul className="list-disc pl-5">
                {failures.map((f) => (
                  <li key={f.check}>{f.message}</li>
                ))}
              </ul>
            </div>
          )}
          {/* The reason Start is disabled shows in its tooltip; this copy is for screen readers. */}
          {problem && <p className="sr-only">{problem}</p>}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <HomeButton />
          <Tooltip>
            <TooltipTrigger render={<span />}>
              <Button type="submit" size="lg" className="px-5" disabled={problem !== null || start.isPending}>
                {start.isPending ? (
                  "Checking printer…"
                ) : (
                  <>
                    <PlayIcon data-icon="inline-start" />
                    Run test
                  </>
                )}
              </Button>
            </TooltipTrigger>
            {problem && <TooltipContent side="top">{problem}</TooltipContent>}
          </Tooltip>
        </div>
      </div>
    </form>
  );
}
