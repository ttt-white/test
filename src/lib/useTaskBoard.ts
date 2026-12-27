import { desktop } from '@/desktop'
import { Workbench, type BoardUpdate, type Run, type TaskBoard } from '@/mygo'
import { useCallback, useEffect, useState, useRef } from 'react'

export const emptyBoard: TaskBoard = { active: [], used: 0, limit: 4, connections: 0, revision: 0, pending: 0 }

export function useTaskBoard(
  loaded: boolean,
  onNotice: (text: string) => void,
  refresh: () => Promise<unknown>,
  onError: (e: unknown) => void,
) {
  const [board, setBoard] = useState(emptyBoard)
  const [finishing, setFinishing] = useState<Run[]>([])
  const initial = useRef<BoardUpdate>({ version: '' })
  const initialize = useCallback(async (limit: number) => {
    if (!desktop) return emptyBoard
    await Workbench.initializeLimit(limit)
    const update = await Workbench.boardChanges('')
    const board = update.board ?? (await Workbench.board())
    initial.current = { ...update, board }
    return board
  }, [])
  useEffect(() => {
    if (!loaded || !desktop) return
    let canceled = false
    let timer: number
    let lastMinute = -1,
      lastNotice = Date.now(),
      version = initial.current.version
    let current = initial.current.board ?? emptyBoard
    let versions = initial.current.runVersions
    let release: number
    async function poll() {
      try {
        const update = await Workbench.boardChanges(version)
        if (canceled) return
        version = update.version
        if (update.board) {
          // Retain the final active snapshot during the short gap before the
          // indexed detail arrives. Keeping the inspector mounted preserves
          // pinned steps, video position, scroll and manual follow state.
          const incoming = update.board
          const stamps = update.runVersions
          const prior = new Map(current.active.map((run) => [run.id, run]))
          const active = incoming.active.map((run) => {
            const previous = prior.get(run.id)
            return previous && stamps?.[run.id] !== undefined && stamps[run.id] === versions?.[run.id] ? previous : run
          })
          const activeIDs = new Set(active.map((run) => run.id))
          const removed = current.active.filter((run) => !activeIDs.has(run.id))
          if (removed.length) {
            setFinishing(removed)
            clearTimeout(release)
            release = window.setTimeout(() => setFinishing([]), 5000)
          }
          versions = stamps
          current = {
            ...incoming,
            active:
              active.length === current.active.length && active.every((run, i) => current.active[i] === run)
                ? current.active
                : active,
          }
          initial.current = { ...update, board: current }
          setBoard(current)
          const fresh = current.notices?.filter((n) => n.at > lastNotice) ?? []
          if (fresh.length) {
            lastNotice = fresh.at(-1)!.at
            onNotice(fresh.map((n) => n.text).join(' · '))
            void refresh().catch(onError)
          }
        }
        // Timed work still advances when the incremental response has no body.
        const minute = Math.floor(Date.now() / 60000)
        if (current.hasTimed && minute !== lastMinute) {
          lastMinute = minute
          void Workbench.checkTimedSuites().catch(onError)
        }
      } catch (e) {
        if (!canceled) onError(e)
      }
      if (!canceled) timer = window.setTimeout(() => void poll(), current.active.length ? 450 : 1500)
    }
    void poll()
    return () => {
      canceled = true
      clearTimeout(timer)
      clearTimeout(release)
    }
  }, [loaded, onNotice, onError, refresh])
  return { board, setBoard, initialize, finishing }
}
