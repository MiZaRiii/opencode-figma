const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const home = "https://www.figma.com/files/recents-and-sharing"
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const anchors = ["tl", "tc", "tr", "ml", "mr", "bl", "bc", "br"]
const xAlign = { l: "start", c: "center", r: "end" }
const yAlign = { t: "start", m: "center", b: "end" }
const narrowAt = 822

// Floating card geometry, in the same logical points the Rune shell lays out in.
const CARD_MIN_W = 380
const CARD_MIN_H = 360
const CARD_AREA_MIN_W = 820
const CARD_AREA_MIN_H = 500
const TOOLBAR_H = 36
const HANDLE_T = 6   // edge resize strip thickness
const HANDLE_C = 12  // corner resize square
const CHAT_RATIO = 0.42
const CHAT_MIN = 180
const FIGMA_MIN = 160

function anchorPos(anchor, box) {
  const { pad, width, height, w, h } = box
  const x = anchor[1] === "l" ? pad : anchor[1] === "r" ? width - w - pad : (width - w) / 2
  const y = anchor[0] === "t" ? pad : anchor[0] === "b" ? height - h - pad : (height - h) / 2
  return { x, y }
}

function sizeOr(value, fallback) {
  const n = +value
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function handleSpec(edge) {
  const T = HANDLE_T, C = HANDLE_C
  const pin = {}
  let w = 0, h = 0, cursor = "default"
  if (edge === "n") { pin.left = C; pin.right = C; pin.top = 0; h = T; cursor = "ns-resize" }
  if (edge === "s") { pin.left = C; pin.right = C; pin.bottom = 0; h = T; cursor = "ns-resize" }
  if (edge === "w") { pin.top = C; pin.bottom = C; pin.left = 0; w = T; cursor = "ew-resize" }
  if (edge === "e") { pin.top = C; pin.bottom = C; pin.right = 0; w = T; cursor = "ew-resize" }
  if (edge === "nw") { pin.left = 0; pin.top = 0; w = C; h = C; cursor = "nwse-resize" }
  if (edge === "ne") { pin.right = 0; pin.top = 0; w = C; h = C; cursor = "nesw-resize" }
  if (edge === "sw") { pin.left = 0; pin.bottom = 0; w = C; h = C; cursor = "nesw-resize" }
  if (edge === "se") { pin.right = 0; pin.bottom = 0; w = C; h = C; cursor = "nwse-resize" }
  return { pin, w: w || undefined, h: h || undefined, cursor }
}

module.exports = plugin.defineWindow((ctx) => {
  const embeds = ctx.GetService("Embeds")
  const tabs = ctx.GetService("Tabs")
  const changed = ctx.CreateSignal()
  const store = ctx.GetService("Store").Value("layout", { width: 0, anchor: "bl", mode: "dock", cardW: 0, cardH: 0 })
  const saved = store.Get() || {}
  let visible = false
  let mode = ["dock", "focus", "floating"].includes(saved.mode) ? saved.mode : "dock"
  let embed = null
  let starting = false
  let failure = ""
  let width = saved.width || 0                                        // dock divider width
  let anchor = anchors.includes(saved.anchor) ? saved.anchor : "bl"
  let cardW = sizeOr(saved.cardW, 460)
  let cardH = sizeOr(saved.cardH, 620)
  let free = null                                                    // absolute card origin during a gesture
  let gesture = null                                                 // active move/resize/dock drag
  let owner = null
  let viewport = { width: 1200, height: 750 }
  const activeTab = () => tabs.List().find(t => t.active)

  function invalidate() { changed.Fire() }
  function remember() { store.Set({ width, anchor, mode, cardW, cardH }) }
  function close() {
    visible = false
    owner = null
    gesture = null
    free = null
    invalidate()
  }
  function open() {
    owner = activeTab() || { id: tabs.Open({}) }
    visible = true
    invalidate()
    if (embed || starting) return
    starting = true
    failure = ""
    task.spawn(async () => {
      try {
        if (!embeds.Available()) throw new Error("Браузер Rune недоступен")
        embed = await embeds.CreateAsync({ url: home, title: "Figma", backgroundColor: "bg-base" })
      } catch (e) {
        failure = String(e)
      } finally {
        starting = false
        invalidate()
      }
    })
  }
  function toggle() { if (visible) close(); else open() }
  function switchMode(next) {
    gesture = null
    free = null
    mode = next
    remember()
    invalidate()
  }
  function retry() {
    if (embed && !["unavailable", "closed"].includes(embeds.State(embed).status)) return embeds.Reload(embed)
    if (embed) embeds.Close(embed)
    embed = null
    open()
  }
  embeds.Changed.Connect(id => { if (id === embed && visible) invalidate() })
  tabs.Changed.Connect(() => {
    if (!visible || !owner) return
    const next = activeTab()
    // The first send replaces the draft's tab id with the new session id.
    if (next && (next.id === owner.id ||
        (owner.kind === "draft" && next.kind === "session" && next.directory === owner.directory &&
         next.server === owner.server && !tabs.List().some(t => t.id === owner.id)))) {
      owner = next
    } else close()
  })

  ctx.AddCommand({ id: "toggle", title: "Figma", bind: "mod+alt+f", slash: { name: "mizari" }, run: toggle })
  ctx.AddTitlebarItem({
    id: "figma",
    show: () => ({ label: "Figma", icon: "figma", pressed: visible }),
    run: toggle,
  })

  function showChat() {
    if (viewport.width < narrowAt) close()
    else switchMode("dock")
    ctx.GetService("Composer").Focus()
  }

  function toolbar(view, focus, state) {
    const button = (key, icon, label, action, disabled) => ui.iconButton({
      key: "figma-" + key, label, help: label, icon, size: "small", variant: "ghost-muted",
      disabled: !!disabled, onPress: view.Handler(action),
    })
    return ui.row({ h: 36, w: "full", px: 6, align: "center", gap: 3 }, [
      button("back", "chevron-left", "Назад", () => embeds.Back(embed), !state.canGoBack),
      button("forward", "chevron-right", "Вперёд", () => embeds.Forward(embed), !state.canGoForward),
      button("reload", "refresh", "Обновить", retry, starting),
      ui.row({ grow: 1, shrink: true, minW: 0, gap: 6, align: "center", justify: "center" }, [
        ui.icon("figma", { size: 15 }),
        ui.text(state.title || "Figma", { size: 12, color: "text-base", truncate: true, shrink: true }),
      ]),
      ui.button({ key: "figma-home", text: "Файлы", variant: "ghost-muted", size: "small",
        disabled: !embed, onPress: view.Handler(() => embeds.Navigate(embed, home)) }),
      ...(focus ? [] : [ui.button({ key: "figma-float", text: "Карточка", variant: "ghost-muted", size: "small",
        onPress: view.Handler(() => switchMode("floating")) })]),
      ui.button({ key: "figma-mode", text: focus ? "Чат" : "Свернуть чат", variant: "ghost-muted", size: "small",
        onPress: view.Handler(focus ? showChat : () => switchMode("focus")) }),
      button("close", "close", "Закрыть Figma", close),
    ])
  }
  function editor(view, focus) {
    const state = embed ? embeds.State(embed) : {}
    const error = failure || state.error || (["closed", "unavailable"].includes(state.status) ? "Браузер Rune недоступен" : "")
    const body = embed && !error
      ? ui.embed({ key: "figma-editor", embed, grow: 1, w: "full", minH: 0, radius: 9, label: "Figma" })
      : ui.col({ w: "full", grow: 1, gap: 12, pad: 16, center: true }, [
          ui.text(error || "Открываю Figma…", { size: 13, wrap: true, color: "text-weak" }),
          ...(error ? [ui.button({ text: "Повторить", onPress: view.Handler(retry) })] : []),
        ])
    return ui.col({ key: "figma-frame", grow: 1, minW: 0, minH: 0, h: "full",
      fill: "bg-base", radius: 10, clip: true }, [toolbar(view, focus, state), body])
  }

  function split(view, available) {
    const limit = Math.max(380, available - 440)
    const actual = clamp(width || Math.round(available * .58), 380, limit)
    const drag = ev => {
      if (ev.phase === "down") gesture = { kind: "dock", old: width, x: ev.x, size: actual }
      if (!gesture || gesture.kind !== "dock") return
      if (ev.phase === "move") {
        // Rune reports x relative to the moving handle, not to the window.
        width = clamp(Math.round(gesture.size - (ev.x - gesture.x)), 380, limit)
        gesture.size = width
        invalidate()
      } else if (ev.phase === "up") {
        if (ev.cancelled) width = gesture.old
        else remember()
        gesture = null
        invalidate()
      }
    }
    return ui.row({ key: "figma-split", w: actual, h: "full", pr: 8, pb: 8 }, [
      ui.col({ key: "figma-divider", w: 10, h: "full", center: true, cursor: "col-resize",
        onDrag: view.Handler(drag), dragAxis: "x", label: "Ширина Figma" }, [
        ui.col({ w: 3, h: 32, radius: 2, fill: "border-strong" }, []),
      ]),
      editor(view, false),
    ])
  }

  function compact(view) {
    const move = ev => {
      if (ev.phase === "down") {
        const w = Math.max(0, viewport.width - 16 - 24 - 116)
        const h = Math.max(0, viewport.height - 8 - 36 - 24 - 36)
        const points = anchors.map(a => ({
          a, x: "lcr".indexOf(a[1]) * w / 2, y: "tmb".indexOf(a[0]) * h / 2,
        }))
        const from = points.find(p => p.a === anchor)
        gesture = { kind: "pill", points, from, w, h, x: ev.x, y: ev.y, dx: 0, dy: 0 }
      }
      const d = gesture
      if (!d || d.kind !== "pill") return
      if (ev.phase === "move") {
        d.dx = clamp(d.dx + ev.x - d.x, -d.from.x, d.w - d.from.x)
        d.dy = clamp(d.dy + ev.y - d.y, -d.from.y, d.h - d.from.y)
      } else if (ev.phase === "up") {
        if (!ev.cancelled) {
          const dist = p => (p.x - d.from.x - d.dx) ** 2 + (p.y - d.from.y - d.dy) ** 2
          anchor = d.points.reduce((best, p) => dist(p) < dist(best) ? p : best, d.from).a
          remember()
        }
        gesture = null
      }
      invalidate()
    }
    return ui.col({ pin: { left: 12, top: 48, right: 12, bottom: 12 },
      align: xAlign[anchor[1]], justify: yAlign[anchor[0]] }, [
      ui.row({ key: "figma-pill", w: 116, h: 36, radius: 18, fill: "surface-1", shadow: "floating",
        border: "border-strong", borderWidth: 1, align: "center",
        offset: gesture && gesture.kind === "pill" ? { x: gesture.dx, y: gesture.dy } : {} }, [
        ui.col({ key: "figma-grip", w: 32, h: 34, center: true, cursor: "grab", label: "Переместить",
          onDrag: view.Handler(move) }, [ui.text("⠿", { size: 16, color: "text-weak" })]),
        ui.row({ key: "figma-chat", grow: 1, h: 32, radius: 16, center: true, role: "button",
          label: "Открыть чат", hover: "surface-hover", onPress: view.Handler(showChat) },
          [ui.text("Чат", { size: 13, weight: "medium", color: "text-strong" })]),
      ]),
    ])
  }

  // ---- Floating card (native chat + Figma) ------------------------------------------------

  // Current card box inside `area`. `free` pins an absolute origin while a gesture (or a
  // resize from an unanchored edge) is in progress; otherwise the box follows `anchor`.
  function cardGeometry(area) {
    const pad = Math.min(16, Math.floor(Math.min(area.width, area.height) / 28))
    const maxW = Math.max(0, area.width - pad * 2)
    const maxH = Math.max(0, area.height - pad * 2)
    const w = clamp(cardW, Math.min(CARD_MIN_W, maxW), maxW)
    const h = clamp(cardH, Math.min(CARD_MIN_H, maxH), maxH)
    const base = anchorPos(anchor, { pad, width: area.width, height: area.height, w, h })
    const x = clamp(free ? free.x : base.x, pad, Math.max(pad, area.width - pad - w))
    const y = clamp(free ? free.y : base.y, pad, Math.max(pad, area.height - pad - h))
    return { pad, w, h, x, y }
  }

  // Nearest of the eight anchors for a free origin, used to snap on release.
  function snapAnchor(area, pad, w, h, x, y) {
    let best = anchor, bestD = Infinity
    for (const a of anchors) {
      const p = anchorPos(a, { pad, width: area.width, height: area.height, w, h })
      const d = (p.x - x) ** 2 + (p.y - y) ** 2
      if (d < bestD) { bestD = d; best = a }
    }
    return best
  }

  function moveCard(ev, area) {
    const g = gesture
    if (ev.phase === "down") {
      gesture = { kind: "move", x0: ev.x, y0: ev.y, base: cardGeometry(area) }
    } else if (g && g.kind === "move" && ev.phase === "move") {
      const b = g.base
      free = {
        x: clamp(b.x + ev.x - g.x0, b.pad, Math.max(b.pad, area.width - b.pad - b.w)),
        y: clamp(b.y + ev.y - g.y0, b.pad, Math.max(b.pad, area.height - b.pad - b.h)),
      }
    } else if (g && g.kind === "move" && ev.phase === "up") {
      if (!ev.cancelled && free) {
        const b = g.base
        const x = clamp(free.x, b.pad, Math.max(b.pad, area.width - b.pad - b.w))
        const y = clamp(free.y, b.pad, Math.max(b.pad, area.height - b.pad - b.h))
        anchor = snapAnchor(area, b.pad, b.w, b.h, x, y)
        remember()
      }
      free = null
      gesture = null
    } else return
    invalidate()
  }

  function resizeCard(ev, edge, area) {
    const g = gesture
    if (ev.phase === "down") {
      const b = cardGeometry(area)
      gesture = { kind: "resize", edge, x0: ev.x, y0: ev.y, base: b, w: b.w, h: b.h, x: b.x, y: b.y }
    } else if (g && g.kind === "resize" && g.edge === edge && ev.phase === "move") {
      const dx = ev.x - g.x0, dy = ev.y - g.y0
      const pad = g.base.pad
      const minW = Math.min(CARD_MIN_W, Math.max(1, area.width - pad * 2))
      const minH = Math.min(CARD_MIN_H, Math.max(1, area.height - pad * 2))
      let left = g.x, top = g.y, right = g.x + g.w, bottom = g.y + g.h
      if (edge.includes("w")) left = clamp(g.x + dx, pad, right - minW)
      if (edge.includes("e")) right = clamp(g.x + g.w + dx, left + minW, area.width - pad)
      if (edge.includes("n")) top = clamp(g.y + dy, pad, bottom - minH)
      if (edge.includes("s")) bottom = clamp(g.y + g.h + dy, top + minH, area.height - pad)
      if (/[we]/.test(edge)) cardW = Math.round(right - left)
      if (/[ns]/.test(edge)) cardH = Math.round(bottom - top)
      free = { x: left, y: top }
    } else if (g && g.kind === "resize" && g.edge === edge && ev.phase === "up") {
      if (ev.cancelled) {
        cardW = g.base.w
        cardH = g.base.h
      } else if (free) {
        anchor = snapAnchor(area, g.base.pad, cardW, cardH, free.x, free.y)
        remember()
      }
      free = null
      gesture = null
    } else return
    invalidate()
  }

  function cardToolbar(view, state, area) {
    const button = (key, icon, label, action, disabled) => ui.iconButton({
      key: "figma-" + key, label, help: label, icon, size: "small", variant: "ghost-muted",
      disabled: !!disabled, onPress: view.Handler(action),
    })
    return ui.row({ key: "figma-card-bar", w: "full", h: TOOLBAR_H, px: 6, align: "center", gap: 3,
      fill: "surface-1" }, [
      ui.col({ key: "figma-card-grip", w: 24, h: 30, center: true, cursor: "grab", label: "Переместить",
        onDrag: view.Handler(ev => moveCard(ev, area)) }, [ui.text("⠿", { size: 16, color: "text-weak" })]),
      button("back", "chevron-left", "Назад", () => embeds.Back(embed), !state.canGoBack),
      button("forward", "chevron-right", "Вперёд", () => embeds.Forward(embed), !state.canGoForward),
      button("reload", "refresh", "Обновить", retry, starting),
      ui.row({ grow: 1, shrink: true, minW: 0, gap: 6, align: "center", justify: "center" }, [
        ui.icon("figma", { size: 15 }),
        ui.text(state.title || "Figma", { size: 12, color: "text-base", truncate: true, shrink: true }),
      ]),
      ui.button({ key: "figma-dock", text: "Колонка", variant: "ghost-muted", size: "small",
        onPress: view.Handler(() => switchMode("dock")) }),
      ui.button({ key: "figma-compact", text: "Плашка", variant: "ghost-muted", size: "small",
        onPress: view.Handler(() => switchMode("focus")) }),
      button("close", "close", "Закрыть Figma", close),
    ])
  }

  // Builds the card chrome. The chat area is intentionally left transparent: Rust mounts
  // the real native page underneath it at the same rectangle reported via MizariCard.
  function cardView(view, area, props) {
    const g = cardGeometry(area)
    const available = Math.max(0, g.h - TOOLBAR_H)
    const lo = Math.min(CHAT_MIN, available)
    const hi = Math.max(lo, available - FIGMA_MIN)
    const chatH = Math.round(clamp(Math.round(g.h * CHAT_RATIO), lo, hi))
    const embedH = Math.max(0, available - chatH)
    const chatY = g.y + TOOLBAR_H + embedH
    // Report the native chat panel rectangle in stage points (same space as props.width/height).
    embeds.MizariCard(g.x, chatY, g.w, chatH)

    const state = embed ? embeds.State(embed) : {}
    const error = failure || state.error || (["closed", "unavailable"].includes(state.status) ? "Браузер Rune недоступен" : "")
    const body = embed && !error
      ? ui.embed({ key: "figma-editor", embed, grow: 1, w: "full", minH: 0, radius: 0, label: "Figma" })
      : ui.col({ grow: 1, w: "full", minH: 0, gap: 10, pad: 14, center: true }, [
          ui.text(error || "Открываю Figma…", { size: 13, wrap: true, color: "text-weak" }),
          ...(error ? [ui.button({ text: "Повторить", onPress: view.Handler(retry) })] : []),
        ])

    const edges = ["n", "s", "w", "e", "nw", "ne", "sw", "se"]
    const handles = edges.map(edge => {
      const h = handleSpec(edge)
      // A small visible grip inside each hit box also guarantees the box is rendered/hittable.
      const gripW = edge.includes("w") || edge.includes("e") ? 3 : 28
      const gripH = edge.includes("n") || edge.includes("s") ? 3 : 8
      return ui.col({ key: "figma-h-" + edge, pin: h.pin, w: h.w, h: h.h, center: true, cursor: h.cursor,
        label: "Изменить размер", onDrag: view.Handler(ev => resizeCard(ev, edge, area)) }, [
        ui.col({ w: gripW, h: gripH, radius: 2, fill: "border-strong" }, []),
      ])
    })

    const card = ui.col({ key: "figma-card", pin: { left: g.x, top: g.y }, w: g.w, h: g.h,
      radius: 10, clip: true }, [
      cardToolbar(view, state, area),
      body,
      ui.col({ key: "figma-chat-hole", w: "full", h: chatH }, []),
      ...handles,
    ])
    // `mizari-v1` is already rendered inside the Rust stage frame (which sits at the
    // window's left/top inset), so the slot starts at 0,0 and never adds props.left/top again.
    return ui.col({ key: "figma-float", pin: { left: 0, top: 0 },
      w: props.width, h: props.height }, [card])
  }

  ctx.AddSlot({
    id: "workspace", at: "window.right",
    render(view, props) {
      const available = props.width || viewport.width
      const wasNarrow = viewport.width < narrowAt
      viewport = { width: available, height: props.height || viewport.height }
      // Only the edge slot receives dimensions. Re-evaluate the overlay at a breakpoint.
      if (visible && wasNarrow !== (available < narrowAt)) task.spawn(invalidate)
      return view.Memo("workspace", `${changed.Version()}:${available}:${props.height}`, () =>
        visible && mode === "dock" && available >= narrowAt ? split(view, available) : null)
    },
  })
  ctx.AddSlot({
    id: "focus", at: "window.overlay",
    render: view => view.Memo("focus", `${changed.Version()}:${viewport.width < narrowAt}`, () => {
      if (!visible || (mode !== "focus" && viewport.width >= narrowAt)) return null
      return ui.col({ key: "figma-focus", pin: { top: 45, left: 8, right: 8, bottom: 8 },
        fill: "bg-base", radius: 10, clip: true }, [editor(view, true), compact(view)])
    }),
  })
  ctx.AddSlot({
    id: "mizari-v1", at: "window.overlay",
    render(view, props) {
      const area = { width: props.width || 0, height: props.height || 0 }
      const show = visible && mode === "floating" && !!props.show &&
        area.width >= CARD_AREA_MIN_W && area.height >= CARD_AREA_MIN_H
      return view.Memo("mizari",
        `${changed.Version()}:${show}:${area.width}:${area.height}:${anchor}:${cardW}:${cardH}`,
        () => {
          if (!show) {
            // Clears the Rust-side card rectangle so the native page returns to its panel.
            embeds.MizariCard(0, 0, 0, 0)
            return ui.col({ key: "mizari-idle" }, [])
          }
          return cardView(view, area, props)
        })
    },
  })
})
