import { useQueryClient } from "@tanstack/react-query";
import type { TestState } from "@/lib/generated/TestState";
import { type ReactNode, useEffect, useRef, useState } from "react";

import type { TestKind } from "@/lib/generated/TestKind";
import { Button } from "@mjonuschat/ui-kit/ui/button";
import { Steps } from "@/components/Steps";
import { queryKeys, useChips, useSettings, useStatus } from "@/lib/api/queries";

import { ProgressView, ResultView, StartingView } from "./ProgressView";
import { beltPlane, KIND_TITLES, offersBelts } from "./kinds";
import { TestForm } from "./TestForm";
import { useLive } from "./useLive";
import { useStartedRun } from "./useStartedRun";
import { PageHeader } from "@mjonuschat/ui-kit/PageHeader";

const STEPS = [
  { id: "setup", label: "Setup" },
  { id: "measuring", label: "Measuring" },
  { id: "results", label: "Results" },
];

export function RunPage({ kind }: { kind: TestKind }) {
  const status = useStatus();
  const settings = useSettings();
  const chips = useChips();
  const live = useLive();
  const [chosen, setChosen] = useState<string[] | null>(null);
  // The test the form just started, until the live socket names it.
  const [startedId, setStartedId] = useStartedRun(live);
  // The finished test whose result the user has dismissed.
  const [dismissed, setDismissed] = useState<string | null>(null);
  // The running test as last seen, so its progress can stay on screen when it ends.
  const [lastSeen, setLastSeen] = useState<TestState | null>(null);
  const [advanced, setAdvanced] = useState<string | null>(null);
  // Only a test of this page's kind is shown here, so a test of the other kind never becomes
  // `lastSeen` and cannot be held on screen when it ends.
  const ownTest = live.test?.kind === kind ? live.test : null;
  useEffect(() => {
    if (ownTest) setLastSeen(ownTest);
  }, [ownTest]);

  const klippyReady = status.data?.moonraker.state === "connected" && status.data.klippy.state === "ready";
  const notReady = klippyReady ? null : "Klipper is not ready.";

  // A JSON error is never retried, so a page opened while Moonraker or Klipper was still
  // starting would keep its error or its empty chip list. Read both again when the printer
  // becomes ready.
  const queryClient = useQueryClient();
  function newTest() {
    if (finished) setDismissed(finished.id);
    setStartedId(null);
  }
  const wasReady = useRef<boolean | null>(null);
  useEffect(() => {
    if (status.data === undefined) return;
    if (klippyReady && wasReady.current === false) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
      void queryClient.invalidateQueries({ queryKey: queryKeys.chips });
    }
    wasReady.current = klippyReady;
  }, [klippyReady, status.data, queryClient]);

  const chipList = chips.data;
  // CoreXZ belts move in X and Z, so the chips Klipper takes for X are the ones that see them.
  const xzBelts = kind === "belts" && beltPlane(settings.data?.machine.kinematics) === "xz";
  const zSweep = xzBelts ? (settings.data?.z_sweep ?? null) : null;
  // Without [resonance_tester] there are no Z settings either, and the form says what to add.
  const noZShaking = xzBelts && zSweep === null && settings.data?.resonance_tester_configured === true;
  const formSettings = settings.data && zSweep ? { ...settings.data, settings: zSweep.settings } : settings.data;
  const selected =
    chosen ??
    (chipList ? [...new Set([...chipList.defaults.x, ...(xzBelts ? [] : chipList.defaults.y)])] : []).filter(
      (section) => chipList?.chips.find((c) => c.section === section)?.availability.state !== "unavailable",
    );

  // A chip that turned unavailable cannot record, so it drops out of the selection.
  const usable = selected.filter(
    (s) => chipList?.chips.find((c) => c.section === s)?.availability.state !== "unavailable",
  );

  const finished = live.last?.kind === kind ? live.last : null;
  const starting = startedId !== null && live.last?.id !== startedId;
  const holding =
    !ownTest && !starting && lastSeen !== null && finished?.id === lastSeen.id && advanced !== finished.id;
  const showResult = !ownTest && !starting && !holding && finished !== null && finished.id !== dismissed;
  const step: "setup" | "measuring" | "results" =
    ownTest || starting || holding ? "measuring" : showResult ? "results" : "setup";

  let body: ReactNode;
  if (!live.known && startedId === null) {
    // Until the first snapshot the page cannot tell whether a test is running, so it must not offer
    // the form: starting a second test would be refused, and the running one would stay hidden.
    body = live.connected ? (
      <p className="text-sm text-muted-foreground">Reading the live state…</p>
    ) : (
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">Connecting to the live view…</p>
        <p>
          If this stays, the page cannot reach the daemon's live socket, so it cannot tell whether a test is running.
          The printer is not affected, and the stop button above still works.
        </p>
        <Button variant="outline" onClick={live.retry}>
          Try again
        </Button>
      </div>
    );
  } else if (ownTest) {
    body = <ProgressView test={ownTest} connected={live.connected} ended={null} onNext={() => {}} />;
  } else if (holding && lastSeen && finished) {
    body = (
      <ProgressView
        test={lastSeen}
        connected={live.connected}
        ended={finished}
        onNext={() => setAdvanced(finished.id)}
      />
    );
  } else if (starting && startedId) {
    body = <StartingView connected={live.connected} />;
  } else if (showResult && finished) {
    body = <ResultView last={finished} onNewTest={newTest} />;
  } else {
    body = (
      <>
        {chips.isPending && <p className="text-sm text-muted-foreground">Loading chips…</p>}
        {chips.isError && (
          <p role="alert" className="text-sm text-destructive">
            {chips.error.message}
          </p>
        )}
        {settings.isPending && <p className="text-sm text-muted-foreground">Reading settings…</p>}
        {settings.isError && (
          <p role="alert" className="text-sm text-destructive">
            {settings.error.message}
          </p>
        )}
        {settings.data && kind === "belts" && !offersBelts(settings.data.machine.kinematics) && (
          <p className="text-sm">Belt tests need a CoreXY or CoreXZ printer.</p>
        )}
        {noZShaking && (
          <p className="text-sm">This printer's firmware cannot shake along Z, which a belt test on CoreXZ needs.</p>
        )}
        {formSettings &&
          chipList &&
          !noZShaking &&
          (kind === "axes" || offersBelts(formSettings.machine.kinematics)) && (
            <TestForm
              kind={kind}
              settings={formSettings}
              zMaxAccel={zSweep?.max_accel ?? null}
              chipList={chipList}
              chips={usable}
              onChipsChange={setChosen}
              blocked={notReady}
              onStarted={setStartedId}
            />
          )}
      </>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title={KIND_TITLES[kind]} />
      <Steps
        steps={STEPS}
        current={step}
        selectable={step === "results" && !finished?.motion_uncertain ? ["setup"] : []}
        onSelect={() => newTest()}
      />
      {body}
    </div>
  );
}
