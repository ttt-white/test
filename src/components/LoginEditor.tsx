import type { LoginChange } from '@/mygo'
import { KeyRound, ShieldCheck } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Button } from './ui/button'
const LoginDialog = lazy(() => import('./LoginDialog'))
export interface Props {
  url: string
  savedURL: string
  change: LoginChange | null
  onChange: (next: LoginChange | null) => void
  disabled: boolean
}
function site(url: string) {
  if (!URL.canParse(url)) return ''
  const u = new URL(url)
  return !u.username && !u.password && /^https?:$/.test(u.protocol) ? u.origin : ''
}

export function LoginEditor({ url, savedURL, change, onChange, disabled }: Props) {
  const [open, setOpen] = useState(false)
  const target = site(url)
  const bound = site(change?.target ?? savedURL)
  const changed = !!bound && bound !== target
  const status = changed ? '需更新' : change?.remove ? '待移除' : change ? '待保存' : savedURL ? '已配置' : '选填'
  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="login-trigger"
        disabled={disabled}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        data-state={changed ? 'warning' : bound ? 'ready' : 'empty'}
      >
        {bound && !changed ? <ShieldCheck /> : <KeyRound />}
        网站账号 · {status}
      </Button>
      {open && (
        <Suspense fallback={null}>
          <LoginDialog
            url={url}
            target={target}
            savedURL={savedURL}
            changed={changed}
            change={change}
            onChange={onChange}
            setOpen={setOpen}
          />
        </Suspense>
      )}
    </>
  )
}
