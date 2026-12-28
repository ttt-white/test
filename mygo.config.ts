import { defineConfig } from 'mygo-cli'
import { join } from 'node:path'
import project from './package.json' with { type: 'json' }
import { devPort } from './scripts/dev-server.ts'
import { identifier, updates } from './scripts/distribution.ts'
import { hasMacIdentity, macIdentity } from './scripts/macos-signing.ts'
import { appName, guideTitle } from './src/brand.ts'

const stage = process.env.MYGO_DESKTOP_STAGE

export default defineConfig({
  name: appName,
  main: './backend',
  ...(stage && {
    resources: [join(stage, 'runner'), join(stage, guideTitle + '.html')],
    updates: {
      ...updates,
      ...(process.env.MYGO_UPDATE_KEY_FILE && { privateKey: process.env.MYGO_UPDATE_KEY_FILE }),
    },
  }),
  i18n: { source: 'zh-Hans' },
  // Keep existing macOS preferences and permissions across the rename.
  identifier,
  // AppKit and WebKit read the bundle language before the Go window opens.
  macos: {
    signingIdentity: hasMacIdentity() ? macIdentity : '-',
    dmgTitle: appName,
    infoPlist: {
      CFBundleName: appName,
      CFBundleDisplayName: appName,
      CFBundleDevelopmentRegion: 'zh-Hans',
      CFBundleLocalizations: ['zh-Hans'],
    },
  },
  version: project.version,
  devUrl: `http://localhost:${devPort('development')}`,
  devCommand: 'pnpm dev:web',
  buildCommand: 'pnpm build:web',
  frontendDist: 'dist',
  bindings: 'src/mygo.ts',
  out: 'build',
})
