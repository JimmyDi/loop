export const createCosineScorer = (query: Float32Array) => {
  const queryNorm = Math.sqrt(query.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(queryNorm) || queryNorm === 0) throw new Error("Invalid query embedding");

  return (blob: unknown): number | null => {
    if (!(blob instanceof Uint8Array) || blob.byteLength !== query.byteLength) return null;
    const bytes = blob.byteOffset % Float32Array.BYTES_PER_ELEMENT ? new Uint8Array(blob) : blob;
    const vector = new Float32Array(bytes.buffer, bytes.byteOffset, query.length);
    let dot = 0;
    let squaredNorm = 0;
    for (let i = 0; i < query.length; i++) {
      const value = vector[i]!;
      dot += query[i]! * value;
      squaredNorm += value * value;
    }
    if (!Number.isFinite(squaredNorm) || squaredNorm === 0) return null;
    return dot / (queryNorm * Math.sqrt(squaredNorm));
  };
};
