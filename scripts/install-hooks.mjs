import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'

// Never install into a parent repository when this project has no Git metadata.
const skip = process.env.CI || ['0', 'false'].includes(process.env.LEFTHOOK)
if (!skip && existsSync('.git') && existsSync('node_modules/lefthook')) {
  execSync('lefthook install', { stdio: 'inherit' })
}
