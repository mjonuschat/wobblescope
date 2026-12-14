import type { BeltPair } from "@/lib/generated/BeltPair";
import type { BeltsResult } from "@/lib/generated/BeltsResult";

/**
 * A belts result shaped like a real comparison: `pairs` matched peaks spread across the swept
 * band, with `unpairedA` and `unpairedB` peaks found on one belt alone.
 */
export function manyPeaksBeltsResult(pairs: number, unpairedA = 0, unpairedB = 0): BeltsResult {
  const total = pairs * 2 + unpairedA + unpairedB;
  const points = Math.max(total + 2, 10);
  const freqs = Array.from({ length: points }, (_, i) => 5 + (190 * i) / (points - 1));
  const aPsd = freqs.map(() => 0.2);
  const bPsd = freqs.map(() => 0.2);
  const pairList: BeltPair[] = [];
  let next = 1;
  for (let p = 0; p < pairs; p += 1) {
    const ai = next;
    next += 1;
    const bi = next;
    next += 1;
    const level = 2 + (p % 5);
    aPsd[ai] = level;
    bPsd[bi] = level * 0.85;
    pairList.push({
      a: { index: ai, freq: freqs[ai], level: aPsd[ai] },
      b: { index: bi, freq: freqs[bi], level: bPsd[bi] },
    });
  }
  const aUnpaired: number[] = [];
  for (let u = 0; u < unpairedA; u += 1) {
    const ai = next;
    next += 1;
    aPsd[ai] = 1.5 + u;
    aUnpaired.push(ai);
  }
  const bUnpaired: number[] = [];
  for (let u = 0; u < unpairedB; u += 1) {
    const bi = next;
    next += 1;
    bPsd[bi] = 1.5 + u;
    bUnpaired.push(bi);
  }
  return {
    freqs,
    a: { psd: aPsd, peaks: [...pairList.map((pair) => pair.a.index), ...aUnpaired], unpaired: aUnpaired },
    b: { psd: bPsd, peaks: [...pairList.map((pair) => pair.b.index), ...bUnpaired], unpaired: bUnpaired },
    pairs: pairList,
    offsets: pairList.map((pair) => ({
      freq_delta: Math.abs(pair.a.freq - pair.b.freq),
      amplitude_delta_percent: 0,
    })),
    similarity: 90,
    imbalance: { state: "NoneFound", figure: 1, lo_hz: 0, hi_hz: 0, stronger: null },
    health: "Good",
    max_freq: freqs[freqs.length - 1],
  };
}
