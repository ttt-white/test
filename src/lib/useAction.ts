import { useCallback, useLayoutEffect, useRef } from 'react'

// Stable for memoized siblings, current for user events after each commit.
export function useAction<T extends unknown[], R>(handler: (...args: T) => R) {
  const latest = useRef(handler)
  useLayoutEffect(() => {
    latest.current = handler
  })
  return useCallback((...args: T) => latest.current(...args), [])
}
