import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { desktop,previewMessage } from '@/desktop'
import { Button } from './ui/button'
export default function WorkbenchHelp({missing,envMessage,apiOnly,openRuntime,busy,close,smoke,models}:{missing:boolean;envMessage:string;apiOnly:boolean;openRuntime:()=>void;busy:boolean;close:()=>void;smoke:()=>void;models:()=>void}){
 return (        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              close()
              
            }
          }}
        >
          <DialogContent className="guide-dialog">
            <DialogHeader>
              <DialogTitle>{missing ? '先连接一个模型' : '使用工作台'}</DialogTitle>
              <DialogDescription>
                {missing ? envMessage : '选择或新建用例，每行填写一个操作，最后用一句话描述预期结果。'}
              </DialogDescription>
            </DialogHeader>
            <div className="guide-text">
              <p>
                在「模型配置」添加供应商，或将 <code>.env.example</code> 复制为 <code>.env.local</code>{' '}
                并填入密钥。运行时，页面截图与指令会发送给选定的模型，可能产生费用。
              </p>
              <p>
                点击项目组名称展开或收起。组名右侧的加号可新建子组，更多菜单可增加父级、改名和移动。勾选项目组可选择全部下级用例。
              </p>
              <p>
                需要登录时，将网址指向登录页，在「网站账号」填写测试账号和密码。保存用例后，两者存入本机钥匙串。
                工作台会先提交一次同站点登录表单。请从登录后的页面编写步骤，不要把密码写进脚本或指令。
              </p>
              <p>
                未勾选时运行当前用例。勾选多条后，ego lite 默认最多并行 4 条，Chromium
                默认顺序执行。在顶部工具栏输入正整数设置并行数，填 1 顺序执行，两种浏览器分别记住设置。并行 AI
                测试可能同时消耗多份模型额度。
              </p>
              <p>
                默认打开独立浏览器窗口，无头模式使用 1920 × 1080。ego lite
                为每条并行用例创建独立空间，空出的空间会继续执行下一条。日志里的空间编号与 ego lite 中的名称对应。
                同一站点仍可能共享登录状态和数据，请避免同时修改同一条记录。
              </p>
              <p>
                AI 操作执行后可载入生成的 Playwright 脚本。脚本只在你切换模式并点击运行后执行，请先检查内容。浏览器自检与纯
                Playwright 脚本无需模型密钥。
              </p>
              <p>
                切到 YAML 可把中文操作转成任务，或导入本机 .yaml / .yml 文件。AI
                操作与断言使用当前模型。测试报告中可以查看原版回放和连续录屏。
              </p>
              <p>
                勾选用例后可保存为测试套件。通过「环境管理」添加站点映射，在运行前核对实际网址。通过「失败诊断」定位新增失败并按原环境重跑。
              </p>
              {apiOnly && (
                <p>
                  「调用动线」按端到端用例生成，补齐参数并核对请求后可按顺序运行。「独立接口」可新建请求或导入 OpenAPI、Swagger
                  JSON。单次调试不写入历史，自动化运行会生成脱敏报告。
                </p>
              )}
              <p>⌘ K 打开全局搜索，⌘ F 筛选用例列表。空格分隔多个搜索词，选择历史结果可定位对应步骤。</p>
              <p>
                任务中心可分别停止批次，关闭窗口后测试继续。在运行设置中配置全局并行数与录屏策略，在 Agent
                接入中配置项目权限。Agent 提交的草稿需要审核后才入库。
              </p>
              {!desktop && <p>{previewMessage}</p>}
            </div>
            <div className="guide-actions"><Button variant="outline" onClick={openRuntime}>运行环境</Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  
                  close()
                  smoke()
                }}
              >
                浏览器自检
              </Button>
              <Button
                onClick={() => {
                  
                  close()
                  models()
                }}
              >
                配置模型
              </Button>
            </div>
          </DialogContent>
        </Dialog>)
}
