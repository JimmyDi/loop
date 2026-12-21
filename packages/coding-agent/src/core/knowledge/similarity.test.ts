import { expect, test } from "vitest";
import { createCosineScorer } from "./similarity";

const blob = (...values: number[]) => new Uint8Array(new Float32Array(values).buffer);

test("cosine similarity measures direction regardless of vector magnitude", () => {
  const score = createCosineScorer(new Float32Array([3, 4]));
  expect(score(blob(6, 8))).toBeCloseTo(1);
  expect(score(blob(1, 0))).toBeCloseTo(0.6);
  expect(score(blob(4, -3))).toBe(0);
  expect(score(blob(-3, -4))).toBeCloseTo(-1);
});

test("reads only the bytes in the supplied view, including unaligned offsets", () => {
  const score = createCosineScorer(new Float32Array([1, 2, 3]));
  const vector = blob(2, 4, 6);
  const bytes = new Uint8Array(vector.length + 8);
  for (const offset of [1, 4]) {
    bytes.set(vector, offset);
    expect(score(bytes.subarray(offset, offset + vector.length))).toBeCloseTo(1);
  }
});

test("rejects invalid queries and skips missing or incompatible passage embeddings", () => {
  for (const values of [[], [0, 0], [NaN, 1], [1, Infinity]]) {
    expect(() => createCosineScorer(new Float32Array(values))).toThrow("Invalid query embedding");
  }
  const score = createCosineScorer(new Float32Array([1, 0]));
  for (const value of [null, blob(1), blob(1, 2, 3), blob(0, 0), blob(1, NaN), blob(Infinity, 0)]) {
    expect(score(value)).toBeNull();
  }
});
