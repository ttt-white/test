import { defineConfig } from 'mygo-cli'
import { devPort } from './scripts/dev-server.ts'

const name = 'test'

export default defineConfig({
  name,
  identifier: `com.example.app${name.replaceAll('-', '')}`,
  version: '0.1.0',
  devUrl: `http://localhost:${devPort('development')}`,
  devCommand: 'pnpm dev:web',
  buildCommand: 'pnpm build:web',
  frontendDist: 'dist',
  bindings: 'src/mygo.ts',
  out: 'build',
})
