import { describe, expect, it, vi } from "vitest";

import { defaultParams, analysis, spectrogram, twoAxisMeta } from "@/test/fixtures";

import { createAnalysisClient, type WorkerLike } from "./client";
import type { AnalyzeRequest, WorkerRequest, WorkerResponse } from "./protocol";

class FakeWorker implements WorkerLike {
  posted: WorkerRequest[] = [];
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  terminated = false;
  postMessage(message: WorkerRequest) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  analyses() {
    return this.posted.filter((m): m is AnalyzeRequest => m.type === "analyze");
  }
  reply(response: WorkerResponse) {
    this.onmessage?.({ data: response } as MessageEvent<WorkerResponse>);
  }
  answer(id: number) {
    this.reply({
      type: "result",
      id,
      result: { analysis: analysis(), snippets: { perChip: [["s"], null] } },
    });
  }
}

function setup(lanes = 2) {
  const workers: FakeWorker[] = [];
  const createWorker = vi.fn(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker;
  });
  const fetchSample = vi.fn(
    async (_id: string, chip: number, segment: number) => new Uint8Array([chip, segment]).buffer,
  );
  const client = createAnalysisClient({ createWorker, fetchSample, lanes });
  const job = (axis: "X" | "Y", sessionId = "s1") => ({
    sessionId,
    meta: twoAxisMeta(sessionId),
    axis,
    params: defaultParams,
    overrides: [] as string[],
  });
  return { workers, createWorker, fetchSample, client, job };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the analysis client with two lanes", () => {
  it("runs the two axes at once, each in its own worker", async () => {
    const { workers, client, job } = setup();
    const x = client.analyze(job("X"));
    const y = client.analyze(job("Y"));
    await flush();
    expect(workers).toHaveLength(2);
    expect(workers[0].analyses().map((m) => m.axis)).toEqual(["X"]);
    expect(workers[1].analyses().map((m) => m.axis)).toEqual(["Y"]);
    workers[1].answer(workers[1].analyses()[0].id);
    workers[0].answer(workers[0].analyses()[0].id);
    await Promise.all([x, y]);
  });

  it("sends each worker only the files of its axis", async () => {
    const { workers, fetchSample, client, job } = setup();
    void client.analyze(job("X"));
    void client.analyze(job("Y"));
    await flush();
    const names = (w: FakeWorker) => Object.keys(w.analyses()[0].files);
    expect(names(workers[0]).length).toBeGreaterThan(0);
    expect(names(workers[1]).length).toBeGreaterThan(0);
    for (const name of names(workers[0])) expect(names(workers[1])).not.toContain(name);
    expect(fetchSample).toHaveBeenCalledTimes(names(workers[0]).length + names(workers[1]).length);
  });

  it("queues a second request for an axis behind the first of that axis only", async () => {
    const { workers, client, job } = setup();
    void client.analyze(job("X"));
    const again = client.analyze({ ...job("X"), params: { ...defaultParams, scv: 6 } });
    const y = client.analyze(job("Y"));
    await flush();
    expect(workers[0].analyses()).toHaveLength(1);
    expect(workers[1].analyses()).toHaveLength(1);
    workers[0].answer(workers[0].analyses()[0].id);
    await flush();
    expect(workers[0].analyses()).toHaveLength(2);
    workers[0].answer(workers[0].analyses()[1].id);
    workers[1].answer(workers[1].analyses()[0].id);
    await Promise.all([again, y]);
  });

  it("starts only the first worker for a single axis", async () => {
    const { createWorker, client, job } = setup();
    void client.analyze(job("X"));
    await flush();
    expect(createWorker).toHaveBeenCalledTimes(1);
  });

  it("routes a spectrogram to the worker that holds its axis", async () => {
    const { workers, client, job } = setup();
    const x = client.analyze(job("X"));
    const y = client.analyze(job("Y"));
    await flush();
    workers[0].answer(workers[0].analyses()[0].id);
    workers[1].answer(workers[1].analyses()[0].id);
    await Promise.all([x, y]);
    const map = client.spectrogram({
      sessionId: "s1",
      meta: twoAxisMeta("s1"),
      axis: "Y",
      chip: "a",
      point: 0,
      maxFreq: 200,
    });
    await flush();
    const posted = workers[1].posted.find((m) => m.type === "spectrogram");
    expect(posted).toBeDefined();
    expect(workers[0].posted.find((m) => m.type === "spectrogram")).toBeUndefined();
    workers[1].reply({ type: "spectrogram", id: posted!.id, result: spectrogram() });
    await map;
  });

  it("a failure in one worker leaves the other lane's request alone", async () => {
    const { workers, client, job } = setup();
    const x = client.analyze(job("X"));
    const y = client.analyze(job("Y"));
    x.catch(() => {});
    await flush();
    workers[0].onerror?.({} as ErrorEvent);
    await expect(x).rejects.toThrow("analysis module failed to load");
    expect(workers[0].terminated).toBe(true);
    expect(workers[1].terminated).toBe(false);
    workers[1].answer(workers[1].analyses()[0].id);
    await expect(y).resolves.toBeDefined();
  });

  it("forget reaches every worker", async () => {
    const { workers, client, job } = setup();
    void client.analyze(job("X"));
    void client.analyze(job("Y"));
    await flush();
    client.forget("s1");
    for (const w of workers) expect(w.posted).toContainEqual({ type: "forget", sessionId: "s1" });
  });

  it("with one lane both axes share one worker, one after the other", async () => {
    const { workers, client, job } = setup(1);
    void client.analyze(job("X"));
    void client.analyze(job("Y"));
    await flush();
    expect(workers).toHaveLength(1);
    expect(workers[0].analyses()).toHaveLength(1);
  });
});
