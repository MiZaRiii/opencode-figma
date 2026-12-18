import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, renameSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join, normalize } from 'node:path'

const mine = import.meta.dirname
const src = join(mine, 'opencode-plugin')
const configDir = join(homedir(), '.config', 'opencode')
const configPath = join(configDir, 'opencode.json')
const install = join(configDir, 'local', 'figma-view')
const entry = './local/figma-view'
const mode = process.argv[2] || '--install'
const read = p => readFileSync(p, 'utf8')
const writeAtomic = (file, contents) => {
  const temp = file + '.figma-view.tmp'
  writeFileSync(temp, contents)
  renameSync(temp, file)
}

function updateConfig(remove) {
  const raw = existsSync(configPath) ? read(configPath) : ''
  let config = raw.trim() ? JSON.parse(raw) : { $schema: 'https://opencode.ai/config.json' }
  if (config.plugins !== undefined && !Array.isArray(config.plugins)) throw Error('Поле plugins в opencode.json должно быть массивом')
  const plugins = config.plugins || []
  const has = plugins.includes(entry)
  if (remove ? !has : has) return false
  if (raw.trim()) {
    const backup = configPath + '.before-figma-view-' + new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
    writeFileSync(backup, raw)
    console.log('Резервная копия конфигурации: ' + backup)
  }
  config.plugins = remove ? plugins.filter(x => x !== entry) : [...plugins, entry]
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
