// Windows, OpenCode Desktop 2.6.3. Uses Rune's own input driver and layout tree.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const binary = process.argv[2]
if (!binary || binary.startsWith('--')) throw Error('node test/rune.live.mjs <path-to-opencode-desktop.exe> [--web] [--mizari]')
const desktop = resolve(binary)
const root = resolve(import.meta.dirname, '..')
const lab = mkdtempSync(join(tmpdir(), 'figma-rune-'))
const config = join(lab, 'config', 'opencode')
const plugin = join(config, 'local', 'figma-view-rune')
const env = {
  ...process.env, HOME: lab, USERPROFILE: lab, APPDATA: join(lab, 'roaming'), LOCALAPPDATA: join(lab, 'local'),
  XDG_CONFIG_HOME: join(lab, 'config'), XDG_STATE_HOME: join(lab, 'state'), XDG_DATA_HOME: join(lab, 'data'),
  XDG_CACHE_HOME: join(lab, 'cache'), OPENCODE_CONFIG_DIR: config, OPENCODE_DISABLE_AUTOUPDATE: '1',
}
for (const key of ['OPENCODE_CONFIG', 'OPENCODE_CONFIG_CONTENT', 'OPENCODE_SERVER_URL', 'OPENCODE_BROWSER_LIVE_TEST']) delete env[key]
for (const dir of [env.LOCALAPPDATA, env.APPDATA, config]) mkdirSync(dir, { recursive: true })
const json = file => JSON.parse(readFileSync(file, 'utf8'))
function run(exe, args, web = false) {
  const res = spawnSync(exe, args, { cwd: lab, env: web ? { ...env, OPENCODE_BROWSER_LIVE_TEST: '1' } : env,
    timeout: web ? 160000 : 20000, encoding: 'utf8', windowsHide: true })
  if (res.error) throw res.error
  assert.equal(res.status, 0, res.stderr || res.stdout)
  assert.doesNotMatch(res.stderr, /script: no element|script: unknown|plugin error/i)
}
const tap = (t, key) => ({ t, type: 'tap', key })
const open = t => tap(t, 'plugin-titlebar-figma-view.figma')
const session = [tap(.1, 'home'), tap(.5, 'r-ses_fx0001aaaaaaaaaaaaaaaaaa'), open(1)]
const compact = [open(.1), tap(.4, 'figma-mode')]
const drag = (x, y, toX, toY) => [
  { t: .6, type: 'move', x, y }, { t: .65, type: 'down', x, y },
  { t: .8, type: 'move', x: Math.round((x + toX) / 2), y: Math.round((y + toY) / 2) },
  { t: .95, type: 'move', x: toX, y: toY }, { t: 1.1, type: 'up', x: toX, y: toY },
]
function scenario(name, events, { size = '1440x880', vertical = false, web = false, frames = 135 } = {}) {
  writeFileSync(join(lab, name + '.json'), JSON.stringify({ events }))
  run(desktop, ['--demo', '--no-local-server', '--plugin-dir', plugin, '--size', size,
    '--frames', web ? '30000' : String(frames), '--script', name + '.json', '--tree', name + '.tree',
    '--snap', name + '.png', ...(vertical ? ['--tab-layout', 'vertical'] : [])], web)
  const tree = json(join(lab, name + '.tree'))
  const find = key => tree.elements.find(el => el.key === key)
  return { find, rect: key => {
    const node = find(key)
    assert.ok(node, `${name}: missing ${key}`)
    return node.rect.map(Math.round)
  }, elements: tree.elements }
}

const setup = (...args) => run(process.execPath, [join(root, 'setup-opencode.mjs'), '--rune', ...args])
const file = join(config, 'opencode.json')
writeFileSync(file, JSON.stringify({ plugins: ['another-plugin'], instructions: ['example.md'] }))
setup()
setup()
assert.deepEqual(json(file).plugins, ['another-plugin', './local/figma-view-rune'])
const dock = scenario('dock', [open(.2)])
const [x, , w] = dock.rect('figma-divider')
const [left, , chat] = dock.rect('prompt')
assert.ok(left + chat <= x)
const split = scenario('resize', [open(.2), ...drag(x + w / 2, 440, x + w / 2 + 150, 440)])
assert.equal(split.rect('figma-divider')[0], x + 150)
assert.equal(split.rect('figma-editor')[2], dock.rect('figma-editor')[2] - 150)
assert.ok(split.rect('prompt')[2] > chat)
assert.ok(scenario('history', session, { vertical: true }).find('timeline'))
const settings = scenario('settings', [tap(.1, 'home'), tap(.5, 'home-settings'), open(1)])
assert.ok(settings.find('draft-composer') && settings.find('figma-editor'))
const other = scenario('switch', [...session, tap(1.5, 'new')])
assert.ok(other.find('prompt') && !other.find('figma-editor'))
const narrow = scenario('narrow', [open(.2)], { size: '720x600' })
assert.ok(narrow.find('figma-pill') && !narrow.find('figma-divider'))
const focus = scenario('focus', compact)
const [gx, gy, gw, gh] = focus.rect('figma-grip')
const [px, py, pw, ph] = focus.rect('figma-pill')
const xs = [px, (1440 - pw) / 2, 1440 - px - pw]
const ys = [93, (93 + py) / 2, py]
for (const tx of xs) for (const ty of ys) {
  if (tx === xs[1] && ty === ys[1]) continue
  const out = scenario(`snap-${tx}-${ty}`, [...compact,
    ...drag(gx + gw / 2, gy + gh / 2, tx + gw / 2, ty + gh / 2)])
  const [a, b] = out.rect('figma-pill')
  assert.ok(Math.abs(a - tx) <= 1 && Math.abs(b - ty) <= 1, `snap ${tx},${ty} -> ${a},${b}`)
}
const reopen = [...compact, tap(.7, 'figma-chat'), tap(1, 'figma-close'), open(1.4)]
const back = scenario('reopen', reopen)
assert.ok(back.find('figma-divider') && back.find('plugin-embed-embed-1'))
if (process.argv.includes('--web')) {
  const live = scenario('web', reopen, { web: true })
  assert.ok(live.find('plugin-embed-embed-1') && live.elements.some(n => /Login \| Figma/i.test(n.text)), 'Check web.png')
  console.log('CEF: Login | Figma')
}
if (process.argv.includes('--mizari')) {
  // Requires the patched build: node desktop/figma/apply.mjs <packages/desktop>.
  // The floating card moves the real native session route into `mizari-native-chat`.
  const enterCard = [...session, tap(1.4, 'figma-float')]
  const shiftedDrag = (t0, x, y, toX, toY) => drag(x, y, toX, toY).map(e => ({ ...e, t: +(e.t + t0).toFixed(3) }))

  const card = scenario('card', enterCard)
  assert.ok(card.find('figma-card') && card.find('mizari-native-chat'), 'floating card + native chat')
  assert.ok(!card.find('figma-divider'), 'dock hidden while card floats')
  assert.ok(card.find('figma-editor'), 'Figma embed lives in the card')
  assert.ok(card.find('timeline'), 'native history lives in the card')
  const chat = card.rect('mizari-native-chat')
  assert.ok(chat[2] > 240 && chat[3] > 140, `chat rect ${chat}`)

  // Move by the toolbar grip and let it snap to a magnetic anchor.
  const grip = card.rect('figma-card-grip')
  const moved = scenario('card-move', [...enterCard,
    ...shiftedDrag(1.8, grip[0] + grip[2] / 2, grip[1] + grip[3] / 2,
      grip[0] + grip[2] / 2 - 160, grip[1] + grip[3] / 2 - 110)], { frames: 240 })
  assert.notDeepEqual(moved.rect('mizari-native-chat'), chat, 'drag moves the native chat with the card')

  // Resize from the south-east corner handle; the chat width must follow.
  const se = moved.rect('figma-h-se')
  const resized = scenario('card-resize', [...enterCard,
    ...shiftedDrag(1.8, se[0] + se[2] / 2, se[1] + se[3] / 2,
      se[0] + se[2] / 2 - 90, se[1] + se[3] / 2 - 70)], { frames: 240 })
  const chat2 = resized.rect('mizari-native-chat')
  assert.ok(chat2[2] !== moved.rect('mizari-native-chat')[2] || chat2[3] !== moved.rect('mizari-native-chat')[3],
    `resize changes the chat box ${chat2}`)

  // Returning to the dock column must restore the native panel and drop the card.
  const dockBack = scenario('card-dock', [...enterCard, tap(1.9, 'figma-dock')], { frames: 200 })
  assert.ok(dockBack.find('figma-divider') && !dockBack.find('mizari-native-chat'), 'dock restores the native panel')
  console.log('Mizari: floating card, native chat, drag, resize, dock OK')
}
setup('--disable')
assert.deepEqual(json(file), { plugins: ['another-plugin'], instructions: ['example.md'] })
console.log('Rune: install, split, history, settings, switch, narrow, 8 anchors, reopen, disable OK')
rmSync(lab, { recursive: true, force: true, maxRetries: 3 })
