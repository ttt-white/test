import { defineConfig } from 'mygo-cli'
import { devPort } from './scripts/dev-server.ts'
import { appName } from './src/brand.ts'

export default defineConfig({
  name: appName,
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
