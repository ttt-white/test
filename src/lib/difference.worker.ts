import { highlightChanges } from './difference'

self.onmessage = ({ data }: MessageEvent<{ frame: ImageData; baseline: ImageData; threshold: number }>) => {
  const { frame, baseline, threshold } = data
  const count = highlightChanges(frame.data, baseline.data, threshold)
  self.postMessage({ frame, count }, { transfer: [frame.data.buffer] })
}
