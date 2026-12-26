import '@/styles/api.css'
import type { APIStats } from '@/mygo'

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
export function APIResult({ stats, showURL = true }: { stats: APIStats; showURL?: boolean }) {
  return (
    <div className="api-stats">
      <strong className="api-method" data-method={stats.method}>
        {stats.method}
      </strong>
      {showURL && <code>{stats.url}</code>}
      <b>{stats.status ? 'HTTP ' + stats.status : '未收到响应'}</b>
      <span>{stats.elapsed} ms</span>
      <span>{size(stats.bytes)}</span>
    </div>
  )
}
