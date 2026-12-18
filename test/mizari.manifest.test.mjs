import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const script = resolve(import.meta.dirname, '../desktop/release/make-manifest.mjs')

function signingKey() {
  const pair = generateKeyPairSync('ed25519')
  const pkcs8 = pair.privateKey.export({ format: 'der', type: 'pkcs8' })
  const spki = pair.publicKey.export({ format: 'der', type: 'spki' })
  const seed = pkcs8.subarray(pkcs8.length - 32)
  const pub = spki.subarray(spki.length - 32)
  return {
    file: JSON.stringify({ privateKey: Buffer.concat([seed, pub]).toString('base64'), publicKey: pub.toString('base64') }),
    publicKey: pub,
  }
}

test('make-manifest signs the exact archive size and sha256', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mizari-manifest-'))
  try {
    const key = signingKey()
    writeFileSync(join(dir, 'key.json'), key.file)
    writeFileSync(join(dir, 'archive.tar.zst'), 'not-a-real-archive')
    execFileSync(process.execPath, [script,
      '--version', '2.6.3-mizari.7', '--sequence', '42', '--repo', 'MiZaRiii/opencode-figma',
      '--tag', 'v2.6.3-mizari.7', '--name', 'MiZaRi-2.6.3-mizari.7-windows-x64.tar.zst',
      '--path', join(dir, 'archive.tar.zst'), '--out', join(dir, 'update.json'), '--key-file', join(dir, 'key.json'),
    ])
    const manifest = JSON.parse(readFileSync(join(dir, 'update.json'), 'utf8'))
    assert.equal(manifest.schema, 1)
    assert.equal(manifest.app, 'mizari')
    assert.equal(manifest.channel, 'stable')
    assert.equal(manifest.sequence, 42)
    assert.equal(manifest.release.version, '2.6.3-mizari.7')
    assert.equal(manifest.release.rollout_percent, 100)
    const target = manifest.release.targets['windows-x64-zst']
    const body = readFileSync(join(dir, 'archive.tar.zst'))
    assert.equal(target.size, body.length)
    assert.equal(target.sha256, createHash('sha256').update(body).digest('hex'))
    assert.equal(target.url, 'https://github.com/MiZaRiii/opencode-figma/releases/download/v2.6.3-mizari.7/MiZaRi-2.6.3-mizari.7-windows-x64.tar.zst')
    const message = Buffer.from(['rune-update-v1', 'target', 'mizari', 'desktop', 'stable', '42', '2.6.3-mizari.7', 'windows-x64-zst', String(target.size), `sha256:${target.sha256}`, ''].join('\0'))
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key.publicKey])
    const publicKey = createPublicKey({ key: spki, format: 'der', type: 'spki' })
    assert.equal(verify(null, message, publicKey, Buffer.from(target.signature, 'base64')), true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('updater public key in update.rs matches the release signing key', () => {
  const source = readFileSync(resolve(import.meta.dirname, '../desktop/mizari/update.rs'), 'utf8')
  const match = /const UPDATE_PUBLIC_KEY: \[u8; 32\] = \[([\s\S]*?)\];/.exec(source)
  assert.ok(match)
  const key = Buffer.from(match[1].split(',').map(x => x.trim()).filter(Boolean).map(Number))
  assert.equal(key.length, 32)
  assert.equal(key.toString('base64'), 'dRq5yWt5xP2uTA8x1Zood06NHMMj7JcvOh9aKu45Jwo=')
})
