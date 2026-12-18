// Optional Windows integration test. Uses the built iframe, a synthetic Figma document,
// the local bridge and OpenCode, never a user design. --prompt sends a real model request.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { randomUUID } from 'node:crypto'

const home = join(process.env.LOCALAPPDATA, 'OpenCodeFigma')
const timeout = setTimeout(() => { console.error('Integration timeout'); process.exit(2) }, 30000)
timeout.unref()
const { discover } = await import(pathToFileURL(join(home, 'opencode.mjs')))
const api = await discover()
console.log('Connected to OpenCode')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const plugin = name => readFileSync(join(home, 'plugin', name), 'utf8')
const browser = await chromium.launch({ channel: 'msedge' })
console.log('Edge ready')
const tag = 'Test-' + randomUUID().slice(0, 8)
const page = await browser.newPage({ viewport: { width: 410, height: 600 }, colorScheme: 'dark' })
console.log('New page')
const failures = []
page.on('pageerror', e => failures.push(e.message))
const frame = { type: 'FRAME', id: '32:15', name: tag, layoutMode: 'VERTICAL', itemSpacing: 7, children: [] }
const doc = { type: 'PAGE', id: '0:1', name: 'Fixture', selection: [frame], children: [frame], loadAsync: async () => {} }
frame.parent = doc
const calls = []
let testSession
const figma = {
  root: { name: tag, children: [doc] }, fileKey: 'fixture-' + tag, currentPage: doc, viewport: { zoom: 1 },
  clientStorage: { getAsync: async () => undefined, setAsync: async () => {} },
  showUI() {}, on() {}, commitUndo() {}, getNodeByIdAsync: async id => [frame, doc].find(n => n.id === id),
  ui: {
    resize() {},
    postMessage: msg => page.evaluate(msg => window.postMessage({ pluginMessage: msg, fromHost: true }, '*'), msg)
  }
}
try {
  runInNewContext(plugin('code.js'), { figma, __html__: '' }, { codeGeneration: { strings: false, wasm: false }, timeout: 2000 })
  console.log('Test host ready')
  await page.exposeFunction('hostMessage', async msg => {
    if (msg.type === 'save' && msg.payload.sessionID) testSession = msg.payload.sessionID
    if (msg.type === 'tool') calls.push(msg.payload.name)
    await figma.ui.onmessage(msg)
  })
  await page.setContent(plugin('ui.html').replace('<head>', `<head>
    <script>addEventListener("message", e => {
      if (e.data?.pluginMessage && !e.data.fromHost) { e.stopImmediatePropagation(); window.hostMessage(e.data.pluginMessage) }
    })</script>`), { timeout: 5000 })
  const ui = page
  await ui.locator('#compact').hover()
  await ui.locator('#panel').waitFor({ state: 'visible', timeout: 5000 })
  await ui.locator('#status').filter({ hasText: 'Готов к вводу' }).waitFor({ timeout: 22000 })
  assert.ok(await ui.locator('#project option').count() > 0)
  const model = JSON.stringify(['openai', 'gpt-6.2-sol'])
  await ui.locator('#model').selectOption(model)
  await ui.locator('#variant').selectOption('low')
  assert.equal(await ui.locator('#selection').innerText(), tag)
  const text = `${tag} Проверка локального виртуального холста, это не реальный файл Figma. Работай ТОЛЬКО с указанным figma_live через search и execute, без других серверов, файлов, субагентов и рабочего стола. Вызови canvas_selection, затем canvas_batch: у выбранного фрейма задай itemSpacing 16 через op set и прочитай итог через op inspect. Других изменений не делай. В ответе укажи только новое значение.`
  const prompt = ui.locator('#prompt')
  await prompt.focus()
  await page.keyboard.insertText(text)
  assert.equal(await prompt.inputValue(), text)
  await ui.locator('#collapse').click()
  await ui.locator('#compact').click()
  assert.equal(await prompt.inputValue(), text)
  if (process.env.QA_PNG) await page.screenshot({ path: process.env.QA_PNG })
  console.log('UI, project, model, variant, selection, paste and collapse OK')
  clearTimeout(timeout)
  if (process.argv.includes('--prompt')) {
    await prompt.press('Enter')
    await ui.locator('.message.user').waitFor({ timeout: 15000 })
    await ui.locator('#status').filter({ hasText: /Готов к вводу|Вопрос|разрешение/ }).waitFor({ timeout: 100000 })
    const answer = await ui.locator('.assistant .message-text').last().innerText({ timeout: 5000 })
    console.log('tools', calls, 'itemSpacing', frame.itemSpacing, 'answer matches', answer.includes('16'))
    assert.equal(frame.itemSpacing, 16)
    assert.ok(calls.includes('canvas_selection') && calls.includes('canvas_batch'))
    assert.ok(answer.includes('16'))
    assert.equal(await prompt.inputValue(), '')
  }
  assert.deepEqual(failures, [])
} catch (err) {
  console.error('calls', calls, 'errors', failures, 'status', await page.locator('#status').textContent({ timeout: 1000 }).catch(() => 'missing'))
  throw err
} finally {
  await browser.close()
  if (testSession) {
    const path = '/api/session/' + testSession
    const created = await api.request(path)
    if (created.title?.startsWith(tag)) {
      if ((await api.request('/api/session/active'))[testSession]) await api.request(path + '/interrupt', {})
      const removed = await fetch(api.url + path, { method: 'DELETE', headers: api.headers })
      assert.ok(removed.ok)
    }
  }
}
