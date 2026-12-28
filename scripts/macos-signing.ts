import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appName } from '../src/brand.ts'
import { identifier } from './distribution.ts'

// Only the public certificate fingerprint is committed. The private key stays in Keychain.
export const macIdentity = '3172E9B685C7B668A16BB09E1C5FCE233F6BAC9E'
const certificate = 'certificate leaf = H"' + macIdentity.toLowerCase() + '"'
const requirement = 'identifier "' + identifier + '" and ' + certificate

export function matchesMacIdentity(identities: string) {
  return identities.split('\n').some((line) => /^\s*\d+\)\s+([a-f0-9]{40})\s+/i.exec(line)?.[1].toUpperCase() === macIdentity)
}

export function hasMacIdentity() {
  if (process.platform !== 'darwin') return false
  // A self-signed certificate need not be a system trust anchor. -v would hide it.
  const identities = execFileSync('/usr/bin/security', ['find-identity', '-p', 'codesigning'], { encoding: 'utf8' })
  return matchesMacIdentity(identities)
}

export function verifyMacApp(app: string) {
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', '-R=' + requirement, app])
  // Keychain stores the app's own designated requirement. Reject a per-build cdhash even with the right signer.
  const rules = execFileSync('/usr/bin/codesign', ['-d', '-r-', app], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (!rules.split('\n').includes('designated => ' + requirement)) throw Error('应用的钥匙串身份与预期不一致，请检查代码签名规则')
}

export function verifyMacImage(image: string) {
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', '-R=' + certificate, image])
}

// Only extract an archive after verifying its update signature.
export function verifyMacArchive(file: string) {
  const temp = mkdtempSync(join(tmpdir(), 'test-signature-'))
  try {
    execFileSync('/usr/bin/tar', ['-xzf', file, '-C', temp])
    verifyMacApp(join(temp, appName + '.app'))
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
