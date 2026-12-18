import type { LimitKind, Limits } from "./view-state.js"

export type Subscription = {
  id: string
  label: string
  initial: string | null
  accent: string | null
  plan: string
  limits: Limits
  available: boolean
  switchable: boolean
}

export type ApiBalance = {
  valueText: string
  valueSub: string
  available: boolean
}

export type Snapshot = {
  updatedAt: number
  rateText: string
  error: string
  api: ApiBalance | null
  accounts: Subscription[]
  activeAccountId: string | null
}

export const emptyLimits = (): Limits => ({ "5h": null, week: null })
export const blank: Snapshot = {
  updatedAt: 0,
  rateText: "",
  error: "",
  api: null,
  accounts: [],
  activeAccountId: null,
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined)
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

function duration(value: Record<string, unknown>) {
  const seconds = number(value.limit_window_seconds) ?? number(value.window_seconds)
  const minutes = number(value.window_minutes) ?? number(value.windowMinutes)
  return seconds ?? (minutes === undefined ? undefined : minutes * 60)
}

export function parseCodexWindows(payload: unknown, now: number): Limits {
  const root = record(payload)
  const usage = record(root.rate_limit ?? root.rate_limits ?? root.usage ?? root)
  const result = emptyLimits()
  const windows = [
    ["5h", usage.five_hour],
    ["week", usage.weekly],
    ["5h", usage.primary_window ?? usage.primary],
    ["week", usage.secondary_window ?? usage.secondary],
  ] as const
  for (const [fallback, raw] of windows) {
    const window = record(raw)
    const used = number(window.used_percent) ?? number(window.usedPercent)
    if (used === undefined || used < 0 || used > 100) continue
    const seconds = duration(window)
    const kind: LimitKind | undefined =
      seconds === undefined ? fallback : seconds === 18_000 ? "5h" : seconds === 604_800 ? "week" : undefined
    if (!kind || result[kind]) continue
    const at = number(window.reset_at) ?? number(window.resetAt) ?? number(window.resets_at) ?? number(window.resetsAt)
    const after = number(window.reset_after_seconds)
    const resetAt = at !== undefined && at > 0
      ? at > 1e12 ? at : at * 1000
      : after !== undefined && after >= 0 ? now + after * 1000 : null
    result[kind] = { percent: 100 - Math.round(used), resetAt }
  }
  return result
}

function maskEmail(value: string): string {
  const parts = /^([^@\s]+)@([^@\s]+)$/.exec(value)
  if (!parts) return ""
  const [, local, domain] = parts
  const chars = Array.from(local!)
  const first = chars[0]
  const last = chars.at(-1)
  // Some saved labels are already masked and don't contain the final character.
  return `${first}***${chars.length > 1 && last !== "*" ? last : ""}@${domain}`
}

export function accountIdentity(payload: unknown, connectionLabel: string) {
  const root = record(payload)
  const profile = record(root.profile)
  const name = text(profile.name) || text(root.name) || text(root.display_name)
  const label = connectionLabel.trim()
  const generic = /^(?:openai|chatgpt|codex(?: cli)?|oauth|аккаунт|account)(?:\s*#?\d+)?$/i
  const displayName = name && !name.includes("@") && !generic.test(name)
    ? name
    : label && !label.includes("@") && !generic.test(label) ? label : ""
  const first = displayName ? Array.from(displayName)[0]?.toLocaleUpperCase("ru") : undefined
  const masked = maskEmail(text(root.email)) || maskEmail(text(profile.email)) || maskEmail(label)
  const color = text(profile.accent_color) || text(root.accent_color)
  const plan = text(root.plan_type)
  return {
    label: masked || displayName || "ChatGPT",
    initial: first && /^[\p{L}\p{N}]$/u.test(first) ? first : null,
    accent: /^#[\da-f]{6}$/i.test(color) ? color : null,
    plan: plan ? plan[0].toUpperCase() + plan.slice(1) : "",
  }
}

export function badgeColor(id: string): string {
  const palette = ["#22846d", "#8756bd", "#3472ac", "#a45c38", "#a04479", "#487b40"]
  let hash = 0
  for (const char of id) hash = (Math.imul(hash, 31) + (char.codePointAt(0) ?? 0)) >>> 0
  return palette[hash % palette.length]!
}
