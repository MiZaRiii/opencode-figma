// Установщик Balance для OpenCode Desktop (Rune) 2.6.x.
// Копирует плагин в <config>/local/balance и добавляет "./local/balance" в opencode.json.
// Использование:
//   node balance/install.mjs              установить
//   node balance/install.mjs --disable    убрать из plugins (файлы остаются)
//   node balance/install.mjs --uninstall  убрать из plugins и удалить локальную копию
// Профиль по умолчанию: OPENCODE_CONFIG_DIR, иначе XDG_CONFIG_HOME/opencode, иначе ~/.config/opencode
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, cpSync, statSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, normalize } from 'node:path'

const args = process.argv.slice(2)
const allowed = new Set(['--disable', '--uninstall'])
if (args.some(a => !allowed.has(a)) || (args.includes('--disable') && args.includes('--uninstall'))) {
  console.error('node balance/install.mjs [--disable | --uninstall]')
  process.exit(2)
}
const mode = args.includes('--uninstall') ? 'uninstall' : args.includes('--disable') ? 'disable' : 'install'
const source = import.meta.dirname
const configDir = process.env.OPENCODE_CONFIG_DIR ||
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode')
const configPath = join(configDir, 'opencode.json')
const jsoncPath = join(configDir, 'opencode.jsonc')
const entry = './local/balance'
const target = join(configDir, 'local', 'balance')

const read = p => readFileSync(p, 'utf8')
const targetOf = p => typeof p === 'string' ? p : Array.isArray(p) ? p[0] : p?.package

function readConfig() {
  const raw = existsSync(configPath) ? read(configPath) : ''
  const config = raw.trim() ? JSON.parse(raw) : { $schema: 'https://opencode.ai/config.json' }
  if (!config || Array.isArray(config) || typeof config !== 'object') {
    throw Error(`opencode.json должен содержать объект: ${configPath}`)
  }
  if (config.plugins !== undefined && !Array.isArray(config.plugins)) {
    throw Error(`Поле plugins в opencode.json должно быть массивом: ${configPath}`)
  }
  return { raw, config, plugins: config.plugins || [] }
}

function writeConfig(config) {
  const temp = configPath + '.balance.tmp'
  writeFileSync(temp, JSON.stringify(config, null, 2) + '\n')
  renameSync(temp, configPath)
}

function backup(raw) {
  if (!raw.trim()) return
  const name = configPath + '.before-balance-' + new Date().toISOString().replace(/[-:.TZ]/g, '')
  writeFileSync(name, raw, { flag: 'wx' })
  console.log(`Резервная копия конфигурации: ${name}`)
}

function updateConfig(remove) {
  if (!remove && existsSync(jsoncPath)) {
    throw Error(`Найден ${jsoncPath}. Добавь "${entry}" в plugins вручную или укажи OPENCODE_CONFIG_DIR с opencode.json.`)
  }
  const { raw, config, plugins } = readConfig()
  const has = plugins.some(p => targetOf(p) === entry)
  if (remove ? !has : has) return false
  backup(raw)
  config.plugins = remove ? plugins.filter(p => targetOf(p) !== entry) : [...plugins, entry]
  writeConfig(config)
  console.log(`${remove ? 'Убрано из' : 'Добавлено в'} plugins: ${entry}`)
  return true
}

function walk(dir, prefix) {
  const out = []
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name)
    const rel = join(prefix, name)
    if (statSync(abs).isDirectory()) out.push(...walk(abs, rel))
    else if (name !== 'tsconfig.json') out.push(rel)
  }
  return out
}

function installFiles() {
  // Старая версия Balance держала в этом каталоге .cjs-бандл, который Rune 2.6.x игнорирует.
  for (const legacy of ['dist', 'gui-experimental.cjs']) {
    rmSync(join(target, legacy), { recursive: true, force: true })
  }
  mkdirSync(target, { recursive: true })
  const files = ['package.json', ...['src', 'gui'].flatMap(dir => walk(join(source, dir), dir))]
  for (const rel of files) {
    const dest = join(target, rel)
    mkdirSync(join(dest, '..'), { recursive: true })
    cpSync(join(source, rel), dest)
  }
  console.log(`Файлы плагина: ${normalize(target)} (${files.length} файлов)`)
}

if (mode === 'install') {
  installFiles()
  updateConfig(false)
  console.log('Готово. Перезапусти OpenCode Desktop (Rune), чтобы плагин загрузился.')
} else if (mode === 'disable') {
  if (!updateConfig(true)) console.log('Balance не был подключён в opencode.json.')
  else console.log('Balance отключён. Перезапусти OpenCode Desktop.')
} else {
  if (existsSync(configPath)) updateConfig(true)
  rmSync(target, { recursive: true, force: true })
  console.log(`Balance удалён: ${normalize(target)}`)
}
