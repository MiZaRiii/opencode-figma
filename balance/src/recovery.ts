import { randomUUID } from "node:crypto"
import type { Plugin } from "@opencode/plugin"

type Host = Pick<Plugin.Context, "session" | "storage">
type Info = Awaited<ReturnType<Host["session"]["get"]>>
type ID = Info["id"]
type Child = { id: ID; start: number; agent: string; model: string; message: string }
type Batch = { children: Child[]; armed: boolean; expires: number }
const key = (id: string) => `handoff-${id}`
const retry = (id: string) => `retry-${id}`
// SDK versions expose either epoch milliseconds or Effect DateTime values.
const ms = (t: unknown) => typeof t === "number" ? t : Number((t as { epochMilliseconds?: number })?.epochMilliseconds ?? 0)
const busy = (s: Info) => ms(s.time.busy) > ms(s.time.idle)
const live = (s: Info) => !s.time.archived && s.model?.providerID === "openai"
const ttl = 24 * 3600_000

export function recovery({ session, storage }: Host) {
  // Serialize a late terminal event with the user's continuation, not with model execution.
  const locks = new Map<string, Promise<unknown>>()
  async function run<T>(id: ID, fn: () => Promise<T>) {
    const next = Promise.resolve(locks.get(id)).catch(() => {}).then(fn)
    locks.set(id, next)
    try { return await next } finally { if (locks.get(id) === next) locks.delete(id) }
  }

  async function snapshot(root?: ID) {
    const parent = root ? await session.get({ sessionID: root }) : undefined
    const allowed = parent && !parent.parentID && live(parent) ? parent.id : undefined
    const children: Child[] = []
    let cursor
    do {
      const page = await session.list({ limit: 100, archived: false, cursor })
      for (const s of page.data) {
        if (s.model?.providerID === "deepseek") continue
        const child = allowed && s.parentID === allowed && live(s)
        if (busy(s) && !child && s.id !== allowed && (!s.model || live(s))) return null
        if (!child || !s.time.busy || !s.agent || !s.model) continue
        const start = ms(s.time.busy)
        if (!busy(s) && !(s.outcome === "failed" && ms(s.time.idle) > Date.now() - ttl &&
          await storage.get(retry(s.id)) === start)) continue
        children.push({ id: s.id, start, agent: s.agent, model: s.model.id, message: `msg_${randomUUID().replaceAll("-", "")}` })
      }
      cursor = page.cursor.next
    } while (cursor)
    return { root: allowed, children }
  }

  async function save(batch: Awaited<ReturnType<typeof snapshot>>) {
    const root = batch?.root
    if (!batch || !root) return
    await run(root, () => batch.children.length
      ? storage.set(key(root), { children: batch.children, armed: false, expires: Date.now() + ttl })
      : storage.remove(key(root)))
  }

  async function resume(root: ID, eventChild?: ID) {
    return run(root, async () => {
      const batch = await storage.get(key(root)) as Batch | undefined
      if (!batch || (eventChild && (!batch.armed || !batch.children.some(c => c.id === eventChild)))) return ""
      const parent = await session.get({ sessionID: root })
      if (batch.expires < Date.now() || parent.parentID || !live(parent) || parent.agent === "plan") {
        await storage.remove(key(root))
        return ""
      }
      const pending: Child[] = [], report: string[] = []
      for (const c of batch.children) {
        if (eventChild && c.id !== eventChild) { pending.push(c); continue }
        try {
          const s = await session.get({ sessionID: c.id })
          if (!live(s) || s.parentID !== root || s.agent !== c.agent || s.model?.id !== c.model ||
              ms(s.time.busy) !== c.start) continue
          if (busy(s)) {
            pending.push(c)
            report.push(`${c.id} работает`)
          } else if (s.outcome === "failed" ||
              (s.outcome === "interrupted" && await storage.get(retry(s.id)) === c.start)) {
            // Reuse the stored session, including its role, model, tool history and parent.
            await session.prompt({
              sessionID: c.id, id: c.message as `msg_${string}`,
              text: "Продолжи исходную подзадачу после смены аккаунта с последнего подтверждённого шага. Сверь фактическое состояние. Не повторяй выполненные действия. При неопределённом результате внешней записи сначала проверь его.",
            })
            report.push(`${c.id} возобновлена`)
          }
        } catch {
          pending.push(c)
          report.push(`${c.id} статус не подтверждён, проверь перед повтором`)
        }
      }
      if (pending.length) await storage.set(key(root), { ...batch, armed: true, children: pending })
      else await storage.remove(key(root))
      return report.join("; ")
    })
  }

  async function terminal(id: ID, limit: boolean, reason?: string) {
    const s = await session.get({ sessionID: id })
    if (!s.parentID || !live(s) || busy(s)) return
    const interrupted = s.outcome === "interrupted" && (reason === "shutdown" || reason === "inactivity")
    if (((limit && s.outcome === "failed") || interrupted) && s.time.busy) await storage.set(retry(id), ms(s.time.busy))
    else await storage.remove(retry(id))
    await resume(s.parentID, id)
  }
  return { snapshot, save, resume, terminal }
}
