import { desktop, errorText } from '@/desktop'
import { Workbench, type RuntimeInfo, type RuntimeInstall } from '@/mygo'
import { createContext, useCallback, useEffect, useRef, useState } from 'react'

export const ManageRuntime = createContext<(() => void) | undefined>(undefined)
export function runtimeError(text: string) {
  return /\[RUNTIME_(?:MISSING|BUSY)\]/.test(text)
}
export function useRuntime(enabled: boolean, onComplete: () => void) {
  const [info, setInfo] = useState<RuntimeInfo>()
  const [message, setMessage] = useState('')
  const [checking, setChecking] = useState(false)
  const [job, setJob] = useState<RuntimeInstall>()
  const request = useRef(0)
  const refresh = useCallback(async (check = false) => {
    if (!desktop) return
    const id = ++request.current
    setChecking(true)
    setMessage('')
    try {
      const status = await (check ? Workbench.checkRuntime() : Workbench.runtimeStatus())
      if (request.current === id) {
        setInfo(status)
        setJob(status.install)
        if (check) setMessage('本地自检已完成，详见各组件状态。')
      }
    } catch (error) {
      if (request.current === id) setMessage(errorText(error))
    } finally {
      if (request.current === id) setChecking(false)
    }
  }, [])
  useEffect(() => {
    if (!enabled || !desktop) return
    const timer = window.setTimeout(() => void refresh(), 0)
    return () => clearTimeout(timer)
  }, [enabled, refresh])
  // Track the task while the user goes back to editing. On completion update
  // both the indicator and the provider probe, even if Settings is unmounted.
  const activeID = job?.status === 'running' ? job.id : ''
  useEffect(() => {
    if (!activeID) return
    let canceled = false
    let timer: number
    async function poll() {
      try {
        const next = await Workbench.runtimeInstallStatus(activeID)
        if (canceled) return
        setJob((last) =>
          last?.id === next.id && last.status === next.status && last.progress === next.progress && last.stage === next.stage
            ? last
            : next,
        )
        if (next.status !== 'running') {
          void refresh().then(onComplete)
          return
        }
      } catch (error) {
        if (canceled) return
        setJob(undefined)
        void refresh().then(() => setMessage(errorText(error)))
        return
      }
      timer = window.setTimeout(() => void poll(), 350)
    }
    void poll()
    return () => {
      canceled = true
      clearTimeout(timer)
    }
  }, [activeID, onComplete, refresh])
  async function install(component: string) {
    const task = await Workbench.installRuntime(component)
    request.current++
    setChecking(false)
    setMessage('')
    setJob(task)
  }
  return { info, message, checking, refresh, job, install }
}
export type RuntimeState = ReturnType<typeof useRuntime>
export function missingComponents(info: RuntimeInfo | undefined, browser: string, sdk: boolean, video: boolean) {
  if (!info) return []
  const ready = new Set(info.components.filter((c) => c.status === 'ready').map((c) => c.id))
  const required = ['node', 'playwright', 'base']
  if (sdk) required.push('midscene')
  if (browser === 'ego') required.push('ego')
  else {
    const systemBrowser = ready.has('chrome') || ready.has('msedge')
    if (browser === 'headless') {
      const fallback = info.components.some((c) => c.id === 'msedge') && (systemBrowser || ready.has('chromium'))
      if (!fallback) required.push('chromium-headless-shell')
    } else if (!systemBrowser) required.push('chromium')
    if (video) required.push('ffmpeg')
  }
  return info.components.filter((item) => required.includes(item.id) && !ready.has(item.id))
}
