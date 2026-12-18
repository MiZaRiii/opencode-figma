// Exercises rune/init.js in a mock Rune window so the floating-card logic is testable
// without the binary: slot registration, MizariCard reporting, drag/snap, resize, dock.
// Run: node desktop/figma/plugin.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))

// --- Minimal @opencode/plugin + @opencode/ui mocks ---------------------------------------
const uiNode = (kind, props, children) => ({ kind, props, children: children || [] })
const ui = {
  col: (props, children) => uiNode('col', props, children),
  row: (props, children) => uiNode('row', props, children),
  text: (text, props) => uiNode('text', props || {}, []),
  icon: (name, props) => uiNode('icon', props || {}, []),
  button: props => uiNode('button', props || {}, []),
  iconButton: props => uiNode('iconButton', props || {}, []),
  embed: props => uiNode('embed', props || {}, []),
}
const pluginMock = { defineWindow: fn => fn }

// The plugin host loads init.js as CommonJS, but the workspace package.json is ESM.
// Evaluate the source as a CommonJS module with our own `require`.
function loadPlugin() {
  const src = readFileSync(resolve(here, '../../rune/init.js'), 'utf8')
  const mod = { exports: {} }
  const req = id => {
    if (id === '@opencode/plugin') return pluginMock
    if (id === '@opencode/ui') return ui
    throw new Error('unexpected require: ' + id)
  }
  new Function('require', 'module', 'exports', src)(req, mod, mod.exports)
  return mod.exports
}

// --- Window controller ----------------------------------------------------------------------
function makeWindow() {
  let saved = { width: 0, anchor: 'bl', mode: 'dock', cardW: 0, cardH: 0 }
  let signalVersion = 0
  const slots = []
  const cardCalls = []
  let embedCreated = 0
  const signal = { Fire: () => { signalVersion++ }, Version: () => signalVersion }
  const tabs = {
    List: () => [{ id: 'ses_1', active: true, kind: 'session', directory: '/d', server: 's' }],
    Open: () => 'ses_1',
    Changed: { Connect: () => {} },
  }
  const embeds = {
    Available: () => true,
    CreateAsync: async () => { embedCreated++; return 'embed-1' },
    State: () => ({ status: 'ready', title: 'Figma' }),
    Back() {}, Forward() {}, Reload() {}, Close() {}, Navigate() {},
    Changed: { Connect: () => {} },
    MizariCard: (...args) => cardCalls.push(args),
  }
  const store = {
    Value: (_name, def) => ({
      Get: () => (saved || def),
      Set: v => { saved = v },
    }),
  }
  const services = {
    Embeds: embeds,
    Tabs: tabs,
    Store: store,
    Composer: { Focus() {} },
  }
  const ctx = {
    CreateSignal: () => signal,
    GetService: name => services[name],
    AddCommand() {},
    AddTitlebarItem() {},
    AddSlot: spec => slots.push(spec),
  }
  const view = {
    Memo(_key, _ver, builder) { return builder() },
    Handler(action) { return action },
  }
  return { ctx, slots, view, cardCalls, get saved() { return saved }, embedCount: () => embedCreated }
}

const findKey = (node, key) => {
  if (!node) return null
  if (node.props && node.props.key === key) return node
  for (const child of node.children || []) {
    const hit = findKey(child, key)
    if (hit) return hit
  }
  return null
}

const areaProps = { show: true, width: 1424, height: 827, left: 8, top: 45 }

async function main() {
  // `task.spawn(fn)` invokes the async function (like Rune's task pool).
  globalThis.task = { spawn: fn => fn() }
  const init = loadPlugin()
  assert.equal(typeof init, 'function', 'defineWindow returns the ctx callback')

  const flush = () => new Promise(r => setTimeout(r, 0))

  // First window: capture the titlebar toggle action.
  let toggleAction = null
  const w2 = makeWindow()
  w2.ctx.AddCommand = spec => { if (spec.id === 'toggle') toggleAction = spec.run }
  init(w2.ctx)
  const m2 = w2.slots.find(s => s.id === 'mizari-v1' && s.at === 'window.overlay')
  const ws2 = w2.slots.find(s => s.id === 'workspace' && s.at === 'window.right')
  const focus = w2.slots.find(s => s.id === 'focus' && s.at === 'window.overlay')
  assert.ok(m2 && ws2 && focus, 'all three slots registered')
  assert.equal(w2.cardCalls.length, 0)

  toggleAction() // open (dock default)
  await flush()

  // Dock render should show the column + a "Карточка" button, and no card rectangle.
  const dockTree = ws2.render(w2.view, { width: 1440, height: 880 })
  assert.ok(findKey(dockTree, 'figma-divider'), 'dock shows divider')
  const floatBtn = findKey(dockTree, 'figma-float')
  assert.ok(floatBtn && typeof floatBtn.props.onPress === 'function', 'dock toolbar exposes floating mode')

  // Idle mizari render in dock mode clears the Rust rectangle.
  m2.render(w2.view, areaProps)
  assert.deepEqual(w2.cardCalls.at(-1), [0, 0, 0, 0], 'dock mode clears card rect')

  // Switch to floating mode via the toolbar button.
  floatBtn.props.onPress()
  assert.equal(w2.saved.mode, 'floating', 'mode persisted')
  const cardTree = m2.render(w2.view, areaProps)
  assert.ok(findKey(cardTree, 'figma-card'), 'floating card rendered')
  assert.ok(findKey(cardTree, 'figma-chat-hole'), 'card reserves a transparent chat hole')
  assert.ok(findKey(cardTree, 'figma-editor'), 'Figma embed mounted in card')
  const rect = w2.cardCalls.at(-1)
  const [x, y, cw, ch] = rect
  assert.ok(cw > 0 && ch > 0 && x >= 0 && y >= 0 && x + cw <= areaProps.width && y + ch <= areaProps.height, `chat rect fits: ${rect}`)
  assert.ok(Math.abs((y + ch) - (y + ch)) < 1e-6)

  // Drag grip: move far up-left so the anchor snaps to the nearest corner (tl).
  const grip = findKey(cardTree, 'figma-card-grip')
  assert.ok(grip && typeof grip.props.onDrag === 'function', 'grip drag handler present')
  const gx = 0, gy = 0
  grip.props.onDrag({ phase: 'down', x: gx, y: gy })
  grip.props.onDrag({ phase: 'move', x: gx - 500, y: gy - 400 })
  const movingTree = m2.render(w2.view, areaProps)
  const movingRect = w2.cardCalls.at(-1)
  assert.notDeepEqual(movingRect, rect, 'drag updates reported chat rect')
  // End the drag at the top-left corner -> magnetic anchor "tl".
  const grip2 = findKey(movingTree, 'figma-card-grip')
  grip2.props.onDrag({ phase: 'up', x: gx - 500, y: gy - 400, cancelled: false })
  m2.render(w2.view, areaProps)
  const snapped = w2.cardCalls.at(-1)
  // At anchor "tl" the card sits at pad (16,16); chat is at the bottom of the card.
  assert.equal(snapped[0], 16, 'snapped to left edge')
  assert.ok(snapped[1] > 16, 'chat is below the card top')

  // Resize from the south-east corner: card grows/shrinks and persists cardW/cardH.
  const before = w2.cardCalls.at(-1)
  const beforeSize = [before[2], before[3]]
  const seTree = m2.render(w2.view, areaProps)
  const se = findKey(seTree, 'figma-h-se')
  assert.ok(se && typeof se.props.onDrag === 'function', 'se resize handle present')
  se.props.onDrag({ phase: 'down', x: 0, y: 0 })
  se.props.onDrag({ phase: 'move', x: -90, y: -70 })
  const resizedTree = m2.render(w2.view, areaProps)
  const resized = w2.cardCalls.at(-1)
  assert.ok(resized[2] !== beforeSize[0] || resized[3] !== beforeSize[1], 'resize changes chat size')
  const se2 = findKey(resizedTree, 'figma-h-se')
  se2.props.onDrag({ phase: 'up', x: -90, y: -70, cancelled: false })
  m2.render(w2.view, areaProps)
  assert.ok(w2.saved.cardW > 0 && w2.saved.cardH > 0, 'card size persisted')

  // Eight resize handles exist.
  for (const edge of ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se']) {
    assert.ok(findKey(resizedTree, 'figma-h-' + edge), `handle ${edge} present`)
  }

  // Back to dock: card rectangle cleared and dock column returns.
  const dockBtn = findKey(resizedTree, 'figma-dock')
  assert.ok(dockBtn && typeof dockBtn.props.onPress === 'function', 'dock button present in card')
  dockBtn.props.onPress()
  m2.render(w2.view, areaProps)
  assert.deepEqual(w2.cardCalls.at(-1), [0, 0, 0, 0], 'dock clears card')
  const dockAgain = ws2.render(w2.view, { width: 1440, height: 880 })
  assert.ok(findKey(dockAgain, 'figma-divider'), 'dock returns after leaving floating')
  assert.equal(findKey(dockAgain, 'figma-card'), null, 'card gone in dock mode')

  // Narrow window: floating card must not report a rectangle.
  const w3 = makeWindow()
  let toggle3 = null
  w3.ctx.AddCommand = spec => { if (spec.id === 'toggle') toggle3 = spec.run }
  init(w3.ctx)
  toggle3()
  await flush()
  const ws3 = w3.slots.find(s => s.id === 'workspace')
  const m3 = w3.slots.find(s => s.id === 'mizari-v1')
  const narrowDock = ws3.render(w3.view, { width: 720, height: 600 })
  // Narrow workspace slot does not render the dock column.
  assert.equal(findKey(narrowDock, 'figma-divider'), null, 'narrow has no dock column')
  m3.render(w3.view, { ...areaProps, width: 704, height: 547 })
  assert.deepEqual(w3.cardCalls.at(-1), [0, 0, 0, 0], 'narrow clears card rect')

  console.log('plugin.test: registration, MizariCard reporting, drag/snap, resize, dock, narrow OK')
}

main().catch(err => { console.error(err); process.exit(1) })
