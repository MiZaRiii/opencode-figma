import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs'
import { randomBytes, createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

// Исходники лежат в синхронизируемой папке. Сборка, ключ и npm остаются на этом ПК.
const src = dirname(fileURLToPath(import.meta.url))
const home = join(process.env.LOCALAPPDATA, 'OpenCodeFigma')
const plugin = join(home, 'plugin')
const startup = join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs/Startup/OpenCodeFigma.vbs')
const mode = process.argv[2] || '--build'
const endpoint = 'http://127.0.0.1:41973'
const read = name => readFileSync(join(src, name), 'utf8')
const local = name => join(home, name)
const keyPath = local('local.key')
const key = existsSync(keyPath) ? readFileSync(keyPath, 'utf8') : randomBytes(32).toString('hex')
const cli = process.execPath
const bridge = local('bridge.mjs')
const healthy = () => fetch(endpoint + '/health', { signal: AbortSignal.timeout(1200) })
  .then(r => r.json()).then(x => x.app === 'OpenCodeFigma').catch(() => false)

async function stop() {
  if (!await healthy()) return
  const r = await fetch(endpoint + '/stop', { method: 'POST', headers: { authorization: `Bearer ${key}` } })
  if (!r.ok) throw Error('Не удалось остановить старый экземпляр моста')
  for (let i = 0; i < 20 && await healthy(); i++) await delay(100)
}

function installDependencies() {
  mkdirSync(home, { recursive: true })
  const fingerprint = createHash('sha256').update(read('package-lock.json')).digest('hex')
  if (existsSync(local('node_modules/ws/package.json')) && existsSync(local('node_modules/@opencode/client/package.json')) &&
      existsSync(local('deps.sha')) && readFileSync(local('deps.sha'), 'utf8') === fingerprint) return
  for (const file of ['package.json', 'package-lock.json']) copyFileSync(join(src, file), local(file))
  execFileSync('cmd.exe', ['/d','/c','npm.cmd ci --omit=dev --no-fund --no-audit --ignore-scripts'], { cwd: home, stdio: 'inherit' })
  writeFileSync(local('deps.sha'), fingerprint)
}

function build() {
  const ui = read('ui.html')
  if (ui.split('<!--BRIDGE-->').length !== 2) throw Error('Не найден маркер моста')
  const channel = randomBytes(18).toString('hex')
  const transport = read('transport.js').replace('__LOCAL_KEY__', key).replace('__CHANNEL__', channel)
  const main = read('canvas.js') + '\n;\n' + read('main.js').replace('__CHANNEL__', channel)
  new Function(main)
  new Function(transport)
  JSON.parse(read('canvas-tools.json'))
  mkdirSync(plugin, { recursive: true })
  if (!existsSync(keyPath)) writeFileSync(keyPath, key, { flag: 'wx', mode: 0o600 })
  for (const file of ['bridge.mjs', 'opencode.mjs', 'mcp.mjs', 'canvas-tools.json', 'actions.ps1']) {
    copyFileSync(join(src, file), local(file))
  }
  writeFileSync(local('project.json'), JSON.stringify({ directory: src }))
  writeFileSync(join(plugin, 'code.js'), main)
  writeFileSync(join(plugin, 'ui.html'), ui.replace('<!--BRIDGE-->', () => `<script>${transport}</script>`))
  copyFileSync(join(src, 'manifest.template.json'), join(plugin, 'manifest.json'))
  console.log('Figma → Plugins → Development → Import plugin from manifest…')
  console.log(join(plugin, 'manifest.json'))
}

async function start() {
  if (await healthy()) return
  const p = spawn(cli, [bridge], { windowsHide: true, cwd: home, detached: true, stdio: 'ignore' })
  p.unref()
  for (let i = 0; i < 50; i++) {
    if (await healthy()) return
    await delay(150)
  }
  throw Error(`Мост не запустился. Диагностика: node "${bridge}"`)
}

if (mode === '--launch' && existsSync(bridge)) {
  await start()
} else if (mode === '--stop' || mode === '--disable') {
  if (mode === '--disable') rmSync(startup, { force: true })
  await stop()
} else {
  if (Number(process.versions.node.split('.')[0]) < 22) throw Error('Установи Node.js 22.15 или новее')
  if (mode === '--install' || mode === '--start') await stop()
  installDependencies()
  if (mode !== '--deps') build()
  if (mode === '--install' || mode === '--start' || mode === '--launch') {
    await start()
    console.log('Мост запущен на этом ПК.')
  }
  if (mode === '--install') {
    mkdirSync(dirname(startup), { recursive: true })
    const launch = `CreateObject("WScript.Shell").Run """${cli}"" ""${bridge}""", 0, False\r\n`
    writeFileSync(startup, '\uFEFF' + launch, 'utf16le')
    spawn('explorer.exe', [plugin], { detached: true, stdio: 'ignore' }).unref()
  }
}
