import { defineConfig } from 'mygo-cli'
import { devPort } from './scripts/dev-server.ts'
import { appDisplayName, appName } from './src/brand.ts'

export default defineConfig(({ command }) => ({
  name: appName,
  // Keep existing macOS preferences and permissions across the rename.
  identifier: 'com.example.apptest',
  // AppKit and WebKit read the bundle language before the Go window opens.
  // Keep the executable and bundle paths stable for the CLI and installer.
  macos: {
    dmgTitle: appDisplayName,
    infoPlist: {
      CFBundleName: command === 'dev' ? appDisplayName + '（开发版）' : appDisplayName,
      CFBundleDisplayName: command === 'dev' ? appDisplayName + '（开发版）' : appDisplayName,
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
}))
