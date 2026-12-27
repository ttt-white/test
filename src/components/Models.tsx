import '@/styles/models.css'
import '@/styles/agent.css'
import { useState } from 'react'
import { Check, FileKey2, Plus, RefreshCw } from 'lucide-react'
import { Workbench, type Workspace, type EnvInfo, type Check as ModelCheck } from '@/mygo'
import { defaultEnv, desktop, errorText, previewMessage } from '@/desktop'
import { cn } from '@/lib/utils'
import { newProvider, protocols } from '@/models'
import { Button } from './ui/button'
import { Spinner } from './ui/spinner'
import { Badge } from './ui/badge'
import { Message } from './shared'
import { ProviderForm } from './ProviderForm'

import { ProviderIcon, Checks } from './model-parts'
interface Props {
  library: Workspace
  env: EnvInfo
  refresh: () => Promise<Workspace>
  select: (ref: string) => Promise<void>
  onNotice: (msg: string) => void
}
export function Models({ library, env, refresh, select, onNotice }: Props) {
  const [id, setId] = useState('env')
  const [error, setError] = useState('')
  const [testing, setTesting] = useState(false)
  const [results, setResults] = useState<ModelCheck[]>([])
  const [revision, setRevision] = useState(0)
  const provider = library.providers.find((p) => p.id === id)
  const [locked, setLocked] = useState(false)

  function switchTo(next: string) {
    setId(next)
    setError('')
    setResults([])
    setRevision((v) => v + 1)
  }
  async function check() {
    setTesting(true)
    setResults([])
    setError('')
    try {
      setResults(await Workbench.checkEnvironment())
    } catch (e) {
      setError(errorText(e))
    } finally {
      setTesting(false)
    }
  }
  return (
    <main className="workspace-layout model-layout">
      <section className="surface list-panel">
        <div className="list-top">
          <h2>模型来源</h2>
          <Button size="sm" variant="outline" onClick={() => switchTo('new')} disabled={locked || testing || id === 'new'}>
            <Plus data-icon="inline-start" />
            添加供应商
          </Button>
        </div>
        <div className="provider-list">
          <button
            className={cn('provider-entry', id === 'env' && 'active')}
            onClick={() => switchTo('env')}
            disabled={locked || testing}
          >
            <span className="provider-icon">
              <FileKey2 />
            </span>
            <span className="row-text">
              <strong>环境变量</strong>
              <small>{env.name || defaultEnv.name}</small>
            </span>
            {library.selected === 'env' && <Check aria-label="使用中" />}
          </button>
          {library.providers.map((p) => (
            <button
              key={p.id}
              className={cn('provider-entry', id === p.id && 'active')}
              disabled={locked || testing}
              onClick={() => switchTo(p.id)}
            >
              <ProviderIcon icon={p.icon} />
              <span className="row-text">
                <strong>{p.name}</strong>
                <small>{p.models.length} 个模型</small>
              </span>
              {library.selected.startsWith(p.id + ':') && <Check aria-label="使用中" />}
            </button>
          ))}
          {id === 'new' && (
            <div className="provider-entry active">
              <ProviderIcon icon="box" />
              <span className="row-text">
                <strong>自定义供应商</strong>
                <small>未保存</small>
              </span>
            </div>
          )}
        </div>
      </section>
      <div className="detail-column">
        {!desktop && <Message error={false}>{previewMessage}</Message>}
        {id === 'env' ? (
          <section className="surface env-panel">
            <div className="panel-heading">
              <h2>
                <FileKey2 />
                环境变量<Badge variant="secondary">{env.ready ? '已配置' : '未配置'}</Badge>
              </h2>
              <Button
                variant="outline"
                disabled={testing || !desktop}
                size="sm"
                onClick={() => {
                  setResults([])
                  setError('')
                  void refresh()
                    .then(() => onNotice('已重新读取环境配置'))
                    .catch((e) => setError(errorText(e)))
                }}
              >
                <RefreshCw data-icon="inline-start" />
                重新读取
              </Button>
            </div>
            <div className="env-body">
              <p>
                从项目中的 <code>.env.local</code> 或启动进程读取配置。修改本地文件后，点击「重新读取」。
              </p>
              <dl>
                {[
                  ['模型 ID', env.name],
                  ['模型类型', env.family],
                  ['接口协议', protocols.find((p) => p.value === env.protocol)?.label ?? env.protocol],
                  ['Base URL', env.baseURL],
                  ['API 密钥', env.ready ? '已配置 · 不显示原文' : '未就绪'],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              {!env.ready && <p>{env.message || '复制 .env.example 为 .env.local，并填写 MIDSCENE_MODEL_API_KEY。'}</p>}
              {error && <Message>{error}</Message>}
              {results.length > 0 && <Checks results={results} />}
              <div className="env-actions">
                <Button variant="outline" disabled={testing || !desktop || !env.ready} onClick={() => void check()}>
                  {testing && <Spinner />}测试模型
                </Button>
                <Button disabled={!desktop || library.selected === 'env' || testing} onClick={() => void select('env')}>
                  {library.selected === 'env' ? '当前来源' : '使用环境变量'}
                </Button>
              </div>
              <small>测试会请求模型验证接口、视觉理解和元素定位能力，可能产生费用。</small>
            </div>
          </section>
        ) : (
          <ProviderForm
            key={revision}
            initial={provider ?? newProvider}
            refresh={refresh}
            switchTo={switchTo}
            notify={onNotice}
            select={select}
            selected={library.selected}
            lock={setLocked}
          />
        )}
      </div>
    </main>
  )
}
