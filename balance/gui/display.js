const ui = require("@opencode/ui")
const labels = { "5h": "5ч", week: "Нед" }
const kinds = ["5h", "week"]

function limits(account, now) {
  const live = x => x && (x.resetAt == null || x.resetAt > now) ? x : null
  return { "5h": live(account.limits["5h"]), week: live(account.limits.week) }
}

function countdown(values, pinned, now) {
  const resets = (pinned ? [pinned] : kinds).map(k => values[k]?.resetAt).filter(t => t > now)
  if (!resets.length) return ""
  const minutes = Math.ceil((Math.min(...resets) - now) / 60000)
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) return `${Math.floor(hours / 24)}д ${hours % 24}ч`
  return hours ? `${hours}ч ${minutes % 60}м` : `${minutes}м`
}

const percent = value => value ? `${value.percent}%` : "—"
/** @returns {Tone | undefined} */
const tone = n => n <= 5 ? "danger" : n <= 15 ? "warning" : undefined

/** @returns {ComposerPillView} */
function pill(s, provider, now) {
  const base = { icon: "limits", title: "Оставшиеся лимиты и баланс API" }
  if (s.api && (provider === "deepseek" || (!provider && !s.accounts.length))) {
    return { ...base, label: `API ${s.api.valueText}`, tone: s.api.available ? undefined : "danger" }
  }
  const active = s.accounts.find(a => a.id === s.active)
  if (active && (!provider || ["openai", "chatgpt", "codex"].includes(provider))) {
    const values = limits(active, now)
    const pin = s.pins.get(active.id)
    const label = (pin ? [pin] : kinds).map(k => `${labels[k]} ${percent(values[k])}`).join(" · ")
    return { ...base, label, tone: tone(Math.min(...kinds.map(k => values[k]?.percent ?? 100))) }
  }
  return { ...base, label: "Лимиты" }
}

const hint = text => ui.text(text, { size: 11, color: "text-muted", truncate: true })

/** @param {View} view */
function menu(view, s, name, now, actions) {
  const locked = Boolean(s.busy || s.pending)
  const children = [
    ui.row({ w: "full", align: "center", gap: 6 }, [
      ui.text(`Лимиты · ${name}`, { grow: 1, minW: 0, truncate: true, weight: "medium", size: 13 }),
      ui.button({ key: "balance-refresh", text: s.busy ? "Обновляем…" : "Обновить",
        size: "small", variant: "ghost", disabled: locked, onPress: view.Handler(actions.refresh) }),
    ]),
  ]
  const rows = []
  if (s.api) {
    rows.push(ui.row({ key: "balance-api", w: "full", align: "center", justify: "between", shrink: false }, [
      ui.col({ gap: 2 }, [ui.text("DeepSeek", { size: 13 }), hint("Оплата по API")]),
      ui.col({ align: "end", gap: 2 }, [
        ui.text(s.api.valueText, { size: 13, tabular: true, color: s.api.available ? "text-chrome" : "status-danger" }),
        ...(s.api.valueSub ? [hint(s.api.valueSub)] : []),
      ]),
    ]))
  }
  const choices = s.accounts.filter(a => a.switchable).length >= 2
  s.accounts.forEach((a, index) => {
    const active = s.active === a.id
    const values = limits(a, now)
    const pin = s.pins.get(a.id)
    const time = countdown(values, pin, now)
    const label = a.label === "ChatGPT" ? "" : a.label
    const title = ["ChatGPT", a.plan].filter(Boolean).join(" · ")
    const canPick = choices && a.switchable && !active
    const left = ui.col({ grow: 1, minW: 0, gap: 2 }, [
      ui.text(title, { size: 12, truncate: true, weight: active ? "semibold" : "regular" }),
      ...(label ? [ui.text(label, { size: 11, truncate: true, color: "text-weak", help: label })] : []),
      hint(time ? `До сброса: ${time}` : a.available ? "До сброса: —" : "Лимиты недоступны"),
    ])
    const meters = kinds.map(k => {
      const value = values[k]
      const level = tone(value?.percent ?? 100)
      const reset = countdown(values, k, now)
      const text = `${labels[k]} ${percent(value)}`
      return ui.row({
        key: `balance-${index}-${k}`, w: 96, h: 24, px: 5, gap: 5, align: "center", radius: 5,
        role: "button", focusable: true, cursor: "pointer", hover: "surface-hover",
        fill: pin === k ? "surface-selected" : undefined, opacity: pin && pin !== k ? .55 : 1,
        label: `${text} · ${pin === k ? "Показать оба лимита" : "Закрепить"}`,
        help: (reset ? `До сброса: ${reset}. ` : "") + (pin === k ? "Показать оба лимита" : "Закрепить на кнопке"),
        onPress: view.Handler(() => actions.pin(a.id, k)),
      }, [
        ui.progressCircle({ percentage: value?.percent ?? 0, size: 14, strokeWidth: 2,
          progress: level === "danger" ? "status-danger" : level === "warning" ? "status-warning" : "text-chrome" }),
        ui.text(labels[k], { size: 11, color: "text-weak" }),
        ui.text(percent(value), { grow: 1, size: 12, textAlign: "end", tabular: true }),
      ])
    })
    if (rows.length) rows.push(ui.divider({ color: "border-weak", shrink: false }))
    const pick = active ? "Активен" : canPick ? "Выбрать" : "Только просмотр"
    rows.push(ui.row({ key: `balance-row-${index}`, w: "full", align: "center", gap: 7, shrink: false }, [
      ui.button({
        key: `balance-pick-${index}`, size: "small", w: 28, variant: canPick ? "outline" : "ghost",
        text: s.pending === a.id ? "…" : active ? "✓" : canPick ? "○" : "–",
        disabled: !canPick || locked, label: `${pick}: ${label || title}`, help: pick,
        onPress: view.Handler(() => actions.select(a)),
      }),
      left, ui.col({ w: 96, gap: 2 }, meters),
    ]))
  })
  if (rows.length) children.push(ui.col({ w: "full", maxH: 250, scrollY: true, gap: 8 }, rows))
  for (const msg of [s.warning, s.error]) {
    if (msg) children.push(ui.text(msg, { size: 12, color: "status-warning", wrap: true }))
  }
  if (!rows.length && !s.error) children.push(hint(s.busy ? "Загружаем…" : "Нет доступных данных."))
  if (s.rate && s.api) children.push(hint(s.rate))
  return ui.col({ key: "balance-menu", w: "full", pad: 8, gap: 10 }, children)
}

module.exports = { pill, menu }
