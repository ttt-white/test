import { useSyncExternalStore } from 'react'

export const palettes = [
  { value: 'blue', label: '经典蓝' },
  { value: 'teal', label: '青绿' },
  { value: 'violet', label: '紫罗兰' },
  { value: 'sand', label: '暖砂' },
  { value: 'graphite', label: '石墨' },
] as const

export type ThemeMode = 'system' | 'light' | 'dark'
export type ThemePalette = (typeof palettes)[number]['value']
type Preference = { mode: ThemeMode; palette: ThemePalette }
type Theme = Preference & { resolved: 'light' | 'dark'; saved: boolean }
export const defaultTheme: Preference = { mode: 'system', palette: 'blue' }

const modeKey = 'midscene.theme'
const paletteKey = 'midscene.palette'
const system = matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

function resolve({ mode, palette }: Preference, saved: boolean): Theme {
  const resolved = mode === 'system' ? (system.matches ? 'dark' : 'light') : mode
  return { mode, palette, resolved, saved }
}

function readTheme() {
  try {
    const value = localStorage.getItem(modeKey)
    const mode = value === 'light' || value === 'dark' ? value : 'system'
    const stored = localStorage.getItem(paletteKey)
    const palette = palettes.find((item) => item.value === stored)?.value ?? defaultTheme.palette
    return resolve({ mode, palette }, true)
  } catch {
    return resolve(defaultTheme, false)
  }
}

function apply(next: Theme) {
  document.documentElement.classList.toggle('dark', next.resolved === 'dark')
  document.documentElement.dataset['palette'] = next.palette
  return next
}

let current = apply(readTheme())
function publish(next: Theme) {
  current = apply(next)
  for (const notify of listeners) notify()
}

function systemChanged() {
  const next = resolve(current, current.saved)
  if (next.resolved !== current.resolved) publish(next)
}

function storageChanged(event: StorageEvent) {
  if (event.key === null || event.key === modeKey || event.key === paletteKey) publish(readTheme())
}

function subscribe(notify: () => void) {
  if (!listeners.size) {
    system.addEventListener('change', systemChanged)
    window.addEventListener('storage', storageChanged)
    systemChanged()
  }
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
    if (!listeners.size) {
      system.removeEventListener('change', systemChanged)
      window.removeEventListener('storage', storageChanged)
    }
  }
}

export function useTheme() {
  return useSyncExternalStore(subscribe, () => current)
}

// Only explicit choices change storage. A system appearance change must never pin a mode.
export function setTheme(change: Partial<Preference>) {
  const next = { ...current, ...change }
  let saved = true
  try {
    if (change.mode || !current.saved) localStorage.setItem(modeKey, next.mode)
    if (change.palette || !current.saved) localStorage.setItem(paletteKey, next.palette)
  } catch {
    saved = false
  }
  publish(resolve(next, saved))
}
