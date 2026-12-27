import { desktop } from '@/desktop'
import { rowCount } from '@/lib/data'
import type { SharedStep, TestCase, Workspace } from '@/mygo'
import { Braces, CircleDot, History, LibraryBig, ListOrdered } from 'lucide-react'
import { lazy, Suspense, useMemo, useState } from 'react'
import { Button } from './ui/button'
const Dialogs = lazy(() => import('./CaseToolDialogs'))

export interface Props {
  draft: TestCase
  copyVersion: ((row: TestCase) => void) | null
  edit: (c: TestCase) => void
  ego: boolean
  workspace: Workspace
  shared: SharedStep[]
  refresh: () => Promise<Workspace>
  busy: boolean
  loginPending: boolean
}
export function CaseTools(props: Props) {
  const [view, setView] = useState('')
  const { draft, busy } = props
  const dataRows = useMemo(() => rowCount(draft.data), [draft.data])
  const toolProps = { ...props, close: () => setView('') }
  return (
    <div className="case-tools">
      {(draft.mode === 'ai' || draft.mode === 'yaml') && (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setView('flow')}>
          <ListOrdered />
          可视化步骤
        </Button>
      )}
      {draft.mode !== 'api' && (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setView('shared')}>
          <LibraryBig />
          公共步骤
        </Button>
      )}
      <Button size="xs" variant={draft.data ? 'secondary' : 'ghost'} disabled={busy} onClick={() => setView('data')}>
        <Braces />
        测试数据{draft.datasetID ? ' · 共享' : ''}
        {draft.data ? (dataRows ? ' · ' + dataRows + ' 行' : ' · 请修正') : ''}
      </Button>
      <Button
        size="xs"
        variant={draft.tags || draft.owner || draft.priority ? 'secondary' : 'ghost'}
        disabled={busy}
        onClick={() => setView('metadata')}
      >
        用例属性{draft.priority ? ' · ' + draft.priority : ''}
      </Button>
      <Button size="xs" variant="ghost" disabled={!draft.id || busy} onClick={() => setView('versions')}>
        <History />
        版本记录
      </Button>
      {desktop && !props.ego && draft.mode !== 'api' && (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setView('record')}>
          <CircleDot />
          录制操作
        </Button>
      )}
      {!!view && (
        <Suspense fallback={null}>
          <Dialogs {...toolProps} view={view} />
        </Suspense>
      )}
    </div>
  )
}
