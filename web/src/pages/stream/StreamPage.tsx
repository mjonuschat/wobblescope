import { useEffect, useMemo, useRef, useState } from "react";

import { AudioLinesIcon } from "lucide-react";

import { Panel } from "@mjonuschat/ui-kit/Panel";
import { Button } from "@mjonuschat/ui-kit/ui/button";
import { Card, CardContent } from "@mjonuschat/ui-kit/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@mjonuschat/ui-kit/ui/empty";
import { Waiting } from "@/components/Waiting";
import { useChips } from "@/lib/api/queries";
import { readPreference, writePreference } from "@/lib/localPreference";
import { type SpectraState, type SpectrumWorkerLike, useSpectra } from "@/stream/useSpectra";
import { useStream } from "@/stream/useStream";

import type { Axis3 } from "./axes";
import { AxisToggles } from "./AxisToggles";
import { useChartTheme } from "@mjonuschat/ui-kit/chartTheme";
import { chipColor } from "./colors";
import { DEFAULT_BAND_HALF_WIDTH, EnergyStrip } from "./EnergyStrip";
import { ChipPicker } from "./ChipPicker";
import { DisplaySettings, PauseButton, type Range } from "./DisplaySettings";
import { HealthBadge } from "./HealthBadge";
import { HoldPanel, MAX_HZ, MIN_HZ } from "./HoldPanel";
import { SignalStrips } from "./SignalStrips";
import { Spectrogram } from "./Spectrogram";
import { SpectrogramScaleControls } from "./SpectrogramScaleControls";
import { SpectrumChart } from "./SpectrumChart";
import { SharedAutoScale, fixedScale } from "@/stream/spectrogramScale";
import { useHold } from "./useHold";
import { useSignalBuffers } from "./useSignalBuffers";
import { Alert } from "@mjonuschat/ui-kit/Alert";
import { PageHeader } from "@mjonuschat/ui-kit/PageHeader";

interface Props {
  /** Tests pass a fake spectrum worker. */
  createWorker?: () => SpectrumWorkerLike;
}

const DEFAULT_MAX_CHIPS = 4;
const DEFAULT_WINDOW_SECONDS = 1;
const CHIPS_KEY = "wobblescope-live-chips";

function rememberedChips(): string[] {
  try {
    const stored: unknown = JSON.parse(readPreference(CHIPS_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((section) => typeof section === "string") : [];
  } catch {
    return [];
  }
}

/** The Pause button is hidden until the page controls are rearranged. */
const SHOW_PAUSE = false;

export function StreamPage({ createWorker }: Props) {
  const theme = useChartTheme();
  const stream = useStream();
  const hold = useHold();
  const [frequencyOfInterest, setFrequencyOfInterest] = useState<number | null>(null);
  const [bandHalfWidth, setBandHalfWidth] = useState(DEFAULT_BAND_HALF_WIDTH);
  const { data: chipList, isFetchedAfterMount: chipsFresh } = useChips();
  const { hello, chips: streams } = stream.state;

  // While a hold runs its frequency is the frequency of interest, ramps included. It stays at the last one afterwards.
  const holdFrequency = hold.status === "running" ? (hold.state?.frequency ?? null) : null;
  useEffect(() => {
    if (holdFrequency !== null) setFrequencyOfInterest(holdFrequency);
  }, [holdFrequency]);

  function pickFrequency(hz: number) {
    setFrequencyOfInterest(hz);
    if (hold.status === "running" && hz >= MIN_HZ && hz <= MAX_HZ) hold.set({ frequency: hz });
  }

  const { subscribe } = stream;
  const [selected, setSelected] = useState<string[]>([]);
  const [axes, setAxes] = useState<Axis3[]>(["sum"]);
  const [range, setRange] = useState<Range | null>(null);
  const [updates, setUpdates] = useState<number | null>(null);
  const [windowSeconds, setWindowSeconds] = useState(DEFAULT_WINDOW_SECONDS);
  const [paused, setPaused] = useState(false);
  const [scaleAuto, setScaleAuto] = useState(true);
  const [scaleMin, setScaleMin] = useState("");
  const [scaleMax, setScaleMax] = useState("");
  const low = Number(scaleMin);
  const high = Number(scaleMax);
  const fixedLimits = !scaleAuto && low > 0 && high > low ? { low, high } : null;
  const fixedLow = fixedLimits?.low;
  const fixedHigh = fixedLimits?.high;
  // A new scale starts the spectrograms over, since columns keep the colours they were drawn with.
  const scaleKey = fixedLimits ? `${fixedLimits.low}/${fixedLimits.high}` : "auto";
  const scale = useMemo(
    () => (fixedLow === undefined || fixedHigh === undefined ? new SharedAutoScale() : fixedScale(fixedLow, fixedHigh)),
    [fixedLow, fixedHigh],
  );

  function changeScaleAuto(auto: boolean) {
    if (!auto) {
      const { low: from, range } = scale.current();
      setScaleMin(String(Number((10 ** from).toPrecision(2))));
      setScaleMax(String(Number((10 ** (from + range)).toPrecision(2))));
    }
    setScaleAuto(auto);
  }

  const updatesPerSecond = updates ?? hello?.defaults.updates_per_second ?? 1;
  const { spectra, resetPeakHold } = useSpectra(stream, windowSeconds, updatesPerSecond, createWorker, paused);
  const signals = useSignalBuffers(stream);

  // A paused view keeps the data it had. The socket keeps running and the worker is not fed while paused.
  const [frozen, setFrozen] = useState<{ spectra: SpectraState; signals: typeof signals } | null>(null);
  const shownSpectra = frozen?.spectra ?? spectra;
  const shownSignals = frozen?.signals ?? signals;
  function pause(value: boolean) {
    setPaused(value);
    setFrozen(value ? { spectra, signals } : null);
  }

  // The daemon clamps each chip's request to what that chip can show, so "Max" sends its own limit.
  const defaultMaxHz = hello?.defaults.max_hz ?? 0;
  const effectiveRange = range ?? defaultMaxHz;
  const maxHz = effectiveRange === "max" ? (hello?.limits.max_hz ?? 0) : effectiveRange;
  const announcedHz = Math.max(0, ...selected.map((section) => streams[section]?.maxHz ?? 0));
  const axisHz = announcedHz || maxHz;

  // Changing a setting sends Subscribe again for the active chips.
  const previous = useRef<string | null>(null);
  useEffect(() => {
    if (!hello) return;
    const key = `${maxHz}/${updatesPerSecond}`;
    if (previous.current !== null && previous.current !== key) {
      for (const section of selected) subscribe(section, maxHz, updatesPerSecond);
    }
    previous.current = key;
  }, [hello, maxHz, updatesPerSecond, selected, subscribe]);

  const maxChips = hello?.limits.max_chips ?? DEFAULT_MAX_CHIPS;

  // The chips Klipper reports as usable, out of `sections`, up to the most that can stream at once.
  function usable(sections: string[]) {
    const chips = chipList?.chips ?? [];
    return sections
      .filter((section) => chips.some((c) => c.section === section && c.availability.state !== "unavailable"))
      .slice(0, maxChips);
  }

  function choose(sections: string[]) {
    setSelected(sections);
    writePreference(CHIPS_KEY, JSON.stringify(sections));
  }

  function toggle(section: string) {
    if (selected.includes(section)) {
      choose(selected.filter((s) => s !== section));
      stream.unsubscribe(section);
    } else if (selected.length < maxChips) {
      choose([...selected, section]);
      stream.subscribe(section, maxHz, updatesPerSecond);
    }
  }

  function enableAll() {
    const sections = usable((chipList?.chips ?? []).map((chip) => chip.section));
    choose(sections);
    for (const section of sections) stream.subscribe(section, maxHz, updatesPerSecond);
  }

  // The chips that were on last time start again, once only, after the daemon has answered. The chip list must
  // be fresh, because the cached one from an earlier visit may be out of date.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !hello || !chipList || !chipsFresh) return;
    restored.current = true;
    const sections = usable(rememberedChips());
    setSelected(sections);
    for (const section of sections) stream.subscribe(section, maxHz, updatesPerSecond);
  });

  const shown = selected.flatMap((chip, index) => {
    const entry = shownSpectra[chip];
    return entry?.spectrum ? [{ chip, index, entry, spectrum: entry.spectrum }] : [];
  });

  if (!stream.state.connected) {
    return (
      <section className="mx-auto max-w-5xl space-y-4">
        <PageHeader title="Live view" />
        <p className="text-sm text-muted-foreground">Not connected to the daemon. The stream starts when it is.</p>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-5xl space-y-4">
      <PageHeader title="Live view" />
      {hello?.printing && (
        <Alert tone="warning" variant="inline">
          A print is running: showing a lower update rate
        </Alert>
      )}
      {hello && (
        <Panel title="Settings" action={SHOW_PAUSE ? <PauseButton paused={paused} onPaused={pause} /> : undefined}>
          <DisplaySettings
            updatesPerSecond={updatesPerSecond}
            rateLimit={hello.limits.max_updates_per_second}
            onUpdatesPerSecond={setUpdates}
            range={effectiveRange}
            defaultMaxHz={defaultMaxHz}
            onRange={setRange}
            windowSeconds={windowSeconds}
            onWindowSeconds={setWindowSeconds}
          />
        </Panel>
      )}
      {chipList && chipList.chips.length === 0 && (
        <p className="text-sm text-muted-foreground">Klipper's config lists no supported accelerometer.</p>
      )}
      {chipList && hello && (
        <Panel title="Chips">
          <ChipPicker
            chips={chipList.chips}
            selected={selected}
            maxChips={maxChips}
            onToggle={toggle}
            badge={(section) => (
              <HealthBadge chip={section} state={streams[section]} error={spectra[section]?.error ?? null} />
            )}
          />
        </Panel>
      )}
      <HoldPanel
        hold={hold}
        frequencyOfInterest={frequencyOfInterest}
        streaming={selected.some(
          (section) => streams[section] && !streams[section].closed && !streams[section].refused,
        )}
      />
      {chipList && !hello && <Waiting>Waiting for the daemon's defaults.</Waiting>}
      {hello && chipList && chipList.chips.length > 0 && selected.length === 0 && (
        <Card>
          <CardContent>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <AudioLinesIcon />
                </EmptyMedia>
                <EmptyTitle>No sources enabled</EmptyTitle>
                <EmptyDescription>Please enable at least one chip to stream data from.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button type="button" variant="outline" onClick={enableAll}>
                  Enable all
                </Button>
              </EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      )}
      {shown.length > 0 && (
        <Panel
          title="Live spectrum"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <AxisToggles axes={axes} onAxes={setAxes} />
              <Button type="button" variant="outline" size="sm" onClick={() => resetPeakHold()}>
                Reset peak hold
              </Button>
            </div>
          }
        >
          <SpectrumChart
            maxHz={axisHz}
            frequencyOfInterest={hold.status === "running" ? frequencyOfInterest : null}
            onPick={pickFrequency}
            chips={shown.map(({ chip, index, entry, spectrum }) => ({
              chip,
              colorIndex: index,
              spectrum,
              peaks: entry.peaks,
              peakHold: entry.peakHold,
              axes,
            }))}
          />
        </Panel>
      )}
      {selected.length > 0 && (
        <Panel title="Signals">
          <SignalStrips
            paused={paused}
            chips={selected.map((chip, i) => ({
              chip,
              color: chipColor(i, theme),
              signal: shownSignals[chip],
              noise: shownSpectra[chip]?.noise,
            }))}
          />
        </Panel>
      )}
      {shown.length > 0 && frequencyOfInterest !== null && (
        <EnergyStrip
          centerHz={frequencyOfInterest}
          halfWidthHz={bandHalfWidth}
          onHalfWidth={setBandHalfWidth}
          chips={shown.map(({ chip, index, spectrum }) => ({ chip, color: chipColor(index, theme), spectrum }))}
        />
      )}
      {shown.length > 0 && (
        <Panel title="Spectrogram">
          <SpectrogramScaleControls
            auto={scaleAuto}
            onAuto={changeScaleAuto}
            min={scaleMin}
            max={scaleMax}
            onMin={setScaleMin}
            onMax={setScaleMax}
            scale={scale.current()}
          />
          {shown.map(({ chip, index, spectrum }) => (
            <Spectrogram
              key={`${chip}/${scaleKey}`}
              chip={chip}
              color={chipColor(index, theme)}
              spectrum={spectrum}
              scale={scale}
            />
          ))}
        </Panel>
      )}
    </section>
  );
}
