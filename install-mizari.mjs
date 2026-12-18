// Install the Rune GUI plugins for MiZaRi (Figma integration + Balance) into this user's
// OpenCode profile. Does not touch the OpenCode app binary or unrelated config entries.
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const root = import.meta.dirname
const args = new Set(process.argv.slice(2))
const allowed = new Set(['--disable', '--no-balance', '--no-rune', '--help'])
for (const arg of args) if (!allowed.has(arg)) throw Error(`Неизвестный параметр: ${arg}`)
if (args.has('--help')) {
  console.log('node install-mizari.mjs [--no-balance] [--no-rune] | --disable')
  process.exit(0)
}
const configDir = process.env.OPENCODE_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode')
const configPath = join(configDir, 'opencode.json')
const jsoncPath = join(configDir, 'opencode.jsonc')
const read = file => readFileSync(file, 'utf8')
const entryOf = p => typeof p === 'string' ? p : Array.isArray(p) ? p[0] : p?.package

const targets = []
if (!args.has('--no-rune')) {
  targets.push({ id: 'Figma', entry: './local/figma-view-rune', dest: join(configDir, 'local', 'figma-view-rune'), copy: () => {
    for (const name of ['plugin.toml', 'init.js', 'icons']) cpSync(join(root, 'rune', name), join(configDir, 'local', 'figma-view-rune', name), { recursive: true })
  } })
}
if (!args.has('--no-balance')) {
  targets.push({ id: 'Balance', entry: './local/balance', dest: join(configDir, 'local', 'balance'), copy: () => {
    const dest = join(configDir, 'local', 'balance')
    mkdirSync(dest, { recursive: true })
    for (const name of ['package.json', 'src', 'gui']) cpSync(join(root, 'balance', name), join(dest, name), { recursive: true })
  } })
}

function readConfig() {
  if (existsSync(jsoncPath)) throw Error(`Обнаружен ${jsoncPath}. Переименуй его в opencode.json или добавь записи plugins вручную: ${targets.map(t => t.entry).join(', ')}`)
  const raw = existsSync(configPath) ? read(configPath) : ''
  const config = raw.trim() ? JSON.parse(raw) : { $schema: 'https://opencode.ai/config.json' }
  if (!config || Array.isArray(config) || typeof config !== 'object') throw Error('opencode.json должен содержать объект')
  if (config.plugins !== undefined && !Array.isArray(config.plugins)) throw Error('Поле plugins в opencode.json должно быть массивом')
  return { raw, config, plugins: config.plugins || [] }
}
function writeConfig(raw, config) {
  mkdirSync(configDir, { recursive: true })
  if (raw.trim()) {
    let backup
    for (let n = 0; ; n++) {
      backup = configPath + '.before-mizari-' + new Date().toISOString().replace(/[-:.TZ]/g, '') + (n ? '-' + n : '')
      try { writeFileSync(backup, raw, { flag: 'wx' }); break } catch (e) { if (e.code !== 'EEXIST') throw e }
    }
    console.log('Резервная копия: ' + backup)
  }
  const temp = configPath + '.mizari.tmp'
  writeFileSync(temp, JSON.stringify(config, null, 2) + '\n')
  renameSync(temp, configPath)
}

if (args.has('--disable')) {
  if (!existsSync(configPath)) { console.log('opencode.json ещё не создан'); process.exit(0) }
  const { raw, config, plugins } = readConfig()
  const next = plugins.filter(p => !targets.some(t => entryOf(p) === t.entry))
  if (next.length === plugins.length) { console.log('Плагины MiZaRi уже отключены'); process.exit(0) }
  config.plugins = next
  writeConfig(raw, config)
  console.log('Плагины MiZaRi удалены из opencode.json. Перезапусти MiZaRi.')
  process.exit(0)
}

if (!targets.length) throw Error('Нечего устанавливать: выбраны только --no-rune и --no-balance')
const { raw, config, plugins } = readConfig()
for (const target of targets) {
  rmSync(target.dest, { recursive: true, force: true })
  mkdirSync(target.dest, { recursive: true })
  target.copy()
  console.log(`${target.id}: ${target.dest}`)
}
config.plugins = [...plugins.filter(p => !targets.some(t => entryOf(p) === t.entry)), ...targets.map(t => t.entry)]
writeConfig(raw, config)
const old = plugins.find(p => entryOf(p) === './local/figma-view')
if (old) console.log('Примечание: запись ./local/figma-view оставлена для старого OpenCode 2.5.1. При конфликте отключи её: node setup-opencode.mjs --disable')
console.log('Готово. Перезапусти MiZaRi и разреши плагинам capability из их plugin.toml.')
