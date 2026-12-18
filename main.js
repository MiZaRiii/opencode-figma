// The plugin sandbox owns all document access. The iframe owns the network connection.
figma.showUI(__html__, { width: 244, height: 44, title: 'OpenCode', themeColors: true })

const fileKey = figma.fileKey || ''
const prefsKey = fileKey ? 'companion:' + fileKey : ''
function selectionInfo() {
  const page = figma.currentPage
  const nodes = page.selection
  return {
    fileKey, file: figma.root.name, page: page.name, pageID: page.id, count: nodes.length,
    name: nodes.length === 1 ? nodes[0].name : (nodes.length ? 'Выбрано: ' + nodes.length : page.name),
    nodes: nodes.slice(0, 24).map(n => ({ id: n.id, name: n.name.slice(0, 120), type: n.type }))
  }
}
function post(type, payload) { figma.ui.postMessage({ type, payload, channel: '__CHANNEL__' }) }
function updateSelection() { post('selection', selectionInfo()) }
figma.on('selectionchange', updateSelection)
figma.on('currentpagechange', updateSelection)
let queue = Promise.resolve()
figma.ui.onmessage = async function (msg) {
  if (!msg) return
  const p = msg.payload || {}
  if (msg.type === 'ready') {
    post('boot', {})
    let saved
    if (prefsKey) {
      try { saved = await figma.clientStorage.getAsync(prefsKey) } catch (err) { /* optional */ }
    }
    try { post('init', { selection: selectionInfo(), saved: saved || null }) }
    catch (err) { post('initError', { message: String(err.message || err) }) }
  } else if (msg.type === 'save' && prefsKey) {
    await figma.clientStorage.setAsync(prefsKey, p).catch(() => {})
  } else if (msg.type === 'resize') {
    if (Number.isFinite(p.width) && Number.isFinite(p.height)) {
      figma.ui.resize(Math.max(70, Math.min(670, p.width)), Math.max(32, Math.min(900, p.height)))
    }
  } else if (msg.type === 'snapshot') {
    post('snapshot', { id: p.id, selection: selectionInfo() })
  } else if (msg.type === 'tool') {
    // Concurrent MCP calls may await fonts or image export. Run them in document order.
    queue = queue.then(async function () {
      try {
        if (p.fileKey !== fileKey || Date.now() > p.deadline) throw Error('Файл изменился или команда устарела')
        const result = await runCanvasTool(p.name, p.args)
        post('result', { id: p.id, result })
        updateSelection()
      } catch (err) {
        post('result', { id: p.id, error: String(err.message || err) })
      }
    })
  }
}
