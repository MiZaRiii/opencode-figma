import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, renameSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join, normalize } from 'node:path'

const mine = import.meta.dirname
const args = process.argv.slice(2)
if (args.some(arg => !['--rune', '--install', '--disable'].includes(arg)) ||
    (args.includes('--install') && args.includes('--disable'))) {
  throw Error('node setup-opencode.mjs [--rune] [--install | --disable]')
}
const rune = args.includes('--rune')
const src = join(mine, rune ? 'rune' : 'opencode-plugin')
const configDir = process.env.OPENCODE_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode')
const configPath = join(configDir, 'opencode.json')
const entry = rune ? './local/figma-view-rune' : './local/figma-view'
const install = join(configDir, entry)
const mode = args.includes('--disable') ? '--disable' : '--install'
const read = p => readFileSync(p, 'utf8')
const writeAtomic = (file, contents) => {
  const temp = file + '.figma-view.tmp'
  writeFileSync(temp, contents)
  renameSync(temp, file)
}

const target = p => typeof p === 'string' ? p : Array.isArray(p) ? p[0] : p?.package
function readConfig() {
  const raw = existsSync(configPath) ? read(configPath) : ''
  const config = raw.trim() ? JSON.parse(raw) : { $schema: 'https://opencode.ai/config.json' }
  if (!config || Array.isArray(config) || typeof config !== 'object') throw Error('Ожидается объект в opencode.json')
  if (config.plugins !== undefined && !Array.isArray(config.plugins)) throw Error('Поле plugins в opencode.json должно быть массивом')
  return { raw, config, plugins: config.plugins || [] }
}

function updateConfig(remove) {
  const { raw, config, plugins } = readConfig()
  const has = plugins.some(p => target(p) === entry)
  if (remove ? !has : has) return false
  if (raw.trim()) {
    const backup = configPath + '.before-figma-view-' + new Date().toISOString().replace(/[-:.TZ]/g, '')
    writeFileSync(backup, raw, { flag: 'wx' })
    console.log('Резервная копия конфигурации: ' + backup)
  }
  config.plugins = remove ? plugins.filter(p => target(p) !== entry) : [...plugins, entry]
  writeAtomic(configPath, JSON.stringify(config, null, 2) + '\n')
  console.log((remove ? 'Удалено из' : 'Добавлено в') + ' plugins: ' + entry)
  return true
}

if (mode === '--disable') {
  if (!existsSync(configPath)) console.log('Конфигурация OpenCode ещё не создана')
  else if (!updateConfig(true)) console.log('Плагин Figma View уже отключён в opencode.json')
  else console.log('Перезапусти OpenCode Desktop, чтобы закрыть панель Figma.')
  process.exit(0)
}

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number)
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 15)) throw Error('Нужен Node.js 22.15 или новее. Установленный: ' + process.versions.node)
const other = rune ? './local/figma-view' : './local/figma-view-rune'
if (readConfig().plugins.some(p => target(p) === other)) {
  throw Error(`Уже подключён ${other}. Проверь его версию и отключи запись: node setup-opencode.mjs ${rune ? '' : '--rune '}--disable`)
}
if (rune) {
  // Local GUI-only packages are discovered by their root plugin.toml in Rune 2.6.3.
  const files = ['icons/figma.svg', 'init.js', 'plugin.toml'].map(name => [name, read(join(src, name))])
  const jsonc = join(configDir, 'opencode.jsonc')
  if (existsSync(jsonc)) throw Error(`Для JSONC добавь "${entry}" в plugins вручную после копирования rune в ${install}.`)
  mkdirSync(join(install, 'icons'), { recursive: true })
  for (const [name, content] of files) writeAtomic(join(install, name), content)
  updateConfig(false)
  console.log(`Пробная версия Figma для Rune: ${install}. В OpenCode разреши запуск плагина с доступом к встроенному браузеру.`)
  process.exit(0)
}
if (!existsSync(join(src, 'gui-experimental.cjs')) || !existsSync(join(src, 'package.json'))) throw Error('Запусти установку из корня репозитория (файл setup-opencode.mjs должен лежать рядом с папкой opencode-plugin)')

mkdirSync(install, { recursive: true })
const pluginDir = JSON.stringify(normalize(install))
const gui = read(join(src, 'gui-experimental.cjs')).replace('"__PLUGIN_DIR__"', pluginDir)
writeFileSync(join(install, 'gui-experimental.cjs'), gui)
copyFileSync(join(src, 'index.js'), join(install, 'index.js'))
copyFileSync(join(src, 'package.json'), join(install, 'package.json'))
// Remove artifacts from early prototypes that were installed next to the plugin.
for (const old of ['chat-preload.cjs', 'win-helper.cjs', 'chat.html']) rmSync(join(install, old), { force: true })

const pkg = JSON.parse(read(join(install, 'package.json')))
const installedPkgPath = join(install, 'node_modules', '@opencode', 'plugin', 'package.json')
const installedVersion = existsSync(installedPkgPath) ? JSON.parse(read(installedPkgPath)).version : ''
const koffiInstalled = existsSync(join(install, 'node_modules', 'koffi', 'package.json'))
if (installedVersion !== pkg.dependencies['@opencode/plugin'] || !koffiInstalled) {
  console.log('Устанавливаю зависимости локального расширения…')
  const r = spawnSync('npm.cmd', ['install', '--omit=dev', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: install, stdio: 'inherit', shell: true })
  if (r.status !== 0) throw Error('npm install завершился с ошибкой: ' + r.status)
}

mkdirSync(configDir, { recursive: true })
if (updateConfig(false)) console.log('Плагин OpenCode установлен: ' + install)
else console.log('Плагин OpenCode обновлён: ' + install)
console.log('Готово. Перезагрузи OpenCode Desktop (или плагин figma-view в настройках) и нажми «Figma» в левом меню.')
