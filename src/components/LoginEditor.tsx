import { desktop } from '@/desktop'
import type { LoginChange } from '@/mygo'
import { Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { IconButton } from './shared'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'
import { Field, FieldGroup, FieldLabel } from './ui/field'
import { Input } from './ui/input'

interface Props {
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
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button type="button" size="xs" variant="ghost" className="login-trigger" disabled={disabled} />}
        data-state={changed ? 'warning' : bound ? 'ready' : 'empty'}
      >
        {bound && !changed ? <ShieldCheck /> : <KeyRound />}
        网站账号 · {status}
      </DialogTrigger>
      <DialogContent className="login-dialog">
        <DialogHeader>
          <DialogTitle>
            网站账号 <span>选填</span>
          </DialogTitle>
          <DialogDescription>
            {desktop
              ? '运行前自动提交一次登录表单。请在目标网址填写登录页，从登录后的操作开始写用例。'
              : '浏览器预览不接收账号密码。请在桌面端配置网站账号。'}
          </DialogDescription>
        </DialogHeader>
        {open && desktop && (
          <LoginFields
            target={url.trim()}
            origin={target}
            saved={!!savedURL}
            changed={changed}
            pending={change}
            close={() => setOpen(false)}
            apply={(next) => {
              onChange(next)
              setOpen(false)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

interface FieldsProps {
  target: string
  origin: string
  saved: boolean
  changed: boolean
  pending: LoginChange | null
  close: () => void
  apply: (next: LoginChange | null) => void
}
function LoginFields({ target, origin, saved, changed, pending, close, apply }: FieldsProps) {
  const [username, setUsername] = useState(changed ? '' : (pending?.username ?? ''))
  const [password, setPassword] = useState(changed ? '' : (pending?.password ?? ''))
  const [reveal, setReveal] = useState(false)
  const replacing = saved && !pending?.remove && !changed
  const canApply = !!origin && !!username.trim() && !!password
  return (
    <form
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault()
        if (canApply) apply({ target, username: username.trim(), password, remove: false })
      }}
    >
      <div className="login-target">
        <KeyRound />
        <strong>{origin || '请先填写有效的目标网址'}</strong>
      </div>
      {changed && (
        <p className="login-warning" role="alert">
          网站已改变，请重新填写或移除原账号。
        </p>
      )}
      {origin.startsWith('http:') && <p className="login-warning">HTTP 连接未加密，请仅在可信测试环境使用。</p>}
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="site-username">账号</FieldLabel>
          <Input
            id="site-username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="off"
            disabled={!origin}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={replacing ? '已保存，替换时请重新输入' : '用户名、邮箱或手机号'}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="site-password">密码</FieldLabel>
          <div className="login-password">
            <Input
              id="site-password"
              type={reveal ? 'text' : 'password'}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="new-password"
              disabled={!origin}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={replacing ? '已保存，替换时请重新输入' : '输入测试账号的密码'}
            />
            <IconButton
              icon={reveal ? EyeOff : Eye}
              label={reveal ? '隐藏密码' : '显示密码'}
              disabled={!password}
              onClick={() => setReveal(!reveal)}
            />
          </div>
        </Field>
      </FieldGroup>
      <p className="login-note">
        保存用例时写入本机钥匙串，仅此用例使用。登录过程不录屏。登录后的页面可能出现在报告和模型截图中。
      </p>
      <div className="login-actions">
        {pending?.remove || (changed && pending && !saved) ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => apply(null)}>
            {pending.remove ? '撤销移除' : '清除账号'}
          </Button>
        ) : (
          (saved || pending) && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-destructive"
              onClick={() => apply(saved ? { target: '', username: '', password: '', remove: true } : null)}
            >
              移除账号
            </Button>
          )
        )}
        <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={close}>
          取消
        </Button>
        <Button type="submit" size="sm" disabled={!canApply}>
          {replacing ? '替换账号' : '应用'}
        </Button>
      </div>
    </form>
  )
}
