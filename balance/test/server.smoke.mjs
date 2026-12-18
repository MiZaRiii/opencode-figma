// Проверка серверной части Balance в OpenCode CLI 2.6.x (Rune) с чистым временным профилем.
// Запуск: node balance/test/server.smoke.mjs <путь-к-opencode-cli.exe> [--keep]
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const binary = process.argv.slice(2).find(a => !a.startsWith('--'))
if (!binary) {
  console.log('SKIP: укажите путь к opencode-cli.exe: node balance/test/server.smoke.mjs <exe>')
  process.exit(0)
}
const cli = resolve(binary)
const keep = process.argv.includes('--keep')
const root = resolve(import.meta.dirname, '..')
const lab = mkdtempSync(join(tmpdir(), 'balance-server-'))
const plugin = join(lab, 'config', 'opencode', 'local', 'balance')
const work = join(lab, 'work')
for (const dir of [plugin, work, join(lab, 'config', 'opencode'), join(lab, 'roaming'), join(lab, 'local'), join(lab, 'state'), join(lab, 'data'), join(lab, 'cache')]) {
  mkdirSync(dir, { recursive: true })
}
cpSync(join(root, 'src'), join(plugin, 'src'), { recursive: true })
cpSync(join(root, 'gui'), join(plugin, 'gui'), { recursive: true, filter: src => !src.endsWith('tsconfig.json') })
cpSync(join(root, 'package.json'), join(plugin, 'package.json'))
writeFileSync(join(lab, 'config', 'opencode', 'opencode.json'), JSON.stringify({
  $schema: 'https://opencode.ai/config.json', plugins: ['./local/balance'],
}, null, 2))

// Чистое окружение без реальных ключей и без CODEX_HOME рабочего профиля.
const env = {
  ...process.env,
  HOME: lab, USERPROFILE: lab, APPDATA: join(lab, 'roaming'), LOCALAPPDATA: join(lab, 'local'),
  XDG_CONFIG_HOME: join(lab, 'config'), XDG_STATE_HOME: join(lab, 'state'),
  XDG_DATA_HOME: join(lab, 'data'), XDG_CACHE_HOME: join(lab, 'cache'),
  OPENCODE_CONFIG_DIR: join(lab, 'config', 'opencode'), OPENCODE_DISABLE_AUTOUPDATE: '1',
}
for (const key of Object.keys(env)) {
  if (/^(CODEX_HOME|OPENAI_|DEEPSEEK_|ANTHROPIC_|AZURE_|GOOGLE_|GEMINI_|OPENCODE_(CONFIG|SERVER|BROWSER))/i.test(key)) delete env[key]
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
const port = await new Promise((ok, fail) => {
  const s = createServer()
  s.once('error', fail)
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)) })
})
const logPath = join(lab, 'server.log')
const log = openSync(logPath, 'w')
const child = spawn(cli, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: work, env, stdio: ['ignore', log, log] })
const base = `http://127.0.0.1:${port}`
const kill = () => {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
    else child.kill('SIGKILL')
  } catch {}
}

try {
  let password = ''
  for (let i = 0; i < 60 && !password; i++) {
    const m = /server password (\S+)/.exec(readFileSync(logPath, 'utf8'))
    if (m) password = m[1]
    else await sleep(300)
  }
  assert.ok(password, 'сервер не сообщил пароль')
  const auth = { authorization: 'Basic ' + Buffer.from('opencode:' + password).toString('base64') }

  let up = false
  for (let i = 0; i < 40 && !up; i++) {
    try { up = (await fetch(base + '/api/info', { headers: auth })).ok } catch {}
    if (!up) await sleep(300)
  }
  assert.ok(up, 'сервер не поднялся')

  let res, body = ''
  for (let i = 0; i < 40; i++) {
    res = await fetch(base + '/api/rpc/balance/get', {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ input: { fresh: false } }),
    })
    body = await res.text()
    if (res.status !== 400 || !body.includes('unavailable')) break
    await sleep(700)
  }
  assert.equal(res.status, 200, body)
  const output = JSON.parse(body).output
  assert.ok(output && typeof output.updatedAt === 'number', 'нет updatedAt')
  assert.equal(typeof output.rateText, 'string')
  assert.equal(typeof output.error, 'string')
  assert.deepEqual(output.accounts, [], 'в чистом профиле не должно быть аккаунтов')
  assert.equal(output.api, null)
  assert.equal(output.activeAccountId, null)

  const denied = await fetch(base + '/api/rpc/balance/activateAccount', {
    method: 'POST', headers: { 'content-type': 'application/json', ...auth },
    body: JSON.stringify({ input: { accountId: 'nonexistent' } }),
  })
  const error = await denied.json()
  assert.equal(denied.status, 400)
  assert.equal(error.type, 'unavailable')

  console.log('Server smoke: balance/get и activateAccount отвечают по схеме, аккаунтов в чистом профиле нет')
} finally {
  kill()
  await sleep(500)
  if (!keep) rmSync(lab, { recursive: true, force: true, maxRetries: 3 })
  else console.log('lab:', lab)
}
