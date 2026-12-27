import { defineConfig } from 'mygo-cli'
import { devPort } from './scripts/dev-server.ts'
import { appName, guideTitle } from './src/brand.ts'
import { join } from 'node:path'

const windowsStage = process.env.MYGO_WINDOWS_STAGE

export default defineConfig({
  name: appName,
  main: './backend',
  ...(windowsStage && {
    resources: [join(windowsStage, 'runner'), join(windowsStage, guideTitle + '.html')],
  }),
  i18n: { source: 'zh-Hans' },
  // Keep existing macOS preferences and permissions across the rename.
  identifier: 'com.example.apptest',
  // AppKit and WebKit read the bundle language before the Go window opens.
  macos: {
    dmgTitle: appName,
    infoPlist: {
      CFBundleName: appName,
      CFBundleDisplayName: appName,
      CFBundleDevelopmentRegion: 'zh-Hans',
      CFBundleLocalizations: ['zh-Hans'],
    },
  },
  version: '0.1.0',
  devUrl: `http://localhost:${devPort('development')}`,
  devCommand: 'pnpm dev:web',
  buildCommand: 'pnpm build:web',
  frontendDist: 'dist',
  bindings: 'src/mygo.ts',
  out: 'build',
})
