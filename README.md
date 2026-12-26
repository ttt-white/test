# test

MyGo 桌面应用，界面沿用 React、Vite 和 shadcn/ui。点击计数会从 React 调用 Go，在应用进程运行期间刷新窗口可保留计数。

## 启动

使用 Node.js 24+ 和 pnpm 10.26+。桌面开发还需 Go 1.27.3+ 与系统 WebView。Windows 10 需安装 WebView2，Linux 需 GTK 4.14+ 和 WebKitGTK 6.0。参见 [MyGo 快速开始](https://mygo.run/zh/docs/getting-started)。本项目已通过 `mygo.config.ts` 将前端命令设为 pnpm。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev`（等同于 `pnpm dev:desktop`）启动 MyGo 窗口和 Vite。只调试界面时运行 `pnpm dev:web`，此时浏览器使用本地计数器，无需 Go。遇到原生环境问题可先运行 `pnpm exec mygo doctor`。iOS 和 Android 开发命令为 `pnpm dev:ios` 和 `pnpm dev:android`，需另装对应平台工具链。

## Go 与前端

1. 在 `main.go` 为服务编写导出方法，通过 `mygo.Bind` 注册服务。示例服务为 `Counter`。
2. 运行 `pnpm generate` 更新 `src/mygo.ts`，在 `src/desktop.ts` 调用生成的客户端。使用 `go test ./...` 检查服务。
3. `pnpm build`（等同于 `pnpm build:desktop`）构建当前平台应用到 `build/`。分发前在 `mygo.config.ts` 设置唯一的 `identifier` 和版本，替换 `resources/icon.png` 并配置目标平台签名。

## UI 组件

`components.json` 选用 `base-nova`。现有按钮在 `src/components/ui/button.tsx`，用 `pnpm exec shadcn add input` 添加新组件。用 `@/lib/utils` 的 `cn` 合并样式。

## 环境变量

`.env` 提供公共默认值。将本地覆盖值写到 `.env.local`，修改后重启开发进程。`VITE_*` 会进入前端产物，不能保存密钥。

| 变量                | 默认值  | 作用                                                   |
| ------------------- | ------- | ------------------------------------------------------ |
| `VITE_APP_TITLE`    | 项目名  | 页头、浏览器标题和桌面窗口标题，留空时回退到 `Starter` |
| `VITE_APP_PORT`     | `3000`  | Vite 开发端口，取值 1–65535，占用时会报错              |
| `VITE_API_BASE_URL` | `/api`  | `src/config.ts` 暴露的 API 地址，示例页不会主动发请求  |
| `VITE_ENABLE_DEBUG` | `false` | 设置为 `true` 后在页底显示当前模式和 API 地址          |

## 验证与替换首页

```sh
pnpm typecheck
pnpm lint
pnpm build:web
pnpm preview
```

`pnpm build:web` 生成 `dist/`，`pnpm preview` 预览该目录。编辑 `src/App.tsx` 替换首页，可一并移除 `src/starter.ts`、`src/styles/starter.css` 及其导入和不再使用的 `public/` 图标。保留 `src/styles/index.css` 中的 Tailwind 入口。

## 协作

安装时仅在当前目录有 `.git` 且已安装开发依赖时启用 Lefthook。若先安装依赖后运行 `git init`，再次运行 `pnpm install` 或 `pnpm run prepare` 即可。CI 和 `LEFTHOOK=0` 跳过钩子安装。暂存变更后可用 `pnpm commit` 交互式提交。

开发约定和内置技能见 [AGENTS.md](AGENTS.md)。
