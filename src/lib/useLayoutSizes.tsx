import { useRef, useState, type CSSProperties } from 'react'
const sizes = {
  tree: { initial: 268, min: 220, max: 480, name: '用例列表宽度' },
  inspector: { initial: 326, min: 260, max: 620, name: '运行检查器宽度' },
  console: { initial: 218, min: 115, max: 600, name: '执行面板高度' },
}
type Part = keyof typeof sizes
function readSize(key: Part) {
  const value = Number(localStorage.getItem('midscene.size.' + key))
  return value >= sizes[key].min && value <= sizes[key].max ? value : sizes[key].initial
}
export function useLayoutSizes() {
  const [size, setSize] = useState(() => ({
    tree: readSize('tree'),
    inspector: readSize('inspector'),
    console: readSize('console'),
  }))
  const start = useRef(0)
  const style = {
    '--tree-width': size.tree + 'px',
    '--inspector-width': size.inspector + 'px',
    '--console-height': size.console + 'px',
  } as CSSProperties
  function divider(key: Part) {
    const { min, max, name, initial } = sizes[key],
      horizontal = key === 'console',
      sign = key === 'tree' ? 1 : -1
    function change(value: number, save = true) {
      const clamped = Math.max(min, Math.min(max, Math.round(value)))
      setSize((current) => ({ ...current, [key]: clamped }))
      if (save) localStorage.setItem('midscene.size.' + key, String(clamped))
    }
    return (
      <div
        role="separator"
        tabIndex={0}
        aria-label={name}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={size[key]}
        aria-orientation={horizontal ? 'horizontal' : 'vertical'}
        className={'workspace-divider divider-' + key}
        title={name + ' · 拖动调整，双击还原'}
        onDoubleClick={() => change(initial)}
        onKeyDown={(e) => {
          const direction = horizontal ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight']
          if (!direction.includes(e.key)) return
          e.preventDefault()
          change(size[key] + (e.key === direction[0] ? -12 : 12) * sign)
        }}
        onPointerDown={(e) => {
          start.current = size[key] - (horizontal ? e.clientY : e.clientX) * sign
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            change(start.current + (horizontal ? e.clientY : e.clientX) * sign, false)
        }}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) change(start.current + (horizontal ? e.clientY : e.clientX) * sign)
        }}
      />
    )
  }
  return { style, divider }
}
