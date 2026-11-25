import type { Analysis } from "@/lib/generated/Analysis";
import type { AxesMapChip } from "@/lib/generated/AxesMapChip";
import type { Axis } from "@/lib/generated/Axis";
import type { BeltsAnalysis } from "@/lib/generated/BeltsAnalysis";
import type { FitParams } from "@/lib/generated/FitParams";
import type { Profile } from "@/lib/generated/Profile";
import type { Selection } from "@/lib/generated/Selection";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import type { SourceChoice } from "@/lib/generated/SourceChoice";
import type { Spectrogram } from "@/lib/generated/Spectrogram";
import type { VibrationsAnalysis } from "@/lib/generated/VibrationsAnalysis";

/** Analyse one axis of a session. `files` holds only the sample files the worker lacks. */
export interface AnalyzeRequest {
  type: "analyze";
  id: number;
  sessionId: string;
  meta: SessionMeta;
  axis: Axis;
  params: FitParams;
  /** Chips to include although their health or coverage would exclude them. */
  overrides: string[];
  /** Stored, compressed sample files by `sample_file` name. */
  files: Record<string, ArrayBuffer>;
}

/** The time-frequency map of one chip's recording at one probe point. `files` holds only the sample files the worker lacks. */
export interface SpectrogramRequest {
  type: "spectrogram";
  id: number;
  sessionId: string;
  meta: SessionMeta;
  axis: Axis;
  chip: string;
  point: number;
  /** The map keeps the frequencies up to this, in Hz. */
  maxFreq: number;
  files: Record<string, ArrayBuffer>;
}

/** Compare the two belts of one chip. `files` holds only the chip's sample files the worker lacks. */
export interface BeltsRequest {
  type: "belts";
  id: number;
  sessionId: string;
  meta: SessionMeta;
  chip: string;
  /** The comparison keeps the frequencies up to this, in Hz. */
  maxFreq: number;
  /** Use a recording that its health or coverage would exclude. */
  includeExcluded: boolean;
  files: Record<string, ArrayBuffer>;
}

/**
 * The vibrations profile of every chip of a vibrations session. `files` holds the sample files
 * the worker lacks.
 */
export interface VibrationsRequest {
  type: "vibrations";
  id: number;
  sessionId: string;
  meta: SessionMeta;
  /** The profile keeps the frequencies up to this, in Hz. */
  maxFreq: number;
  /** Let a chip that its health or coverage would exclude take part in the worst case. */
  includeExcluded: boolean;
  files: Record<string, ArrayBuffer>;
}

/**
 * Analyse every chip of a calibration session. `files` holds the sample files the worker lacks
 * that could be downloaded; a chip whose files are absent comes back `Incomplete`.
 */
export interface AnalyzeAxesMapRequest {
  type: "axesMap";
  id: number;
  sessionId: string;
  meta: SessionMeta;
  files: Record<string, ArrayBuffer>;
}

/** Free everything the worker holds for a session id that may be written again. */
export interface ForgetRequest {
  type: "forget";
  sessionId: string;
}

/** The profile's picks from one source for both axes. It needs no session and no files. */
export interface SelectRequest {
  type: "select";
  id: number;
  profile: Profile;
  choice: SourceChoice;
  x: Analysis | null;
  y: Analysis | null;
}

export type WorkerRequest =
  | AnalyzeRequest
  | SpectrogramRequest
  | BeltsRequest
  | AnalyzeAxesMapRequest
  | VibrationsRequest
  | SelectRequest
  | ForgetRequest;

export interface AnalysisResult {
  analysis: Analysis;
  snippets: {
    worstCase: string | null;
    /** The snippet of the worst-case recommendation's "for performance" shaper, when it has one. */
    worstCasePerformance: string | null;
    /**
     * One entry per `analysis.per_chip` entry: null for a chip without a recommendation, else the
     * snippet of each shaper in that recommendation's `all`, in the same order.
     */
    perChip: (string[] | null)[];
  };
}

export type WorkerResponse =
  | { type: "result"; id: number; result: AnalysisResult }
  | { type: "spectrogram"; id: number; result: Spectrogram }
  | { type: "belts"; id: number; result: BeltsAnalysis }
  | { type: "axesMap"; id: number; result: AxesMapChip[] }
  | { type: "vibrations"; id: number; result: VibrationsAnalysis }
  | { type: "selection"; id: number; result: Selection }
  | { type: "error"; id: number; message: string };
