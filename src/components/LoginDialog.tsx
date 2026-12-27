import { desktop } from '@/desktop'
import type { Props } from './LoginEditor'
import LoginFields from './LoginFields'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog'
export default function LoginDialog({
  url,
  target,
  savedURL,
  changed,
  change,
  onChange,
  setOpen,
}: Omit<Props, 'disabled'> & { target: string; changed: boolean; setOpen: (v: boolean) => void }) {
  return (
    <Dialog open onOpenChange={setOpen}>
      {' '}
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
        {desktop && (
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
