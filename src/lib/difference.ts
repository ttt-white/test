// Highlight pixels whose largest single-channel difference exceeds tolerance.
// This is a review aid. It never changes the test verdict.
export function highlightChanges(current: Uint8ClampedArray, baseline: Uint8ClampedArray, tolerance: number) {
  if (current.length !== baseline.length || current.length % 4) throw Error('截图尺寸不一致')
  let changed = 0
  for (let i = 0; i < current.length; i += 4) {
    const r = current[i]!,
      g = current[i + 1]!,
      b = current[i + 2]!,
      a = current[i + 3]!
    if (
      Math.max(
        Math.abs(r - baseline[i]!),
        Math.abs(g - baseline[i + 1]!),
        Math.abs(b - baseline[i + 2]!),
        Math.abs(a - baseline[i + 3]!),
      ) > tolerance
    ) {
      current[i] = 246
      current[i + 1] = 43
      current[i + 2] = 97
      current[i + 3] = 255
      changed++
    } else {
      current[i] = current[i + 1] = current[i + 2] = 85 + (r * 0.299 + g * 0.587 + b * 0.114) * 0.65
    }
  }
  return changed
}
