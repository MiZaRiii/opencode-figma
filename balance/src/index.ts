import { Plugin } from "@opencode/plugin"
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { createActivation } from "./activation.js"
import { recovery } from "./recovery.js"
import { Balance } from "./rpc.js"
import { accountIdentity, badgeColor, blank, emptyLimits, parseCodexWindows, type ApiBalance, type Snapshot, type Subscription } from "./usage.js"
import { formatCountdown, upcomingReset } from "./view-state.js"

const DEEPSEEK_URL = "https://api.deepseek.com/user/balance"
const RATES_URL = "https://www.cbr-xml-daily.ru/daily_json.js"
const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage"
const CACHE_MS = 30_000
const CODEX_CLI = "codex-cli-read-only"
const OPENAI = "openai"

type Rates = { cny: number; usd: number; date: string }
type UsageData = Omit<Snapshot, "activeAccountId">
const FALLBACK_RATES: Rates = { cny: 12.34, usd: 82.45, date: "" }

const money = (currency: string, value: number) => {
  const amount = value.toFixed(2)
  if (currency === "CNY") return `¥${amount}`
  if (currency === "USD") return `$${amount}`
  if (currency === "EUR") return `€${amount}`
  return `${amount} ${currency}`
}

const rub = (value: number) => `${value.toFixed(2)} ₽`

function pickKey(credential: unknown) {
  if (!credential || typeof credential !== "object") return undefined
  const value = credential as Record<string, unknown>
  for (const field of ["key", "apiKey", "access", "token", "accessToken"]) {
    const candidate = value[field]
    if (typeof candidate === "string" && candidate.length > 0) return candidate
  }
}

function codexAccountId(raw: unknown) {
  try {
    const metadata = (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown> | undefined
    const id = metadata?.accountID ?? metadata?.account_id
    return typeof id === "string" && id ? id : undefined
  } catch {
    return undefined
  }
}

function balanceLines(snapshot: Snapshot) {
  const { api, accounts, updatedAt } = snapshot
  const lines: string[] = []
  if (api) lines.push(`DeepSeek — ${api.valueText}${api.valueSub ? ` (${api.valueSub})` : ""} · оплачивается по API`)
  const now = Date.now()
  for (const account of accounts) {
    const label = accounts.length > 1 && account.label !== "ChatGPT" ? ` · ${account.label}` : ""
    const plan = account.plan ? ` · План ${account.plan}` : ""
    const active = snapshot.activeAccountId === account.id ? " · Активен" : ""
    const value = (kind: "5h" | "week") => {
      const limit = account.limits[kind]
      return account.available && limit && (limit.resetAt == null || limit.resetAt > now) ? `${limit.percent}%` : "нет данных"
    }
    const countdown = updatedAt > 0 ? formatCountdown(upcomingReset(account.limits, "both", now), now) : ""
    lines.push(`GPT / Codex${label} — 5ч: ${value("5h")} · Неделя: ${value("week")}${active}${plan}${countdown ? ` · До сброса: ${countdown}` : ""}`)
  }
  return lines
}

export default Plugin.define({
  id: "balance",
  async setup(ctx) {
    let cached: UsageData | undefined
    let inFlight: Promise<UsageData> | undefined
    let cacheVersion = 0
    let ratesCache: Rates | undefined
    let ratesAt = 0

    const invalidate = () => {
      cacheVersion += 1
      cached = undefined
      inFlight = undefined
    }

    const readRates = async (): Promise<Rates> => {
      if (ratesCache && Date.now() - ratesAt < 6 * 3600_000) return ratesCache
      try {
        const response = await fetch(RATES_URL, { signal: AbortSignal.timeout(5_000) })
        if (!response.ok) return ratesCache ?? FALLBACK_RATES
        const payload = (await response.json()) as {
          Date?: string
          Valute?: Record<string, { Value?: number; Nominal?: number }>
        }
        const cny = payload.Valute?.CNY
        const usd = payload.Valute?.USD
        ratesCache = {
          cny: cny?.Value ? cny.Value / (cny.Nominal || 1) : FALLBACK_RATES.cny,
          usd: usd?.Value ? usd.Value / (usd.Nominal || 1) : FALLBACK_RATES.usd,
          date: typeof payload.Date === "string" ? payload.Date.slice(0, 10) : "",
        }
        ratesAt = Date.now()
        return ratesCache
      } catch {
        return ratesCache ?? FALLBACK_RATES
      }
    }

    const deepseek = async (rates: Promise<Rates>): Promise<ApiBalance | null> => {
      const key = process.env.DEEPSEEK_API_KEY
      const connection = key ? undefined : await ctx.integration.connection.active("deepseek")
      const credential = connection ? await ctx.integration.connection.resolve(connection) : undefined
      const apiKey = key ?? pickKey(credential)
      if (!apiKey) return null
      const response = await fetch(DEEPSEEK_URL, {
        headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) throw new Error("DeepSeek: баланс недоступен")
      const payload = (await response.json()) as {
        is_available?: boolean
        balance_infos?: { currency?: string; total_balance?: string }[]
      }
      const lines = (payload.balance_infos ?? []).flatMap((info) => {
        const total = Number(info.total_balance)
        return info.currency && info.total_balance?.trim() && Number.isFinite(total) ? [{ currency: info.currency, total }] : []
      })
      const primary = lines.find((line) => line.total > 0) ?? lines[0]
      if (!primary) throw new Error("DeepSeek: баланс недоступен")
      const exchange = await rates
      const rate = primary.currency === "CNY" ? exchange.cny : primary.currency === "USD" ? exchange.usd : undefined
      const original = money(primary.currency, primary.total)
      return {
        valueText: rate ? rub(primary.total * rate) : original,
        valueSub: rate ? original : "",
        available: payload.is_available !== false,
      }
    }

    const connections = async () => {
      const { data } = await ctx.integration.get({ integrationID: OPENAI, location: { directory: ctx.location.directory } })
      return data.connections.flatMap((connection) =>
        connection.type === "credential" && connection.method === "oauth" ? [connection] : [],
      )
    }

    const activeId = async (): Promise<string | null> => {
      const active = await ctx.integration.connection.active(OPENAI)
      return active?.type === "credential" && active.method === "oauth" ? active.id : null
    }

    const readCodexUsage = async (token: string, accountID: string | undefined) => {
      const response = await fetch(CODEX_USAGE_URL, {
        headers: {
          authorization: `Bearer ${token}`,
          ...(accountID ? { "chatgpt-account-id": accountID } : {}),
          "user-agent": "codex_cli_rs/0.0.0",
          accept: "application/json",
        },
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) return undefined
      return (await response.json()) as unknown
    }

    const subscription = (id: string, label: string, payload: unknown, switchable: boolean): Subscription => {
      const identity = accountIdentity(payload, label)
      const limits = payload ? parseCodexWindows(payload, Date.now()) : emptyLimits()
      return {
        id,
        ...identity,
        accent: identity.initial ? identity.accent ?? badgeColor(id) : null,
        limits,
        available: limits["5h"] !== null || limits.week !== null,
        switchable,
      }
    }

    const codexAccounts = async (): Promise<Subscription[]> => {
      const list = await connections()
      if (list.length) {
        return Promise.all(list.map(async (connection) => {
          const credential = await ctx.integration.connection.resolve(connection).catch(() => undefined)
          const hasAccess = credential?.type === "oauth" && typeof credential.access === "string" && !!credential.access
          const payload = hasAccess
            ? await readCodexUsage(credential.access, codexAccountId(credential.metadata)).catch(() => undefined)
            : undefined
          return subscription(connection.id, connection.label, payload, hasAccess && !connection.status)
        }))
      }
      // CLI data is informational: its auth file isn't an OpenCode connection.
      const home = process.env.CODEX_HOME ?? join(homedir(), ".codex")
      const raw = await readFile(join(home, "auth.json"), "utf8").catch(() => undefined)
      if (!raw) return []
      try {
        const { tokens } = JSON.parse(raw) as { tokens?: { access_token?: string; account_id?: string } }
        const payload = tokens?.access_token ? await readCodexUsage(tokens.access_token, tokens.account_id) : undefined
        return payload ? [subscription(CODEX_CLI, "Codex CLI", payload, false)] : []
      } catch {
        return []
      }
    }

    const loadUsage = async (): Promise<UsageData> => {
      const rates = readRates()
      const [api, codex, exchange] = await Promise.allSettled([deepseek(rates), codexAccounts(), rates] as const)
      const errors: string[] = []
      if (api.status === "rejected") errors.push("Не удалось обновить баланс DeepSeek.")
      if (codex.status === "rejected") errors.push("Не удалось получить список аккаунтов ChatGPT.")
      const rate = exchange.status === "fulfilled" ? exchange.value : FALLBACK_RATES
      return {
        updatedAt: Date.now(),
        rateText: `Курс ЦБ: ¥ ${rate.cny.toFixed(2)} · $ ${rate.usd.toFixed(2)}${rate.date ? ` · ${rate.date.split("-").reverse().join(".")}` : ""}`,
        error: errors.join(" "),
        api: api.status === "fulfilled" ? api.value : { valueText: "—", valueSub: "", available: false },
        accounts: codex.status === "fulfilled" ? codex.value : [],
      }
    }

    const read = async (fresh = false): Promise<Snapshot> => {
      let data: UsageData
      do {
        const version = cacheVersion
        if (!fresh && cached && Date.now() - cached.updatedAt < CACHE_MS) {
          data = cached
        } else {
          const request = (inFlight ??= loadUsage())
          try {
            data = await request
          } finally {
            if (inFlight === request) inFlight = undefined
          }
          if (version !== cacheVersion) continue
          cached = data
        }
        // Active state is read from OpenCode, never inferred from the quota cache.
        const activeAccountId = await activeId().catch(() => null)
        if (version === cacheVersion) return { ...data, activeAccountId }
      } while (true)
    }

    const handoff = recovery(ctx)
    const activateAccount = createActivation({
      connections: async () => Promise.all((await connections()).map(async (connection) => {
        const credential = !connection.status ? await ctx.integration.connection.resolve(connection).catch(() => undefined) : undefined
        return { id: connection.id, ready: credential?.type === "oauth" && !!credential.access }
      })),
      activeId,
      prepareSwitch: async (root) => {
        const batch = await handoff.snapshot(root as Parameters<typeof handoff.snapshot>[0])
        return batch ? () => handoff.save(batch) : null
      },
      activate: (credentialID) => ctx.credential.activate({ credentialID }),
      invalidate,
    })

    const registration = await ctx.rpc.register(Balance, {
      get: async (input) => read((input as { fresh?: boolean }).fresh === true),
      activateAccount: async (input, context) => {
        const { accountId, sessionID } = input as { accountId: string; sessionID?: string }
        if (sessionID && !/^ses_[A-Za-z0-9_-]+$/.test(sessionID)) {
          return context.error("unavailable", "Не удалось определить текущую сессию.", {})
        }
        const result = await activateAccount(accountId, sessionID)
        if (result.ok) {
          void registration.events.emit("changed", {}).catch(() => undefined)
          return { activeAccountId: result.activeAccountId }
        }
        const messages = {
          unavailable: "Аккаунт больше не подключён или требует повторного входа.",
          busy: "Занята другая задача OpenAI или уже идёт переключение.",
          unconfirmed: "Не удалось подтвердить смену аккаунта.",
        }
        return context.error(result.reason, messages[result.reason], {})
      },
    })

    const abort = new AbortController()
    await ctx.session.hook("prompt", async (input) => {
      if (!/^продолжай[.!…]?$/iu.test(input.prompt.text.trim())) return
      const status = await handoff.resume(input.sessionID).catch(() => "Статус восстановления неизвестен. Проверь дочерние сессии перед повтором.")
      if (status) input.prompt.text += `\n\nBalance: ${status}. Не создавай дубликаты.`
    })
    void (async () => {
      for await (const event of ctx.event.subscribe({
        types: ["session.execution.failed", "session.execution.interrupted", "session.execution.succeeded"],
        signal: abort.signal,
      })) {
        const error = event.type === "session.execution.failed" ? event.data.error : undefined
        const limit = !!error && (error.status === 429 || /usage.limit|quota|rate.limit|лимит/i.test(error.message))
        const reason = event.type === "session.execution.interrupted" ? event.data.reason : undefined
        await handoff.terminal(event.data.sessionID, limit, reason).catch(() => undefined)
      }
    })().catch(() => undefined)
    void (async () => {
      for await (const event of ctx.event.subscribe({ types: ["credential.switched", "credential.updated"], signal: abort.signal })) {
        if (event.data.integrationID !== OPENAI && event.data.integrationID !== "deepseek") continue
        invalidate()
        await registration.events.emit("changed", {}).catch(() => undefined)
      }
    })().catch(() => undefined)

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "balance",
        description: "Show the remaining prepaid API balance and remaining subscription allowance of the connected model providers, in rubles and in the original currency. Use when the user asks how much balance or credit is left, or after an 'Insufficient Balance' or limit error.",
        input: { type: "object", properties: {}, additionalProperties: false },
        execute: async () => {
          const snapshot = await read(true)
          const lines = balanceLines(snapshot)
          const text = [...lines, snapshot.rateText, snapshot.error].filter(Boolean).join("\n")
          return { content: text || "No connected provider balance available" }
        },
      })
    })

    await ctx.command.transform((editor) => {
      editor.add({
        name: "balance",
        description: "Show the remaining API balance and subscription limits",
        execute: async ({ sessionID }) => {
          const snapshot = await read(true)
          const lines = balanceLines(snapshot).map((line) => `- **${line}**`)
          await ctx.session.synthetic({
            sessionID,
            text: [...lines, snapshot.rateText, snapshot.error].filter(Boolean).join("\n") || "No connected provider balance available",
          })
        },
      })
    })

    return () => {
      abort.abort()
      invalidate()
    }
  },
})
