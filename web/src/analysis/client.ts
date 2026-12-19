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
import {
  type OnBytes,
  fetchResultSample as fetchResultSampleFile,
  fetchSample as fetchSampleFile,
} from "@/lib/api/endpoints";

import type { AnalysisResult, WorkerRequest, WorkerResponse } from "./protocol";

/** The part of a Web Worker the client uses, so tests can pass in a fake. */
export interface WorkerLike {
  postMessage(message: WorkerRequest, transfer: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export interface AnalysisJob {
  /** The cache key for the worker's files. Also the fetch route when `resultId` is not set. */
  sessionId: string;
  resultId?: string;
  meta: SessionMeta;
  axis: Axis;
  params: FitParams;
  /** Chips to include although their health or coverage would exclude them. */
  overrides: string[];
}

export interface SpectrogramJob {
  /** The cache key for the worker's files. Also the fetch route when `resultId` is not set. */
  sessionId: string;
  resultId?: string;
  meta: SessionMeta;
  axis: Axis;
  chip: string;
  point: number;
  /** The map keeps the frequencies up to this, in Hz. */
  maxFreq: number;
}

export interface BeltsJob {
  /** The cache key for the worker's files. Also the fetch route when `resultId` is not set. */
  sessionId: string;
  resultId?: string;
  meta: SessionMeta;
  chip: string;
  /** The comparison keeps the frequencies up to this, in Hz. */
  maxFreq: number;
  /** Use a recording that its health or coverage would exclude. */
  includeExcluded: boolean;
}

/** A calibration session to analyse; its files are the session's own. */
export interface AxesMapJob {
  sessionId: string;
  /** A calibration is never saved as a result, so its samples always come from the session. */
  resultId?: undefined;
  meta: SessionMeta;
}

/** A vibrations session to analyse. Every chip recorded every step, so all its files are needed. */
export interface VibrationsJob {
  /** The cache key for the worker's files. Also the fetch route when `resultId` is not set. */
  sessionId: string;
  resultId?: string;
  meta: SessionMeta;
  /** The profile keeps the frequencies up to this, in Hz. */
  maxFreq: number;
  /** Let a chip that its health or coverage would exclude take part in the worst case. */
  includeExcluded: boolean;
}

export interface SelectJob {
  profile: Profile;
  choice: SourceChoice;
  x: Analysis | null;
  y: Analysis | null;
}

/** A queued request that a newer one replaced before it was sent. */
export class SupersededError extends Error {
  constructor() {
    super("A newer analysis request replaced this one");
    this.name = "SupersededError";
  }
}

export type AnalysisProgress =
  | { phase: "queued" }
  | { phase: "downloading"; loaded: number; total: number | null }
  | { phase: "analysing" };

export interface PrefetchJob {
  sessionId: string;
  resultId?: string;
  meta: SessionMeta;
  axis: Axis;
}

export interface AnalysisClient {
  analyze(job: AnalysisJob, signal?: AbortSignal, onProgress?: (p: AnalysisProgress) => void): Promise<AnalysisResult>;
  /** The time-frequency map of one chip's recording. It runs after the analysis in the queue. */
  spectrogram(job: SpectrogramJob, signal?: AbortSignal): Promise<Spectrogram>;
  /** Starts downloading the axis's files outside the request slot. */
  prefetch(job: PrefetchJob): void;
  /** The comparison of one chip's two belts. It runs after the analysis in the queue. */
  belts(job: BeltsJob, signal?: AbortSignal): Promise<BeltsAnalysis>;
  /**
   * Analyses every chip of a calibration session. Each file is downloaded on its own: one that
   * fails is left out, and the chip that needs it comes back `Incomplete`. It runs after the
   * belt comparison in the queue.
   */
  analyzeAxesMap(job: AxesMapJob, signal?: AbortSignal): Promise<AxesMapChip[]>;
  /**
   * The vibrations profile of every chip of a vibrations session. It runs after the calibration
   * analysis in the queue.
   */
  vibrations(job: VibrationsJob, signal?: AbortSignal): Promise<VibrationsAnalysis>;
  /**
   * The profile's picks from one source. It needs no files, so it is answered at once and does
   * not wait in the queue behind an analysis.
   */
  select(job: SelectJob): Promise<Selection>;
  /** Drops what is held for a session id that may be written again. */
  forget(sessionId: string): void;
}

interface Options {
  createWorker: () => WorkerLike;
  /**
   * How many workers analyse at once. With two, the X and Y analyses of a session run side by
   * side, which halves the wait where wasm runs without a JIT. Default 1.
   */
  lanes?: number;
  fetchSample?: typeof fetchSampleFile;
  fetchResultSample?: typeof fetchResultSampleFile;
}

type Answer = AnalysisResult | Spectrogram | BeltsAnalysis | AxesMapChip[] | VibrationsAnalysis | Selection;

type Queued =
  | {
      kind: "analysis";
      job: AnalysisJob;
      signal?: AbortSignal;
      onProgress?: (p: AnalysisProgress) => void;
      resolve: (result: AnalysisResult) => void;
      reject: (error: unknown) => void;
    }
  | {
      kind: "spectrogram";
      job: SpectrogramJob;
      signal?: AbortSignal;
      resolve: (result: Spectrogram) => void;
      reject: (error: unknown) => void;
    }
  | {
      kind: "belts";
      job: BeltsJob;
      signal?: AbortSignal;
      resolve: (result: BeltsAnalysis) => void;
      reject: (error: unknown) => void;
    }
  | {
      kind: "axesMap";
      job: AxesMapJob;
      signal?: AbortSignal;
      resolve: (result: AxesMapChip[]) => void;
      reject: (error: unknown) => void;
    }
  | {
      kind: "vibrations";
      job: VibrationsJob;
      signal?: AbortSignal;
      resolve: (result: VibrationsAnalysis) => void;
      reject: (error: unknown) => void;
    };

function abortError(): DOMException {
  return new DOMException("The analysis was cancelled", "AbortError");
}

interface JobWithIdentity {
  sessionId: string;
  resultId?: string;
}

/** What the worker and the held-files logic key a job by, so a result never shares files with a session. */
function identityOf(job: JobWithIdentity): string {
  return job.resultId !== undefined ? `result:${job.resultId}` : job.sessionId;
}

/** The recordings of one axis, as (chip position, segment position, file name). */
function filesFor(meta: SessionMeta, axis: Axis) {
  return meta.segments.flatMap((segment, index) =>
    segment.axis === axis
      ? segment.files.map((file) => ({
          chip: file.chip,
          segment: index,
          name: file.sample_file,
        }))
      : [],
  );
}

/** Every recording of a calibration session, as (chip position, segment position, file name). */
function allFiles(meta: SessionMeta) {
  return meta.segments.flatMap((segment, index) =>
    segment.files.map((file) => ({ chip: file.chip, segment: index, name: file.sample_file })),
  );
}

/** A pending background download with progress tracking. */
interface Download {
  promise: Promise<ArrayBuffer>;
  loaded: number;
  total: number | null;
  /** Progress listeners that `run` subscribes to. */
  listeners: Set<OnBytes>;
}

/** Both belts' recordings of one chip, as (chip position, segment position, file name). */
function beltFilesFor(meta: SessionMeta, chip: string) {
  return meta.segments.flatMap((segment, index) =>
    segment.files
      .filter((file) => meta.chips[file.chip]?.name === chip)
      .map((file) => ({ chip: file.chip, segment: index, name: file.sample_file })),
  );
}

/** One worker and what the client knows about it: the files it holds and the requests it serves. */
interface Lane {
  worker: WorkerLike | null;
  heldSession: string | null;
  heldCreatedAt: string | null;
  held: Set<string>;
  active: Queued | null;
  waiting: Record<string, Queued | null>;
}

function newLane(): Lane {
  return {
    worker: null,
    heldSession: null,
    heldCreatedAt: null,
    held: new Set(),
    active: null,
    waiting: {
      "analysis:X": null,
      "analysis:Y": null,
      spectrogram: null,
      belts: null,
      axesMap: null,
      vibrations: null,
    },
  };
}

function dropHeld(lane: Lane) {
  lane.heldSession = null;
  lane.held = new Set();
}

/**
 * Owns the analysis workers, one per lane. It fetches the sample files of the requested axis on
 * the main thread, sends a worker only the ones it lacks (as transferred buffers), and a lane
 * answers one request at a time. With two lanes an analysis or spectrogram goes to the lane of
 * its axis (X first, Y second) and everything else to the first. A newer request replaces a
 * waiting one of the same kind in the same lane (for an analysis, of the same axis, since both
 * axes of a session are wanted at once), and a waiting
 * analysis goes before a waiting spectrogram, which goes before a waiting belt comparison, which
 * goes before a waiting calibration analysis, which goes before a waiting vibrations profile.
 */
export function createAnalysisClient({
  createWorker,
  fetchSample = fetchSampleFile,
  fetchResultSample = fetchResultSampleFile,
  lanes: laneCount = 1,
}: Options): AnalysisClient {
  let nextId = 1;
  const pending = new Map<number, { lane: Lane; resolve: (r: Answer) => void; reject: (e: unknown) => void }>();
  const lanes = Array.from({ length: Math.max(1, laneCount) }, newLane);
  const laneForAxis = (axis: Axis) => lanes[axis === "X" ? 0 : Math.min(1, lanes.length - 1)];
  const laneOf = (entry: Queued) =>
    entry.kind === "analysis" || entry.kind === "spectrogram" ? laneForAxis(entry.job.axis) : lanes[0];
  // The slot of a request is its kind, and for an analysis its axis too. The order is the priority.
  const slotOf = (entry: Queued) => (entry.kind === "analysis" ? `analysis:${entry.job.axis}` : entry.kind);

  // Background download state, scoped to one identity and created_at.
  let bgIdentity: string | null = null;
  let bgCreatedAt: string | null = null;
  let bgController: AbortController | null = null;
  const bgDownloads = new Map<string, Download>();

  function clearBackgroundDownloads() {
    bgController?.abort();
    bgController = null;
    bgIdentity = null;
    bgCreatedAt = null;
    bgDownloads.clear();
  }

  function ensureWorker(lane: Lane): WorkerLike {
    if (lane.worker) return lane.worker;
    const created = createWorker();
    created.onmessage = (event) => {
      const response = event.data;
      if (response.type === "error") {
        // The worker may have stopped before storing this request's files, even when the
        // request was aborted and nobody waits for the answer.
        dropHeld(lane);
      }
      const entry = pending.get(response.id);
      if (!entry) return;
      pending.delete(response.id);
      if (response.type === "error") entry.reject(new Error(response.message));
      else entry.resolve(response.result);
    };
    created.onerror = () => {
      const failure = new Error("The analysis module failed to load");
      for (const [id, entry] of pending) {
        if (entry.lane !== lane) continue;
        entry.reject(failure);
        pending.delete(id);
      }
      created.terminate();
      lane.worker = null;
      dropHeld(lane);
      clearBackgroundDownloads();
    };
    lane.worker = created;
    return created;
  }

  async function run(queued: Queued, lane: Lane): Promise<Answer> {
    const { job, signal } = queued;
    const onProgress = queued.kind === "analysis" ? queued.onProgress : undefined;
    if (signal?.aborted) throw abortError();
    const target = ensureWorker(lane);
    const identity = identityOf(job);
    const sameSession = lane.heldSession === identity && lane.heldCreatedAt === job.meta.created_at;
    const alreadyHeld = sameSession ? lane.held : new Set<string>();
    const missing = (
      queued.kind === "belts"
        ? beltFilesFor(job.meta, queued.job.chip)
        : queued.kind === "axesMap" || queued.kind === "vibrations"
          ? allFiles(job.meta)
          : filesFor(job.meta, queued.job.axis)
    ).filter((f) => !alreadyHeld.has(f.name));

    if (missing.length === 0) {
      onProgress?.({ phase: "analysing" });
    } else {
      onProgress?.({ phase: "downloading", loaded: 0, total: null });
    }

    const bgMatchesScope = bgIdentity === identity && bgCreatedAt === job.meta.created_at;

    const fileProgress = new Map<string, { loaded: number; total: number | null }>();
    for (const f of missing) {
      fileProgress.set(f.name, { loaded: 0, total: null });
    }

    function reportDownloadProgress() {
      let loaded = 0;
      let total: number | null = 0;
      for (const fp of fileProgress.values()) {
        loaded += fp.loaded;
        total = total === null || fp.total === null ? null : total + fp.total;
      }
      onProgress?.({ phase: "downloading", loaded, total });
    }

    const downloads = missing.map(async (f) => {
      const fileOnBytes: OnBytes = (loaded, total) => {
        fileProgress.set(f.name, { loaded, total });
        reportDownloadProgress();
      };

      const bg = bgMatchesScope ? bgDownloads.get(f.name) : undefined;
      if (bg) {
        bg.listeners.add(fileOnBytes);
        fileProgress.set(f.name, { loaded: bg.loaded, total: bg.total });
        reportDownloadProgress();
        try {
          const buffer = await Promise.race([
            bg.promise,
            new Promise<never>((_, reject) => {
              signal?.addEventListener("abort", () => reject(abortError()), { once: true });
            }),
          ]);
          return buffer;
        } catch {
          if (signal?.aborted) throw abortError();
          // Otherwise the background download failed. Fall through to fetch directly.
        } finally {
          bg.listeners.delete(fileOnBytes);
        }
      }

      return job.resultId !== undefined
        ? fetchResultSample(job.resultId, f.chip, f.segment, signal, fileOnBytes)
        : fetchSample(job.sessionId, f.chip, f.segment, signal, fileOnBytes);
    });

    let posted = missing;
    let buffers: ArrayBuffer[];
    if (queued.kind === "axesMap") {
      // A file that fails to download is left out so only its chip is reported incomplete.
      const settled = await Promise.allSettled(downloads);
      posted = missing.filter((_, i) => settled[i].status === "fulfilled");
      buffers = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
    } else {
      buffers = await Promise.all(downloads);
    }

    if (signal?.aborted) throw abortError();
    if (lane.worker !== target) throw new Error("The analysis module failed to load");
    if (!sameSession) {
      lane.heldSession = identity;
      lane.heldCreatedAt = job.meta.created_at;
      lane.held = new Set();
    }
    for (const f of posted) {
      lane.held.add(f.name);
      if (bgMatchesScope) {
        bgDownloads.delete(f.name);
      }
    }

    // Report analysing only if we had files to download (otherwise already reported above).
    if (missing.length > 0) {
      onProgress?.({ phase: "analysing" });
    }

    const id = nextId++;
    const files = Object.fromEntries(posted.map((f, i) => [f.name, buffers[i]]));
    return new Promise<Answer>((resolve, reject) => {
      pending.set(id, { lane, resolve, reject });
      signal?.addEventListener(
        "abort",
        () => {
          pending.delete(id);
          // The files were posted, but the worker may fail before storing them.
          dropHeld(lane);
          reject(abortError());
        },
        { once: true },
      );
      target.postMessage(
        queued.kind === "analysis"
          ? {
              type: "analyze",
              id,
              sessionId: identity,
              meta: job.meta,
              axis: queued.job.axis,
              params: queued.job.params,
              overrides: queued.job.overrides,
              files,
            }
          : queued.kind === "axesMap"
            ? { type: "axesMap", id, sessionId: identity, meta: job.meta, files }
            : queued.kind === "vibrations"
              ? {
                  type: "vibrations",
                  id,
                  sessionId: identity,
                  meta: job.meta,
                  maxFreq: queued.job.maxFreq,
                  includeExcluded: queued.job.includeExcluded,
                  files,
                }
              : queued.kind === "belts"
                ? {
                    type: "belts",
                    id,
                    sessionId: identity,
                    meta: job.meta,
                    chip: queued.job.chip,
                    maxFreq: queued.job.maxFreq,
                    includeExcluded: queued.job.includeExcluded,
                    files,
                  }
                : {
                    type: "spectrogram",
                    id,
                    sessionId: identity,
                    meta: job.meta,
                    axis: queued.job.axis,
                    chip: queued.job.chip,
                    point: queued.job.point,
                    maxFreq: queued.job.maxFreq,
                    files,
                  },
        buffers,
      );
    });
  }

  async function start(entry: Queued, lane: Lane) {
    lane.active = entry;
    try {
      (entry.resolve as (result: unknown) => void)(await run(entry, lane));
    } catch (error) {
      entry.reject(error);
    } finally {
      lane.active = null;
      const slot = Object.keys(lane.waiting).find((key) => lane.waiting[key]);
      const next = slot ? lane.waiting[slot] : null;
      if (slot) lane.waiting[slot] = null;
      if (next) void start(next, lane);
    }
  }

  /** Starts `entry` now, or queues it behind the active request of its lane, in the slot of its kind. */
  function submit(entry: Queued) {
    const { signal } = entry;
    const lane = laneOf(entry);
    if (!lane.active) {
      void start(entry, lane);
      return;
    }
    const { waiting } = lane;
    const slot = slotOf(entry);
    waiting[slot]?.reject(new SupersededError());
    waiting[slot] = entry;
    if (entry.kind === "analysis") entry.onProgress?.({ phase: "queued" });
    signal?.addEventListener(
      "abort",
      () => {
        if (waiting[slot] === entry) {
          waiting[slot] = null;
          entry.reject(abortError());
        }
      },
      { once: true },
    );
  }

  function startPrefetch(job: PrefetchJob) {
    const identity = identityOf(job);

    if (bgIdentity !== identity || bgCreatedAt !== job.meta.created_at) {
      clearBackgroundDownloads();
      bgIdentity = identity;
      bgCreatedAt = job.meta.created_at;
    }

    const lane = laneForAxis(job.axis);
    const sameSession = lane.heldSession === identity && lane.heldCreatedAt === job.meta.created_at;
    const alreadyHeld = sameSession ? lane.held : new Set<string>();
    const filesToFetch = filesFor(job.meta, job.axis).filter(
      (f) => !alreadyHeld.has(f.name) && !bgDownloads.has(f.name),
    );

    bgController ??= new AbortController();
    const signal = bgController.signal;
    for (const f of filesToFetch) {
      const download: Download = {
        promise: null as unknown as Promise<ArrayBuffer>,
        loaded: 0,
        total: null,
        listeners: new Set(),
      };

      const onBytes: OnBytes = (loaded, total) => {
        download.loaded = loaded;
        download.total = total;
        for (const listener of download.listeners) {
          listener(loaded, total);
        }
      };

      const promise =
        job.resultId !== undefined
          ? fetchResultSample(job.resultId, f.chip, f.segment, signal, onBytes)
          : fetchSample(job.sessionId, f.chip, f.segment, signal, onBytes);
      // Handle errors. Remove from map so a request fetches it again, but do not rethrow.
      // Only delete if this is still the same download (a scope change may have replaced it).
      promise.catch(() => {
        if (bgDownloads.get(f.name) === download) {
          bgDownloads.delete(f.name);
        }
      });
      download.promise = promise;
      bgDownloads.set(f.name, download);
    }
  }

  return {
    analyze(job, signal, onProgress) {
      return new Promise<AnalysisResult>((resolve, reject) => {
        if (signal?.aborted) {
          reject(abortError());
          return;
        }
        const identity = identityOf(job);
        if (bgIdentity !== null && (bgIdentity !== identity || bgCreatedAt !== job.meta.created_at)) {
          clearBackgroundDownloads();
        }
        submit({ kind: "analysis", job, signal, onProgress, resolve, reject });
      });
    },
    spectrogram(job, signal) {
      return new Promise<Spectrogram>((resolve, reject) => {
        if (signal?.aborted) {
          reject(abortError());
          return;
        }
        submit({ kind: "spectrogram", job, signal, resolve, reject });
      });
    },
    prefetch(job) {
      startPrefetch(job);
    },
    belts(job, signal) {
      return new Promise<BeltsAnalysis>((resolve, reject) => {
        if (signal?.aborted) {
          reject(abortError());
          return;
        }
        submit({ kind: "belts", job, signal, resolve, reject });
      });
    },
    analyzeAxesMap(job, signal) {
      return new Promise<AxesMapChip[]>((resolve, reject) => {
        if (signal?.aborted) {
          reject(abortError());
          return;
        }
        submit({ kind: "axesMap", job, signal, resolve, reject });
      });
    },
    vibrations(job, signal) {
      return new Promise<VibrationsAnalysis>((resolve, reject) => {
        if (signal?.aborted) {
          reject(abortError());
          return;
        }
        submit({ kind: "vibrations", job, signal, resolve, reject });
      });
    },
    select(job) {
      return new Promise<Selection>((resolve, reject) => {
        const id = nextId++;
        const lane = lanes[0];
        pending.set(id, { lane, resolve: (answer) => resolve(answer as Selection), reject });
        ensureWorker(lane).postMessage({ type: "select", id, ...job }, []);
      });
    },
    forget(sessionId) {
      for (const lane of lanes) {
        if (lane.heldSession === sessionId) dropHeld(lane);
        lane.worker?.postMessage({ type: "forget", sessionId }, []);
      }
      if (bgIdentity === sessionId) {
        clearBackgroundDownloads();
      }
    },
  };
}

let shared: AnalysisClient | null = null;

/** The app's one client, which starts its workers as analyses need them: one per axis. */
export function getAnalysisClient(): AnalysisClient {
  shared ??= createAnalysisClient({
    createWorker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
    lanes: 2,
  });
  return shared;
}
