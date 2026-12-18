// Create a signed MiZaRi update manifest for one Windows x64 archive.
// Signing uses Node's built-in Ed25519 (PKCS#8 wrapped from the 32-byte seed).
import { createHash, createPrivateKey, sign } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'

const args = {}
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i]
  if (!key.startsWith('--')) throw Error(`Unexpected argument: ${key}`)
  const value = process.argv[i + 1]
  if (value === undefined || value.startsWith('--')) throw Error(`Missing value for ${key}`)
  args[key.slice(2)] = value
  i++
}
const required = ['version', 'sequence', 'repo', 'tag', 'name', 'path', 'out']
for (const key of required) if (!args[key]) throw Error(`Missing --${key}`)
const keyBase64 = args['key-file']
  ? JSON.parse(readFileSync(args['key-file'], 'utf8')).privateKey
  : process.env.MIZARI_UPDATE_SIGNING_KEY
if (!keyBase64) throw Error('MIZARI_UPDATE_SIGNING_KEY (base64 Ed25519 64-byte key) is required')
const privateKeyBytes = Buffer.from(keyBase64, 'base64')
if (privateKeyBytes.length !== 64) throw Error(`Expected 64-byte Ed25519 key, got ${privateKeyBytes.length}`)
const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), privateKeyBytes.subarray(0, 32)])
const privateKey = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' })

const version = args.version
const sequence = Number(args.sequence)
if (!Number.isInteger(sequence) || sequence < 0) throw Error('--sequence must be a non-negative integer')
const channel = 'stable'
const app = 'mizari'
const artifact = 'desktop'
const targetKey = 'windows-x64-zst'
const archive = readFileSync(args.path)
const size = statSync(args.path).size
const sha256 = createHash('sha256').update(archive).digest('hex')
const url = args['base-url']
  ? `${args['base-url'].replace(/\/$/, '')}/${encodeURIComponent(args.name)}`
  : `https://github.com/${args.repo}/releases/download/${encodeURIComponent(args.tag)}/${encodeURIComponent(args.name)}`
const message = Buffer.from([
  'rune-update-v1', 'target', app, artifact, channel, String(sequence), version, targetKey, String(size), `sha256:${sha256}`, '',
].join('\0'))
const signature = sign(null, message, privateKey).toString('base64')
const manifest = {
  schema: 1,
  app,
  artifact,
  channel,
  sequence,
  release: {
    version,
    notes: `https://github.com/${args.repo}/releases/tag/${encodeURIComponent(args.tag)}`,
    required: false,
    rollout_percent: 100,
    targets: { [targetKey]: { url, size, sha256, signature } },
  },
}
writeFileSync(args.out, JSON.stringify(manifest, null, 2) + '\n')
console.log(JSON.stringify({ out: args.out, version, sequence, sha256, size, url }))
