import { readFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'

const execute = promisify(execFile)
const canvas = JSON.parse(readFileSync(new URL('canvas-tools.json', import.meta.url), 'utf8'))
const actions = {
  name: 'actions_search',
  description: 'Open the native Figma Actions search on Windows for a plugin or menu command. Requires Figma in foreground. Never runs the first match blindly. Inspect actual matches and operate the plugin via DeskDive or ask the user to select one. Opening a second plugin can end Companion.',
  inputSchema: {
    type: 'object', properties: { query: { type: 'string', minLength: 1, maxLength: 100 } },
    required: ['query'], additionalProperties: false
  }
}
const tools = [...canvas, actions].map(tool => ({
  ...tool,
  inputSchema: {
    ...tool.inputSchema,
    properties: { target: { type: 'string', description: 'Use target from the latest Figma Companion prompt for this file.' }, ...tool.inputSchema.properties },
    required: ['target', ...(tool.inputSchema.required || [])]
  }
}))

async function searchActions(query, signal) {
  if (typeof query !== 'string' || !query.trim() || /[\x00-\x1f\x7f]/.test(query) || query.length > 100)
    throw Error('Укажи название плагина или команды одной строкой.')
  const { stdout } = await execute('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    fileURLToPath(new URL('actions.ps1', import.meta.url)), Buffer.from(query.trim()).toString('base64')
  ], { windowsHide: true, timeout: 9000, signal })
  return { search: stdout.trim(), query, next: 'Verify the matching plugin in Figma before acting. Use DeskDive for the plugin UI.' }
}

function asContent(result) {
  if (result?.imageBase64) return [{ type: 'image', data: result.imageBase64, mimeType: result.mimeType }]
  return [{ type: 'text', text: JSON.stringify(result ?? { ok: true }) }]
}

// OpenCode's client MCP is scoped to a project, not a chat. Bind calls to the file/session
// pair explicitly so a delayed answer cannot edit the newly selected document.
export class LiveMcp {
  constructor({ api, directory, target, fileKey, send, onLoss }) {
    Object.assign(this, { api, directory, target, fileKey, send, onLoss })
    this.name = 'figma_live_' + target.slice(0, 8)
    this.pending = new Map()
    this.controller = new AbortController()
  }

  async start() {
    const q = new URLSearchParams({ name: this.name, 'location[directory]': this.directory })
    const { ticket } = await this.api.request('/api/experimental/client-mcp/token?' + q, {}, { 'x-opencode-ticket': '1' })
    this.controller.signal.throwIfAborted()
    q.set('ticket', ticket)
    const url = this.api.url.replace(/^http/, 'ws') + '/api/experimental/client-mcp?' + q
    const ws = this.ws = new WebSocket(url, { handshakeTimeout: 6500, maxPayload: 32 * 1024 * 1024 })
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { reject(Error('OpenCode не запросил инструменты холста')); this.close() }, 9000)
      const fail = () => {
        clearTimeout(timeout)
        reject(Error('Нет связи с Client MCP OpenCode'))
        const reconnect = this.ready && !this.controller.signal.aborted
        this.close()
        if (reconnect) this.onLoss()
      }
      ws.on('error', fail)
      ws.on('close', fail)
      ws.on('message', bytes => {
        let msg
        try { msg = JSON.parse(bytes) } catch { return }
        const { id, method, params } = msg
        if (id == null) return
        const reply = body => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ jsonrpc: '2.0', id, ...body }))
        }
        if (method === 'initialize') {
          reply({ result: {
            protocolVersion: params.protocolVersion, capabilities: { tools: {} },
            serverInfo: { name: this.name, version: '0.1.0' }
          } })
        } else if (method === 'tools/list') {
          reply({ result: { tools } })
          clearTimeout(timeout)
          this.ready = true
          resolve()
        } else if (method === 'ping') reply({ result: {} })
        else if (method === 'tools/call') {
          this.call(params).then(r => reply({ result: { content: asContent(r) } }))
            .catch(e => reply({ result: { isError: true, content: [{ type: 'text', text: e.message }] } }))
        } else reply({ error: { code: -32601, message: 'Unsupported method' } })
      })
    })
  }

  async call({ name, arguments: input = {} }) {
    if (!this.ready || input.target !== this.target)
      throw Error('Нет актуальной привязки к этому документу. Запроси новую команду из нужной вкладки Companion.')
    if (name === actions.name) return searchActions(input.query, this.controller.signal)
    if (!canvas.some(t => t.name === name)) throw Error('Неизвестная операция Figma')
    const { target, ...args } = input
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id)
        reject(Error('Нет ответа Figma. Перед повтором прочитай результат операции на холсте.'))
      }, 60000)
      this.pending.set(id, { resolve, reject, timeout })
      this.send('tool', { id, fileKey: this.fileKey, name, args, deadline: Date.now() + 55000 })
    })
  }

  result({ id, result, error }) {
    const entry = this.pending.get(id)
    if (!entry) return
    clearTimeout(entry.timeout)
    this.pending.delete(id)
    if (error) entry.reject(Error(error))
    else entry.resolve(result)
  }

  close() {
    if (this.controller.signal.aborted) return
    this.controller.abort()
    this.ready = false
    for (const id of this.pending.keys()) this.result({ id, error: 'Companion отключён. Проверь результат перед повтором.' })
    this.ws?.close()
  }
}
