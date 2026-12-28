import {
  Activity,
  AppWindow,
  Boxes,
  Braces,
  Bug,
  Cable,
  ChartNoAxesCombined,
  ClipboardList,
  Cpu,
  FilePenLine,
  History,
  Layers,
  Network,
  PackageCheck,
  Settings2,
  Sparkles,
} from 'lucide-react'
export const sections = [
  {
    name: '测试开发',
    items: [
      { label: '提示词试跑', icon: Sparkles, id: 'trial' },
      { label: '本机应用', icon: AppWindow, id: 'computer' },
      { label: '端到端测试', icon: ClipboardList, id: 'cases' },
      { label: '接口测试', icon: Braces, id: 'api' },
      { label: '测试套件', icon: Layers, id: 'suites' },
      { label: '用例草稿', icon: FilePenLine, id: 'drafts' },
    ],
  },
  {
    name: '测试执行',
    items: [
      { label: '任务中心', icon: Activity, id: 'tasks' },
      { label: '运行历史', icon: History, id: 'history' },
    ],
  },
  {
    name: '质量分析',
    items: [
      { label: '质量概览', icon: ChartNoAxesCombined, id: 'quality' },
      { label: '失败诊断', icon: Bug, id: 'analysis' },
      { label: '稳定性', icon: ChartNoAxesCombined, id: 'flaky' },
      { label: 'AI 用量', icon: Cpu, id: 'usage' },
    ],
  },
  {
    name: '配置管理',
    items: [
      { label: '环境管理', icon: Network, id: 'environments' },
      { label: '运行设置', icon: Settings2, id: 'settings' },
      { label: '运行环境', icon: PackageCheck, id: 'runtime' },
      { label: '模型配置', icon: Boxes, id: 'models' },
      { label: 'Agent 接入', icon: Cable, id: 'agent' },
    ],
  },
] as const
export type Tab = (typeof sections)[number]['items'][number]['id']
export const tabLabels = new Map<Tab, string>()
for (const group of sections) for (const tab of group.items) tabLabels.set(tab.id, tab.label)
