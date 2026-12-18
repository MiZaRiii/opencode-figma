// Resolve which MiZaRi release a workflow run should build. Shared by schedule and manual runs.
import { appendFileSync } from 'node:fs'

const repo = process.env.REPO || 'MiZaRiii/opencode-figma'
const token = process.env.GITHUB_TOKEN
const headers = {
  authorization: `Bearer ${token}`,
  accept: 'application/vnd.github+json',
  'user-agent': 'mizari-release-planner',
}
const force = String(process.env.FORCE || '').toLowerCase() === 'true'
const api = async (url, opts = {}) => {
  const res = await fetch(url, { ...opts, headers: { ...headers, ...opts.headers } })
  if (!res.ok) throw Error(`GitHub API ${res.status} ${url}: ${(await res.text()).slice(0, 180)}`)
  return res.json()
}
async function releases() {
  const all = []
  for (let page = 1; page <= 5; page++) {
    const batch = await api(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`)
    all.push(...batch)
    if (batch.length < 100) break
  }
  return all
}
let upstream = (process.env.UPSTREAM_VERSION || '').trim().replace(/^v/, '')
if (!upstream) {
  const feed = await fetch('https://opencode.ai/update/api/latest/desktop/opencode', { headers: { accept: 'application/json' } })
  if (!feed.ok) throw Error(`Upstream feed: HTTP ${feed.status}`)
  upstream = String((await feed.json()).version || '').trim()
}
if (!/^\d+\.\d+\.\d+$/.test(upstream)) throw Error(`Unexpected upstream version: ${upstream}`)

const list = await releases()
const found = []
for (const r of list) {
  if (r.draft) continue
  const m = new RegExp(`^v${upstream.replaceAll('.', '\\.')}-mizari\\.(\\d+)$`).exec(r.tag_name || '')
  if (m) found.push(Number(m[1]))
}
const out = {
  publish: 'false',
  upstream,
  version: '',
  tag: '',
  sequence: String(Number(process.env.RUN_NUMBER || Math.floor(Date.now() / 1000))),
  revision: '',
  reason: '',
}
if (found.length && !force && process.env.FORCE_REVISION !== 'new') {
  out.reason = `already released ${upstream} (revision ${Math.max(...found)}); set force=true to build a new revision`
} else {
  const revision = (found.length ? Math.max(...found) : 0) + 1
  const version = `${upstream}-mizari.${revision}`
  out.publish = 'true'
  out.version = version
  out.tag = `v${version}`
  out.revision = String(revision)
}
const lines = Object.entries(out).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines)
console.log(JSON.stringify(out))
