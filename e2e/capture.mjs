import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright'
import { recordActions } from './manual-recorder.mjs'

const input = createInterface({ input: process.stdin })
const read = input[Symbol.asyncIterator]()
const { url } = JSON.parse((await read.next()).value)
const finish = read.next()
const stable = process.platform === 'darwin' && existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
const browser = await chromium.launch({ headless: false, ...(stable ? { channel: 'chrome' } : {}) })
try {
  const context = await browser.newContext({ acceptDownloads: false, viewport: null })
  const page = await context.newPage()
  const script = await recordActions(page, new URL(url).origin)
  const done = Promise.race([
    finish,
    new Promise((resolve) => page.once('close', resolve)),
    new Promise((resolve) => browser.once('disconnected', resolve)),
  ])
  await Promise.race([page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 }), done])
  await done
  process.stdout.write(JSON.stringify({ script: script() }))
} finally {
  input.close()
  process.stdin.unref()
  await browser.close()
}
