import assert from 'node:assert/strict'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { identifier, updates } from './distribution.ts'

export const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const publicKey = createPublicKey({
  key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(updates.publicKey, 'base64').toString('base64url') },
  format: 'jwk',
})

// Bind the digest to this app, platform and exact version just as MyGo does.
export function verifyUpdateFile(output, file, { target, version, kind = 'archive', from = '' }) {
  assert.equal(file.size, statSync(output).size)
  const statement = [
    'mygo-update-file-2',
    'app ' + identifier,
    'kind ' + kind,
    'target ' + target,
    'version ' + version,
    'from ' + from,
    'sha256 ' + hash(output),
    '',
  ].join('\n')
  assert(verify(null, Buffer.from(statement), publicKey, Buffer.from(file.signature2, 'base64')), '更新签名校验失败 ' + output)
}
