# AGENTS.md

## 项目结构

- 使用 React 19、TypeScript 和 Tailwind CSS 4。`src/main.tsx` 挂载 `src/App.tsx`。`@/` 对应 `src/`，路径配置需同步到 Vite 和 TypeScript。
- 样式从 `src/styles/index.css` 引入。示例首页的样式集中在 `src/styles/starter.css`，图标位于 `public/`。修改页面时检查窄屏、深浅主题和键盘焦点。
- 公开变量由 `src/config.ts` 读取，类型放在 `src/vite-env.d.ts`。新增变量时同步 `.env` 和 README。`scripts/dev-server.ts` 用 Vite 的 `loadEnv` 解析端口，禁止把私密值放进 `VITE_*`。
- 使用函数组件与 Hooks。`src/starter.ts` 维护首页的技术栈、常用命令和剪贴板降级处理。变更脚本时同步命令列表。
- `components.json` 使用 `base-nova`。先查 `src/components/ui/`，通过 `pnpm exec shadcn` 管理组件，保留 Base UI 的键盘行为与 `render` 组合方式。
- Go 应用源码与测试放在 `backend/`，服务在 `backend/main.go` 注册。修改绑定后运行 `pnpm generate` 并保留更新后的 `src/mygo.ts`，禁止手改生成文件。`mygo-cli`、`mygo-runtime` 和 `github.com/egoist/mygo` 保持同一版本。
- `src/desktop.ts` 用 `isMyGo()` 识别运行环境。原生窗口使用 Go 服务，普通浏览器仍应支持本地预览。应用标识和前端命令位于 `mygo.config.ts`。
- `scripts/mygo.mjs` 调用项目内的 MyGo。Git 仓库首次提交前，脚本仅为当前进程跳过 Go 版本信息写入，保留显式指定的 `-buildvcs` 选项。

## 开发与检查

- 使用 Node.js 24+、pnpm 10.26+ 和 Go 1.27.3+。用 `pnpm install --frozen-lockfile` 验证安装。改依赖时同步维护 `pnpm-lock.yaml`。
- `pnpm dev` 启动桌面应用，`pnpm dev:web` 只启动浏览器预览。提交前运行 `pnpm typecheck`、`pnpm lint` 和 `pnpm build:web`。
- 原生改动另跑 `go test ./...` 与 `pnpm build`。检查窗口内计数、刷新和重置。忽略 `.mygo/` 与 `build/`。
- `tsc` 来自 `typescript7`，`typescript` 别名为使用旧 API 的工具提供 TypeScript 6。升级时检查两者兼容性。
- Lefthook 由当前项目的 `prepare` 安装。提交前仅格式化暂存文件并运行 Oxlint，提交信息由 commitlint 校验。不要将所有依赖的构建脚本统一放行。

## 官方技能

以下技能保留上游原文和配套文件，许可证见 [licenses](.agents/licenses/)。仅在需要迁移时使用迁移指南。

| 技能 | 用途 | 官方来源 |
| --- | --- | --- |
| [guide](.agents/skills/guide/SKILL.md) | 安装、导入和按需打包 es-toolkit | [es-toolkit](https://github.com/toss/es-toolkit/tree/bc7eb4fb5ed9cf22b2daa6c8817686c64da62e1a/es-toolkit-plugin/skills/guide) |
| [recommend](.agents/skills/recommend/SKILL.md) | 为常见任务选择工具函数 | [es-toolkit](https://github.com/toss/es-toolkit/tree/bc7eb4fb5ed9cf22b2daa6c8817686c64da62e1a/es-toolkit-plugin/skills/recommend) |
| [migrate](.agents/skills/migrate/SKILL.md) | 从 Lodash 迁移到 es-toolkit | [es-toolkit](https://github.com/toss/es-toolkit/tree/bc7eb4fb5ed9cf22b2daa6c8817686c64da62e1a/es-toolkit-plugin/skills/migrate) |
| [migrate-oxfmt](.agents/skills/migrate-oxfmt/SKILL.md) | 从 Prettier 或 Biome 迁移到 Oxfmt | [Oxc](https://github.com/oxc-project/oxc/tree/8d777f0011cd1aa3c8aefc09c4b0bda6a3d86adc/.agents/skills/migrate-oxfmt) |
| [migrate-oxlint](.agents/skills/migrate-oxlint/SKILL.md) | 从 ESLint 迁移到 Oxlint | [Oxc](https://github.com/oxc-project/oxc/tree/8d777f0011cd1aa3c8aefc09c4b0bda6a3d86adc/.agents/skills/migrate-oxlint) |
| [committing-with-commitlint](.agents/skills/committing-with-commitlint/SKILL.md) | 按项目规则编写和校验提交信息 | [commitlint](https://github.com/conventional-changelog/commitlint/tree/ae1fb1b0eab1715c0a9536007099db2b423a4541/skills/committing-with-commitlint) |
| [dotenv](.agents/skills/dotenv/SKILL.md) | Node.js 脚本中的环境变量解析 | [dotenv 17.4.2 · skills/dotenv](https://www.npmjs.com/package/dotenv/v/17.4.2) |
| [shadcn](.agents/skills/shadcn/SKILL.md) | 管理 shadcn/ui 组件、样式和注册表 | [shadcn/ui](https://github.com/shadcn-ui/ui/tree/7d685c2bd1f478c9227ccf762c5724d98d15bbcd/skills/shadcn) |
| [migrate-radix-to-base](.agents/skills/migrate-radix-to-base/SKILL.md) | 把已有的 Radix 组件迁移到 Base UI | [shadcn/ui](https://github.com/shadcn-ui/ui/tree/7d685c2bd1f478c9227ccf762c5724d98d15bbcd/skills/migrate-radix-to-base) |
| [cva-best-practices](.agents/skills/cva-best-practices/SKILL.md) | 设计组件变体与类型，当前使用 class-variance-authority 0.x | [cva](https://github.com/joe-bell/cva/tree/f35075ef0fbe0b37cc518c1d4f5bd7d7082f427e/skills/cva-best-practices) |
| [cva-migrate](.agents/skills/cva-migrate/SKILL.md) | 在指定目标版本后迁移组件变体 API | [cva](https://github.com/joe-bell/cva/tree/f35075ef0fbe0b37cc518c1d4f5bd7d7082f427e/skills/cva-migrate) |
| [mygo-skills](.agents/skills/mygo-skills/SKILL.md) | 按已安装的 MyGo CLI 版本查阅窗口、服务与调试指南 | [MyGo CLI 1.0.0-beta.16](https://github.com/egoist/mygo/tree/v1.0.0-beta.16/cmd/mygo/template/shared/.agents/skills/mygo-skills) |
