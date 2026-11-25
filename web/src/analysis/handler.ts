import type { Analysis } from "@/lib/generated/Analysis";
import type { AxesMapChip } from "@/lib/generated/AxesMapChip";
import type { Axis } from "@/lib/generated/Axis";
import type { BeltsAnalysis } from "@/lib/generated/BeltsAnalysis";
import type { FitParams } from "@/lib/generated/FitParams";
import type { Recommendation } from "@/lib/generated/Recommendation";
import type { Profile } from "@/lib/generated/Profile";
import type { Selection } from "@/lib/generated/Selection";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import type { SourceChoice } from "@/lib/generated/SourceChoice";
import type { Spectrogram } from "@/lib/generated/Spectrogram";
import type { VibrationsAnalysis } from "@/lib/generated/VibrationsAnalysis";

import type { AnalysisResult, WorkerRequest, WorkerResponse } from "./protocol";

/** One session open inside wasm. */
export interface SessionHandle {
  add_file(name: string, bytes: Uint8Array): void;
  analyze(axis: Axis, params: FitParams, overrides: string[]): Analysis;
  spectrogram(axis: Axis, chip: string, point: number, maxFreq: number): Spectrogram;
  belts(chip: string, maxFreq: number, includeExcluded: boolean): BeltsAnalysis;
  analyze_axes_map(): AxesMapChip[];
  vibrations(maxFreq: number, includeExcluded: boolean): VibrationsAnalysis;
  free(): void;
}

/** The part of the wasm module the worker uses. */
export interface WasmModule {
  WasmSession: new (meta: SessionMeta) => SessionHandle;
  config_snippet(recommendation: Recommendation, axis: Axis, source: string): string;
  select_recommendation(profile: Profile, choice: SourceChoice, x: Analysis | null, y: Analysis | null): Selection;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Builds the worker's message handler around a module loader. The worker holds one session at
 * a time: a request for another session replaces it, and `forget` frees it. A module that
 * fails to load answers every request with that failure.
 */
export function createHandler(loadModule: () => Promise<WasmModule>) {
  let loading: Promise<WasmModule> | null = null;
  let current: { sessionId: string; createdAt: string; handle: SessionHandle } | null = null;

  function release() {
    current?.handle.free();
    current = null;
  }

  async function open(
    request: Extract<WorkerRequest, { type: "analyze" | "spectrogram" | "belts" | "axesMap" | "vibrations" }>,
  ) {
    loading ??= loadModule();
    const module = await loading;
    // A session written again under the same id has a new creation time and other files.
    if (current?.sessionId !== request.sessionId || current.createdAt !== request.meta.created_at) {
      release();
      current = {
        sessionId: request.sessionId,
        createdAt: request.meta.created_at,
        handle: new module.WasmSession(request.meta),
      };
    }
    for (const [name, buffer] of Object.entries(request.files)) {
      current!.handle.add_file(name, new Uint8Array(buffer));
    }
    return { module, handle: current!.handle };
  }

  async function analyze(request: Extract<WorkerRequest, { type: "analyze" }>) {
    const { module, handle } = await open(request);
    const analysis = handle.analyze(request.axis, request.params, request.overrides);
    // One chip's analysis is the whole analysis, so its header names the chip rather than "all chips".
    const combined = analysis.per_chip.length === 1 ? analysis.per_chip[0].chip : "all chips";
    const snippet = (r: Recommendation | null) => (r ? module.config_snippet(r, request.axis, combined) : null);
    const candidates = (r: Recommendation | null, chip: string) =>
      r ? r.all.map((candidate) => module.config_snippet({ ...r, best: candidate }, request.axis, chip)) : null;
    const result: AnalysisResult = {
      analysis,
      snippets: {
        worstCase: snippet(analysis.worst_case),
        worstCasePerformance: analysis.worst_case?.for_performance
          ? module.config_snippet(
              { ...analysis.worst_case, best: analysis.worst_case.for_performance },
              request.axis,
              `${combined} (for performance)`,
            )
          : null,
        perChip: analysis.per_chip.map((chip) => candidates(chip.recommendation, chip.chip)),
      },
    };
    return result;
  }

  return async function handle(request: WorkerRequest): Promise<WorkerResponse | null> {
    if (request.type === "forget") {
      if (current?.sessionId === request.sessionId) release();
      return null;
    }
    try {
      if (request.type === "select") {
        loading ??= loadModule();
        const module = await loading;
        return {
          type: "selection",
          id: request.id,
          result: module.select_recommendation(request.profile, request.choice, request.x, request.y),
        };
      }
      if (request.type === "spectrogram") {
        const { handle: session } = await open(request);
        return {
          type: "spectrogram",
          id: request.id,
          result: session.spectrogram(request.axis, request.chip, request.point, request.maxFreq),
        };
      }
      if (request.type === "belts") {
        const { handle: session } = await open(request);
        return {
          type: "belts",
          id: request.id,
          result: session.belts(request.chip, request.maxFreq, request.includeExcluded),
        };
      }
      if (request.type === "axesMap") {
        const { handle: session } = await open(request);
        return { type: "axesMap", id: request.id, result: session.analyze_axes_map() };
      }
      if (request.type === "vibrations") {
        const { handle: session } = await open(request);
        return {
          type: "vibrations",
          id: request.id,
          result: session.vibrations(request.maxFreq, request.includeExcluded),
        };
      }
      return { type: "result", id: request.id, result: await analyze(request) };
    } catch (error) {
      return { type: "error", id: request.id, message: describe(error) };
    }
  };
}
