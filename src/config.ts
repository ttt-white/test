import { appName } from './brand'

export const config = {
  title: import.meta.env.VITE_APP_TITLE?.trim() || appName + ' 测翼 · 自动化测试工作台',
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL?.trim() || '/api',
  debug: import.meta.env.VITE_ENABLE_DEBUG === 'true',
}
