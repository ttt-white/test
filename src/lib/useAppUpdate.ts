import { desktop, errorText } from '@/desktop'
import { Workbench, type AppUpdate } from '@/mygo'
import { useEffect, useRef, useState } from 'react'
import { version } from '../../package.json'
import { useAction } from './useAction'

const autoKey = 'test.updates.automatic'
const checkedKey = 'test.updates.lastSuccess'

export function useAppUpdate(loaded: boolean) {
  const [automatic, setAutomatic] = useState(() => localStorage.getItem(autoKey) !== 'off')
  const [lastChecked, setLastChecked] = useState(() => Number(localStorage.getItem(checkedKey)) || 0)
  const [open, setOpen] = useState(false)
  const [info, setInfo] = useState<AppUpdate>({ status: 'idle', current: version, progress: 0 })
  const [error, setError] = useState('')
  const pending = useRef(false)
  const lastAttempt = useRef(0)
  const working = info.status === 'checking' || info.status === 'installing'

  const run = useAction(async (install: boolean) => {
    if (pending.current || working || info.status === 'ready') return
    pending.current = true
    if (!install) lastAttempt.current = Date.now()
    setError('')
    setInfo({ ...info, status: install ? 'installing' : 'checking', message: '', progress: 0 })
    try {
      const result = install && info.version ? await Workbench.installAppUpdate(info.version) : await Workbench.checkAppUpdate()
      setInfo(result)
      if (!install && (result.status === 'current' || result.status === 'available')) setLastChecked(Date.now())
    } catch (e) {
      setInfo(install ? info : { status: 'error', current: version, progress: 0 })
      setError(errorText(e))
    } finally {
      pending.current = false
    }
  })

  useEffect(() => {
    if (desktop && lastChecked) localStorage.setItem(checkedKey, String(lastChecked))
  }, [lastChecked])

  // A background check never opens a window, initiates a download, or interrupts editing.
  const backgroundCheck = useAction(() => {
    // Only deduplicate checks within this session. A relaunch needs to restore its update badge.
    if (!open && info.status !== 'disabled' && Date.now() - lastAttempt.current > 60_000) void run(false)
  })
  useEffect(() => {
    if (!loaded || !desktop || !import.meta.env.PROD || !automatic) return
    const first = window.setTimeout(backgroundCheck, 10_000)
    const daily = window.setInterval(backgroundCheck, 24 * 60 * 60_000)
    return () => {
      clearTimeout(first)
      clearInterval(daily)
    }
  }, [loaded, automatic, backgroundCheck])
  function changeAutomatic(enabled: boolean) {
    localStorage.setItem(autoKey, enabled ? 'on' : 'off')
    setAutomatic(enabled)
  }

  // The native call owns installation even if the user closes the dialog.
  useEffect(() => {
    if (!working) return
    let canceled = false
    let timer: number
    async function poll() {
      try {
        const state = await Workbench.appUpdateStatus()
        if (!canceled && (!pending.current || state.status === 'installing'))
          setInfo((last) => (last.status === 'checking' || last.status === 'installing' ? state : last))
      } catch (e) {
        if (!canceled && !pending.current) setError(errorText(e))
      }
      if (!canceled) timer = window.setTimeout(() => void poll(), 400)
    }
    timer = window.setTimeout(() => void poll(), 400)
    return () => {
      canceled = true
      clearTimeout(timer)
    }
  }, [working])

  const show = useAction(() => {
    setOpen(true)
    if (info.status !== 'available') void run(false)
  })
  const action = async (call: () => Promise<void>) => {
    setError('')
    try {
      await call()
    } catch (e) {
      setError(errorText(e))
    }
  }
  return { open, show, close: () => setOpen(false), info, error, run, action, automatic, changeAutomatic, lastChecked }
}
export type UpdateState = ReturnType<typeof useAppUpdate>
