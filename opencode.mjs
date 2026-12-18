import { existsSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { Service } from '@opencode/client/service'
import { OpenCode } from '@opencode/client'

const compatible = version => version.startsWith('2.')

export async function discover() {
  let endpoint = await Service.discover({ version: compatible })
  if (!endpoint) {
    const cliDir = join(process.env.APPDATA, 'ai.opencode.desktop/cli')
    const bins = existsSync(cliDir) ? readdirSync(cliDir).filter(v => /^2\.\d+\.\d+-/.test(v))
      .sort((a,b) => b.localeCompare(a, 'en', { numeric: true }))
      .map(v => join(cliDir, v, 'opencode-cli.exe')) : []
    const cli = bins.find(existsSync) || 'opencode'
    endpoint = await Service.ensure({ version: compatible, command: [cli, 'serve', '--service'] })
  }
  return new Api(endpoint)
}

export const locationQuery = directory => new URLSearchParams({ 'location[directory]': directory })
export const sessionPath = id => '/api/session/' + encodeURIComponent(id)
export const modelRef = ({ providerID, modelID, variant }) => ({ providerID, id: modelID, ...(variant ? { variant } : {}) })
export const modelUI = m => m && ({ providerID: m.providerID, modelID: m.id, variant: m.variant })

export function validModel(models, ref) {
  const m = models.find(m => m.providerID === ref?.providerID && m.modelID === ref.modelID)
  return !!m && (!ref.variant || m.variants.includes(ref.variant))
}

export function publicMessages(rows) {
  // Only user-visible text. Do not forward tool payloads, provider data or reasoning.
  return rows.flatMap(row => {
    if (row.type === 'assistant') {
      const text = row.content.filter(x => x.type === 'text').map(x => x.text).join('\n')
      const body = [text, row.error?.message].filter(Boolean).join('\n')
      return body ? [{ id: row.id, role: 'assistant', text: body }] : []
    }
    if (row.type !== 'user') return []
    const text = row.metadata?.companion === true ? row.text.split('\n\n<figma-companion>')[0] : row.text
    return [{ id: row.id, role: 'user', text }]
  })
}

function formUI(form) {
  if (!form) return null
  return {
    id: form.id, title: form.title,
    fields: form.fields.filter(f => !f.hidden).map(f => ({
      id: f.key, label: f.title || f.key, description: f.description,
      type: f.type === 'integer' ? 'number' : f.type === 'string' && f.options?.length ? 'select' : f.type,
      options: f.options, custom: f.custom
    }))
  }
}

export class Api {
  constructor(endpoint) {
    this.url = endpoint.url.replace(/\/$/, '')
    this.headers = Service.headers(endpoint)
    this.client = OpenCode.make({ baseUrl: this.url, headers: this.headers })
  }

  async request(path, body, headers = {}) {
    const r = await fetch(this.url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...this.headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000), redirect: 'error'
    })
    if (r.status === 204) return
    const json = await r.json()
    if (!r.ok) throw Error(`OpenCode ${r.status}: ${String(json.message || json.error?.message || json.type || 'ошибка запроса').slice(0, 400)}`)
    return json?.data ?? json
  }

  async projects(fallback) {
    const projects = await this.request('/api/project')
    const paths = new Set([fallback])
    for (const p of projects) {
      for (const path of [p.canonical, ...(p.sandboxes || [])]) {
        if (typeof path === 'string' && path && existsSync(path)) paths.add(path)
      }
    }
    const dirs = [...paths]
    return dirs.map(directory => {
      const name = basename(directory)
      return { name: dirs.filter(d => basename(d) === name).length > 1 ? directory : name || directory, directory }
    })
  }

  async project(directory) {
    const loc = locationQuery(directory)
    const [sessions, all, preferred] = await Promise.all([
      this.request('/api/session?' + new URLSearchParams({ directory, limit: 100, parentID: 'null', order: 'desc', archived: false })),
      this.request('/api/model?' + loc), this.request('/api/model/default?' + loc)
    ])
    const models = all.filter(m => m.enabled && m.type === 'chat').map(m => ({
      ...modelUI(m), name: `${m.name || m.id} · ${m.providerID}`, variants: (m.variants || []).map(v => v.id)
    }))
    const def = modelUI(preferred)
    return {
      directory, models, model: validModel(models, def) ? def : models[0],
      sessions: sessions.map(s => ({ id: s.id, title: s.title || 'Без названия' }))
    }
  }

  async waiting(id) {
    const path = sessionPath(id)
    const [[p], [form]] = await Promise.all([this.request(path + '/permission'), this.request(path + '/form')])
    return {
      permission: p ? { id: p.id, title: p.message || p.action, detail: p.resources.join('\n') } : null,
      form: formUI(form)
    }
  }

  async history(id) {
    const path = sessionPath(id)
    const [s, rows, active, pending] = await Promise.all([
      this.request(path), this.request(path + '/message?limit=60&order=desc'),
      this.request('/api/session/active'), this.waiting(id)
    ])
    return {
      directory: s.location.directory, model: modelUI(s.model), title: s.title, busy: !!active[id],
      messages: publicMessages(rows.reverse()), ...pending
    }
  }
}
