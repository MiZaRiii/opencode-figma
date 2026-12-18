export type LimitKind = "5h" | "week"
export type DisplayMode = "both" | LimitKind
export type DisplayCycle = { first: LimitKind; mode: LimitKind }
export type Limit = { percent: number; resetAt: number | null }
export type Limits = Record<LimitKind, Limit | null>

export function stableAccountOrder(previousIds: readonly string[], incoming: readonly { id: string }[]): string[] {
  const remaining = new Set(incoming.map((account) => account.id))
  return [...previousIds.filter((id) => remaining.delete(id)), ...remaining]
}

export function hasAccountChoice(accounts: readonly { switchable: boolean }[]): boolean {
  return accounts.filter((account) => account.switchable).length >= 2
}

export function advanceDisplay(cycle: DisplayCycle | undefined, first: LimitKind = "5h"): DisplayCycle | undefined {
  if (!cycle) return { first, mode: first }
  if (cycle.mode !== cycle.first) return undefined
  return { first: cycle.first, mode: cycle.first === "5h" ? "week" : "5h" }
}

export function displayMode(pinned: DisplayMode, hovered: LimitKind | null | undefined): DisplayMode {
  return pinned === "both" ? hovered ?? "both" : pinned
}

export function upcomingReset(limits: Limits, mode: DisplayMode, now: number): number | null {
  const candidates = mode === "both" ? [limits["5h"], limits.week] : [limits[mode]]
  const future = candidates.flatMap((limit) => (limit?.resetAt != null && limit.resetAt > now ? [limit.resetAt] : []))
  return future.length ? Math.min(...future) : null
}

export function formatCountdown(resetAt: number | null, now: number): string {
  if (resetAt == null || resetAt <= now) return ""
  const minutes = Math.ceil((resetAt - now) / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return `${days}д ${hours}ч`
  if (hours > 0) return `${hours}ч ${minutes % 60}м`
  return `${minutes}м`
}
