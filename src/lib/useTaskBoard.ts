import { desktop } from '@/desktop'
import { Workbench, type BoardUpdate, type Run, type TaskBoard } from '@/mygo'
import { useCallback, useEffect, useState, useRef } from 'react'

export const emptyBoard: TaskBoard = { active: [], used: 0, limit: 4, connections: 0, revision: 0, pending: 0 }

export function useTaskBoard(loaded: boolean, onNotice: (text: string) => void, refresh: () => Promise<unknown>, onError: (e: unknown) => void) {
  const [board, setBoard] = useState(emptyBoard)
  const [finishing, setFinishing] = useState<Run[]>([])
  const initial = useRef<BoardUpdate>({version:''})
  const initialize = useCallback(async (limit:number)=>{
    if (!desktop) return emptyBoard
    await Workbench.initializeLimit(limit)
    const update=await Workbench.boardChanges('')
    initial.current=update
    return update.board??await Workbench.board()
  },[])
  useEffect(() => {
    if (!loaded || !desktop) return
    let canceled = false
    let timer: number
    let lastMinute = -1, lastNotice = Date.now(), version = initial.current.version
    let current = initial.current.board ?? emptyBoard
    async function poll() {
      try {
        const update = await Workbench.boardChanges(version)
        if (canceled) return
        version = update.version
        if (update.board) {
          // Retain the final active snapshot during the short gap before the
          // indexed detail arrives. Keeping the inspector mounted preserves
          // pinned steps, video position, scroll and manual follow state.
          const activeIDs = new Set(update.board.active.map(run=>run.id))
          const removed = current.active.filter(run=>!activeIDs.has(run.id))
          if (removed.length) setFinishing(removed)
          current = update.board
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
    return () => { canceled = true; clearTimeout(timer) }
  }, [loaded, onNotice, onError, refresh])
  return {board,setBoard,initialize,finishing}
}
