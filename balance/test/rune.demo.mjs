// Интеграционная проверка GUI-части Balance в изолированном демо-режиме Rune 2.6.x.
// Ничего не отправляет и использует только временный профиль.
// Запуск: node balance/test/rune.demo.mjs <путь-к-opencode-desktop.exe> [--keep]
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const binary = process.argv.slice(2).find(a => !a.startsWith('--'))
if (!binary) {
  console.log('SKIP: укажите путь к opencode-desktop.exe: node balance/test/rune.demo.mjs <exe>')
  process.exit(0)
}
const desktop = resolve(binary)
const keep = process.argv.includes('--keep')
const root = resolve(import.meta.dirname, '..')
const lab = mkdtempSync(join(tmpdir(), 'balance-rune-'))
const plugin = join(lab, 'plugin')
const sessionKey = 'r-ses_fx0001aaaaaaaaaaaaaaaaaa'

for (const dir of [plugin, join(lab, 'icons'), join(lab, 'roaming'), join(lab, 'local'), join(lab, 'config'), join(lab, 'state'), join(lab, 'data'), join(lab, 'cache')]) {
  mkdirSync(dir, { recursive: true })
}
for (const name of ['plugin.toml', 'init.js', 'display.js', 'rpc.js']) cpSync(join(root, 'gui', name), join(plugin, name))
cpSync(join(root, 'gui', 'icons'), join(plugin, 'icons'), { recursive: true })

const env = {
  ...process.env,
  HOME: lab, USERPROFILE: lab, APPDATA: join(lab, 'roaming'), LOCALAPPDATA: join(lab, 'local'),
  XDG_CONFIG_HOME: join(lab, 'config'), XDG_STATE_HOME: join(lab, 'state'),
  XDG_DATA_HOME: join(lab, 'data'), XDG_CACHE_HOME: join(lab, 'cache'),
  OPENCODE_CONFIG_DIR: join(lab, 'config', 'opencode'), OPENCODE_DISABLE_AUTOUPDATE: '1',
}
for (const key of ['CODEX_HOME', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENCODE_CONFIG', 'OPENCODE_CONFIG_CONTENT', 'OPENCODE_SERVER_URL', 'OPENCODE_BROWSER_LIVE_TEST']) {
  delete env[key]
}

const tap = (t, key) => ({ t, type: 'tap', key })
function scenario(name, events) {
  writeFileSync(join(lab, name + '.json'), JSON.stringify({ events }))
  const res = spawnSync(desktop, ['--demo', '--no-local-server', '--plugin-dir', plugin, '--size', '1440x880',
    '--frames', '135', '--script', name + '.json', '--tree', name + '.tree', '--snap', name + '.png'], {
    cwd: lab, env, timeout: 30000, encoding: 'utf8', windowsHide: true,
  })
  if (res.error) throw res.error
  assert.equal(res.status, 0, res.stderr || res.stdout)
  assert.doesNotMatch(res.stderr, /script: no element|script: unknown|plugin error/i, res.stderr)
  const tree = JSON.parse(readFileSync(join(lab, name + '.tree'), 'utf8'))
  return { elements: tree.elements, text: el => el.text || '' }
}

try {
  // 1. Открываем сессию фикстуры: в демо-режиме сервера нет, поэтому pill показывает запасную надпись.
  const open = scenario('open', [tap(0.1, 'home'), tap(0.5, sessionKey)])
  const pill = open.elements.find(el => /^plugin-pill-ses_.+-balance\.usage$/.test(el.key || ''))
  assert.ok(pill, 'pill Balance не отрендерился')
  assert.ok(open.elements.some(el => el.text === 'Лимиты'), 'у pill нет надписи «Лимиты»')

  // 2. Открываем popover и проверяем отрисовку меню (ветка без сервера).
  const menu = scenario('menu', [tap(0.1, 'home'), tap(0.45, sessionKey), tap(0.9, pill.key)])
  assert.ok(menu.elements.some(el => /^plugin-pill-popover-.*-balance\.usage$/.test(el.key || '')), 'popover не открылся')
  assert.ok(menu.elements.some(el => el.key === 'balance-refresh'), 'нет кнопки «Обновить»')
  assert.ok(menu.elements.some(el => /Нет ответа Balance/.test(menu.text(el))), 'нет сообщения об отсутствии сервера')
  assert.ok(menu.elements.some(el => /^Лимиты · /.test(menu.text(el))), 'нет заголовка меню')

  console.log('Rune demo: pill и меню Balance отрисованы, ошибок плагина нет')
} finally {
  if (!keep) rmSync(lab, { recursive: true, force: true, maxRetries: 3 })
  else console.log('lab:', lab)
}
