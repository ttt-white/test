import { loadEnv } from 'vite'

export function devPort(mode: string) {
  const { VITE_APP_PORT } = loadEnv(mode, process.cwd(), 'VITE_')
  const value = VITE_APP_PORT?.trim() || '3000'
  const port = Number(value)
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error('VITE_APP_PORT 必须是 1 到 65535 之间的整数')
  }
  return port
}
