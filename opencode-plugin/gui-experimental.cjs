"use strict"
const path = require("node:path")
const fs = require("node:fs")
const GUI = require("@opencode/plugin/gui")
const { Schema } = require("effect")
const PLUGIN_DIR = "__PLUGIN_DIR__"

// Coordinates crossing IPC are physical endpoints, relative to the OpenCode client area.
const Rect = Schema.Struct({ left: Schema.Number, top: Schema.Number, right: Schema.Number, bottom: Schema.Number, radius: Schema.Number })
const Stage = GUI.Ipc.define({
  id: "figma-view.surface.v5",
  methods: {
    sync: {
      input: Schema.Struct({ active: Schema.Boolean, bounds: Rect, holes: Schema.Array(Rect), zoom: Schema.Number }),
      output: Schema.Boolean,
    },
    back: { input: Schema.Struct({}), output: Schema.Boolean },
  },
})
const HIDDEN = { active: false, bounds: { left: 0, top: 0, right: 0, bottom: 0, radius: 0 }, holes: [], zoom: 1 }
const ANCHORS = ["tl", "tc", "tr", "ml", "mr", "bl", "bc", "br"]
const MODES = ["floating", "dock", "compact"]
const GAP = 10, BAR = 34, MIN_CHAT = 352, MIN_FIGMA = 460
const clamp = (n, min, max) => Math.min(max, Math.max(min, n))

function anchorPos(anchor, box) {
  const { pad, width, height, w, h } = box
  const x = anchor[1] === "l" ? pad : anchor[1] === "r" ? width - w - pad : (width - w) / 2
  const y = anchor[0] === "t" ? pad : anchor[0] === "b" ? height - h - pad : (height - h) / 2
  return { x, y }
}

function layout(state, width, height) {
  const canDock = width >= MIN_CHAT + GAP + MIN_FIGMA
  // Temporary constraints must not overwrite preferred sizes or the user's docking choice.
  const mode = state.mode === "dock" && !canDock ? "floating" : state.mode
  const pad = mode === "dock" ? 0 : Math.min(16, Math.floor(Math.min(width, height) / 28))
  const maxW = width - pad * 2, maxH = height - pad * 2
  const box = { width, height, mode, canDock, pad }
  if (mode === "dock") {
    return { ...box, x: 0, y: 0, w: clamp(state.dockWidth, MIN_CHAT, width - GAP - MIN_FIGMA), h: height }
  }
  const compact = mode === "compact"
  box.w = Math.min(maxW, compact ? 214 : Math.max(MIN_CHAT, state.width))
  box.h = Math.min(maxH, compact ? 40 : Math.max(300, state.height))
  const pos = state.free || anchorPos(state.anchor, box)
  box.x = clamp(pos.x, pad, width - pad - box.w)
  box.y = clamp(pos.y, pad, height - pad - box.h)
  return box
}

function physical(r, radius, scale) {
  const px = n => Math.round(n * scale)
  return { left: px(r.left), top: px(r.top), right: px(r.right), bottom: px(r.bottom), radius: px(radius) }
}

const CSS = `
  [data-oc-figma-launcher][aria-pressed=true] { background: color-mix(in srgb,currentColor 10%,transparent); color: var(--v2-text-text-base); }
  [data-oc-figma-launcher] svg { width: 16px; height: 16px; flex: none; }
  [data-oc-figma-pane] {
    position: relative !important; isolation: isolate;
    --ocf-bg: var(--v2-background-bg-base, #303030);
    --ocf-ink: var(--v2-text-text-base, #ddd);
  }
  [data-oc-figma-pane] > :not([data-oc-figma-chat], [data-ocf]) { display: none !important; }
  [data-ocf=host] {
    position: absolute; inset: 0 0 0 var(--ocf-inset); background: var(--ocf-bg);
    border-radius: 10px; overflow: hidden;
  }
  [data-oc-figma-chat], [data-ocf=bar], [data-ocf=handles] {
    box-sizing: border-box !important; position: absolute !important; z-index: 20 !important;
    left: var(--ocf-x) !important; top: var(--ocf-y) !important;
    width: var(--ocf-w) !important; height: var(--ocf-h) !important;
    min-width: 0 !important; min-height: 0 !important; max-width: none !important; max-height: none !important;
    margin: 0 !important; flex: none !important; transition: none !important;
    border: 0 !important; border-radius: 10px !important; box-shadow: none !important;
  }
  [data-oc-figma-chat] {
    top: calc(var(--ocf-y) + ${BAR}px) !important; height: calc(var(--ocf-h) - ${BAR}px) !important;
    overflow: hidden !important; border-radius: 0 0 10px 10px !important; background: var(--ocf-bg) !important;
  }
  [data-oc-figma-chat][data-slot=session-chat-panel] > :first-child {
    background: var(--ocf-bg) !important; border-radius: 0 !important; box-shadow: none !important;
  }
  [data-oc-figma-chat] [data-slot=session-header-drag] { display: none !important; }
  [data-oc-figma-chat="new"] { overflow: auto !important; }
  [data-oc-figma-chat="new"] > :has([data-slot=new-session-composer]) {
    position: relative !important; top: auto !important; min-height: 100%; padding: 14px !important; align-items: center;
  }
  [data-oc-figma-chat="new"] > :has([data-slot=new-session-composer]) > div { min-width: 0; }
  [data-ocf=bar] {
    display: flex; align-items: center; gap: 2px; padding: 0 6px 0 12px;
    height: ${BAR}px !important; border-radius: 10px 10px 0 0 !important;
    background: var(--ocf-bg); color: var(--ocf-ink); font-size: 12px; font-weight: 500;
    user-select: none; -webkit-app-region: no-drag;
  }
  [data-ocf=bar] .ocf-grip { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; align-self: stretch; cursor: grab; touch-action: none; }
  [data-ocf=bar] .ocf-grip:active { cursor: grabbing; }
  [data-ocf=bar] .ocf-title { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  [data-ocf=bar] .ocf-dots { color: var(--v2-text-text-muted); width: 8px; flex: none; }
  [data-ocf=bar] button {
    display: grid; place-items: center; width: 26px; height: 26px; flex: none; padding: 0;
    border: 0; border-radius: 6px; background: transparent; color: inherit; cursor: pointer;
  }
  [data-ocf=bar] button:hover { background: color-mix(in srgb, currentColor 11%, transparent); }
  [data-ocf=bar] button svg { width: 15px; height: 15px; pointer-events: none; }
  [data-ocf=bar] button[data-act=back] { margin-right: 4px; }
  [data-ocf=bar] button[data-act=close]:hover { color: white; background: #bd3737; }
  [data-oc-figma-pane=compact] [data-act=back] { display: none; }
  [data-ocf=bar] button[hidden], [data-oc-figma-pane=compact] [data-oc-figma-chat],
  [data-oc-figma-pane=dock] .ocf-dots, [data-oc-figma-pane]:not([data-oc-figma-pane=floating]) [data-ocf=handles] { display: none !important; }
  [data-oc-figma-pane=dock] .ocf-grip { cursor: default; }
  [data-oc-figma-pane=compact] [data-ocf=bar] { height: var(--ocf-h) !important; border-radius: 10px !important; }
  [data-ocf=divider] { display: none; position: absolute; inset: 0 auto 0 var(--ocf-w); width: ${GAP}px; cursor: col-resize; touch-action: none; }
  [data-oc-figma-pane=dock] [data-ocf=divider] { display: grid; place-items: center; }
  [data-ocf=divider]::before { content: ""; height: 36px; width: 3px; border-radius: 2px; background: var(--ocf-ink); opacity: .18; }
  [data-ocf=divider]:is(:hover,:focus-visible,[data-dragging])::before { opacity: .6; }
  [data-ocf=handles] { pointer-events: none; z-index: 21 !important; }
  [data-ocf=handles] > i { position: absolute; pointer-events: auto; touch-action: none; -webkit-app-region: no-drag; }
  [data-ocf=handles] > i[data-edge=n] { inset: 0 12px auto; height: 5px; cursor: ns-resize; }
  [data-ocf=handles] > i[data-edge=s] { inset: auto 12px 0; height: 5px; cursor: ns-resize; }
  [data-ocf=handles] > i[data-edge=w] { inset: 12px auto 12px 0; width: 5px; cursor: ew-resize; }
  [data-ocf=handles] > i[data-edge=e] { inset: 12px 0 12px auto; width: 5px; cursor: ew-resize; }
  [data-ocf=handles] > i[data-edge=ne] { inset: 0 0 auto auto; width: 12px; height: 12px; cursor: nesw-resize; }
  [data-ocf=handles] > i[data-edge=nw] { inset: 0 auto auto 0; width: 12px; height: 12px; cursor: nwse-resize; }
  [data-ocf=handles] > i[data-edge=se] { inset: auto 0 0 auto; width: 12px; height: 12px; cursor: nwse-resize; }
  [data-ocf=handles] > i[data-edge=sw] { inset: auto auto 0 0; width: 12px; height: 12px; cursor: nesw-resize; }
`

const BUTTONS = {
  back: ["Назад в Figma", "M7 3 2 8l5 5M2 8h12"],
  compact: ["Свернуть чат", "M3 8h10"],
  dock: ["Закрепить слева", "M3 2.5h10q1 0 1 1v9q0 1-1 1H3q-1 0-1-1v-9q0-1 1-1ZM7 3v10"],
  float: ["Открепить чат", "M5 10H2V2h10v3M5 6h9v8H5z"],
  expand: ["Развернуть чат", "M3 7V3h4M9 13h4V9M3 3l4 4m6 6-4-4"],
  close: ["Закрыть Figma", "M4 4l8 8m0-8-8 8"],
}

function setupWindow(ctx) {
  if (!ctx.desktop) return
  const target = ctx.main(Stage)
  ctx.add(GUI.Style, CSS)
  const saved = key => localStorage.getItem("ocf." + key)
  const size = (key, fallback) => Number.isFinite(+saved(key)) && +saved(key) > 0 ? +saved(key) : fallback
  const state = {
    mode: MODES.includes(saved("mode")) ? saved("mode") : "floating",
    anchor: ANCHORS.includes(saved("anchor")) ? saved("anchor") : "bl",
    width: size("width", 460), height: size("height", 640), dockWidth: size("dockWidth", 440), free: null,
  }
  function persist() {
    for (const k of ["mode", "anchor", "width", "height", "dockWidth"]) localStorage.setItem("ocf." + k, String(state[k]))
  }

  let active = false, pane, chat, bar, host, divider, handles, box, cancelDrag
  let frame = 0, missingTimer, lastPayload, disposed = false
  const launcher = document.createElement("button")
  launcher.type = "button"
  launcher.dataset.ocFigmaLauncher = ""
  launcher.dataset.action = "vertical-tabs-figma"
  launcher.setAttribute("aria-label", "Figma")
  launcher.innerHTML = `<svg aria-hidden="true" viewBox="0 0 38 57"><path fill="#F24E1E" d="M19 0H9.5a9.5 9.5 0 0 0 0 19H19V0z"/><path fill="#FF7262" d="M19 0h9.5a9.5 9.5 0 0 1 0 19H19V0z"/><path fill="#A259FF" d="M19 19H9.5a9.5 9.5 0 0 0 0 19H19V19z"/><circle fill="#1ABCFE" cx="28.5" cy="28.5" r="9.5"/><path fill="#0ACF83" d="M19 38H9.5a9.5 9.5 0 1 0 9.5 9.5V38z"/></svg>Figma`
  function mountLauncher() {
    const settings = document.querySelector('[data-action="vertical-tabs-settings"]')
    if (!settings || disposed) return
    if (launcher.className !== settings.className) launcher.className = settings.className
    if (launcher.previousElementSibling !== settings) settings.after(launcher)
    launcher.setAttribute("aria-pressed", String(active))
  }

  function send(payload) {
    const signature = JSON.stringify(payload)
    if (signature === lastPayload) return
    lastPayload = signature
    const failed = () => {
      if (!active || disposed || !payload.active || lastPayload !== signature) return
      exit()
      ctx.toast.show({ title: "Figma", description: "Не удалось открыть встроенную панель. Перезагрузи расширение figma-view." })
    }
    target.sync(payload).then(ok => { if (!ok) failed() }, failed)
  }

  function schedule() {
    if (active && !frame) frame = requestAnimationFrame(refresh)
  }
  const resize = new ResizeObserver(schedule)
  function currentChat() {
    if (pane?.isConnected && chat?.isConnected && pane.getClientRects().length &&
        (chat.matches('[data-slot=session-chat-panel]') || chat.querySelector('[data-slot=new-session-composer]'))) return chat
    const visible = sel => Array.from(document.querySelectorAll(sel)).find(el =>
      el.getClientRects().length && !el.closest('[inert], [aria-hidden=true]'))
    return visible('[data-pane-row] > [data-slot=session-chat-panel]') ||
      visible('[data-slot=new-session-composer]')?.closest("[data-focus-scope]")
  }

  function mode(name) {
    cancelDrag?.()
    state.mode = name
    state.free = null
    persist()
    schedule()
  }

  function drag(e, kind) {
    if (!box || e.button !== 0 || !e.isPrimary || cancelDrag || (kind === "move" && box.mode === "dock")) return
    e.preventDefault()
    const grip = e.currentTarget, start = box, before = { ...state }
    let moved = false
    grip.setPointerCapture(e.pointerId)
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return
      const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY
      if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return
      moved = true
      if (kind === "move") state.free = { x: start.x + dx, y: start.y + dy }
      else if (kind === "divider") {
        state.dockWidth = clamp(start.w + dx, MIN_CHAT, start.width - GAP - MIN_FIGMA)
      } else {
        const { x, y, w, h, width, height, pad } = start
        let left = x, top = y, right = x + w, bottom = y + h
        if (kind.includes("w")) left = clamp(x + dx, pad, right - Math.min(MIN_CHAT, w))
        if (kind.includes("n")) top = clamp(y + dy, pad, bottom - Math.min(300, h))
        if (kind.includes("e")) right = clamp(right + dx, x + Math.min(MIN_CHAT, w), width - pad)
        if (kind.includes("s")) bottom = clamp(bottom + dy, y + Math.min(300, h), height - pad)
        if (/[we]/.test(kind)) state.width = right - left
        if (/[ns]/.test(kind)) state.height = bottom - top
        state.free = { x: left, y: top }
      }
      schedule()
    }
    const end = ev => {
      if (ev && ev.pointerId != null && ev.pointerId !== e.pointerId) return
      grip.removeEventListener("pointermove", move)
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) grip.removeEventListener(type, end)
      window.removeEventListener("blur", end)
      cancelDrag = null
      delete grip.dataset.dragging
      if (grip.hasPointerCapture(e.pointerId)) grip.releasePointerCapture(e.pointerId)
      if (ev?.type !== "pointerup") Object.assign(state, before)
      else if (!moved && kind === "move" && start.mode === "compact") return mode("floating")
      else if (moved && state.free) {
        const final = layout(state, start.width, start.height)
        let best = Infinity
        for (const anchor of [state.anchor, ...ANCHORS]) {
          const pos = anchorPos(anchor, final)
          const distance = (pos.x - final.x) ** 2 + (pos.y - final.y) ** 2
          if (distance < best) { best = distance; state.anchor = anchor }
        }
      }
      state.free = null
      persist()
      schedule()
    }
    cancelDrag = end
    grip.dataset.dragging = ""
    grip.addEventListener("pointermove", move)
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) grip.addEventListener(type, end)
    window.addEventListener("blur", end)
  }

  function mount(el) {
    chat = el
    pane = el.parentElement
    chat.dataset.ocFigmaChat = el.matches("[data-slot=session-chat-panel]") ? "session" : "new"
    const add = name => {
      const node = document.createElement("div")
      node.dataset.ocf = name
      pane.append(node)
      return node
    }
    host = add("host")
    bar = add("bar")
    bar.innerHTML = `<div class="ocf-grip"><svg class="ocf-dots" viewBox="0 0 8 14" fill="currentColor">${[2,7,12].map(y => `<circle cx="1.5" cy="${y}" r="1.2"/><circle cx="6.5" cy="${y}" r="1.2"/>`).join("")}</svg><span class="ocf-title">OpenCode</span></div>` +
      Object.entries(BUTTONS).map(([k, [title, d]]) => `<button type="button" data-act="${k}" title="${title}" aria-label="${title}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg></button>`).join("")
    bar.querySelector(".ocf-grip").addEventListener("pointerdown", e => drag(e, "move"))
    bar.addEventListener("click", e => {
      const act = e.target.closest("button")?.dataset.act
      if (act === "close") exit()
      else if (act === "back") target.back({}).catch(() => {})
      else if (act) mode(act === "float" || act === "expand" ? "floating" : act)
    })
    handles = add("handles")
    for (const edge of ["n", "s", "w", "e", "nw", "ne", "sw", "se"]) {
      const grip = document.createElement("i")
      grip.dataset.edge = edge
      grip.addEventListener("pointerdown", e => drag(e, edge))
      handles.append(grip)
    }
    divider = add("divider")
    divider.tabIndex = 0
    divider.setAttribute("role", "separator")
    divider.setAttribute("aria-label", "Ширина чата")
    divider.setAttribute("aria-orientation", "vertical")
    divider.addEventListener("pointerdown", e => drag(e, "divider"))
    divider.addEventListener("keydown", e => {
      if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return
      e.preventDefault()
      state.dockWidth = clamp(box.w + (e.key === "ArrowLeft" ? -16 : 16), MIN_CHAT, box.width - MIN_FIGMA - GAP)
      persist()
      schedule()
    })
    resize.observe(pane)
    resize.observe(host)
  }

  function unmount() {
    cancelDrag?.()
    resize.disconnect()
    for (const el of [host, bar, handles, divider]) el?.remove()
    if (pane) {
      delete pane.dataset.ocFigmaPane
      delete chat.dataset.ocFigmaChat
      for (const k of ["x", "y", "w", "h", "inset"]) pane.style.removeProperty("--ocf-" + k)
    }
    pane = chat = host = bar = handles = divider = box = null
  }

  function refresh() {
    frame = 0
    if (!active) return
    const next = currentChat()
    if (!next) {
      send(HIDDEN)
      if (!missingTimer) missingTimer = setTimeout(exit, 1600)
      return
    }
    clearTimeout(missingTimer)
    missingTimer = null
    if (next !== chat || next.parentElement !== pane || !host?.isConnected) {
      unmount()
      mount(next)
    }
    const r = pane.getBoundingClientRect()
    if (r.width < 120 || r.height < 80 || document.hidden) return send(HIDDEN)
    if (cancelDrag && (box.width !== r.width || box.height !== r.height)) cancelDrag()
    box = layout(state, r.width, r.height)
    const { mode, x, y, w, h, canDock } = box
    const dock = mode === "dock", compact = mode === "compact"
    pane.dataset.ocFigmaPane = mode
    for (const [k,v] of Object.entries({ x, y, w, h, inset: dock ? w + GAP : 0 })) {
      pane.style.setProperty("--ocf-" + k, v + "px")
    }
    const show = { back: !compact && w >= 240, compact: !compact, expand: compact, float: dock, dock: !dock && canDock, close: true }
    for (const b of bar.querySelectorAll("button")) b.hidden = !show[b.dataset.act]
    if (dock) {
      divider.setAttribute("aria-valuemin", MIN_CHAT)
      divider.setAttribute("aria-valuemax", Math.floor(r.width - GAP - MIN_FIGMA))
      divider.setAttribute("aria-valuenow", Math.round(w))
    }
    const scale = window.devicePixelRatio
    const hr = host.getBoundingClientRect()
    const bounds = physical(hr, 10, scale)
    const holes = []
    if (!dock) holes.push(physical((compact ? bar : handles).getBoundingClientRect(), 10, scale))
    // Menus rendered in a portal may extend beyond the native chat's rectangle.
    for (const el of document.querySelectorAll('[role=menu], [role=listbox], [role=dialog], [role=alertdialog], [aria-modal=true], [role=tooltip], [data-popper-content-wrapper]')) {
      const p = el.getBoundingClientRect()
      if (!p.width || !p.height || p.right <= hr.left || p.left >= hr.right || p.bottom <= hr.top || p.top >= hr.bottom) continue
      if (el.contains(pane) || el.closest('[aria-hidden=true]')) continue
      // The backdrop belongs to OpenCode, not Figma. Let it cover the whole workspace.
      if (el.matches('[role=dialog], [role=alertdialog], [aria-modal=true]')) return send(HIDDEN)
      holes.push(physical(p, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, scale))
    }
    const fit = clamp(Math.min(hr.width / 800, hr.height / 500), .68, 1)
    send({ active: true, bounds, holes, zoom: Math.round(ctx.desktop.zoom() * fit * 100) / 100 })
  }

  function exit() {
    if (!active) return
    active = false
    clearTimeout(missingTimer)
    missingTimer = null
    cancelAnimationFrame(frame)
    frame = 0
    unmount()
    send(HIDDEN)
    mountLauncher()
  }
  launcher.addEventListener("click", () => {
    if (active) return exit()
    if (!currentChat()) document.querySelector('[data-action=vertical-tabs-new-session]')?.click()
    active = true
    mountLauncher()
    schedule()
  })
  function navigate(e) {
    if (!active || launcher.contains(e.target)) return
    if (e.target.closest('[data-action=vertical-tabs-settings], [data-action=vertical-tabs-automations], [data-slot=tab-link], [data-action=vertical-tabs-new-session]')) exit()
  }
  const observer = new MutationObserver(() => {
    if (!launcher.isConnected || !launcher.previousElementSibling?.matches('[data-action=vertical-tabs-settings]')) mountLauncher()
    schedule()
  })
  const overlayEnded = e => {
    if (e.target.closest?.('[role=menu], [role=listbox], [role=dialog], [role=tooltip]')) schedule()
  }
  observer.observe(document.documentElement, { childList: true, subtree: true })
  document.addEventListener("click", navigate, true)
  document.addEventListener("visibilitychange", schedule)
  document.addEventListener("animationend", overlayEnded, true)
  window.addEventListener("resize", schedule)
  mountLauncher()
  return () => {
    disposed = true
    observer.disconnect()
    window.removeEventListener("resize", schedule)
    document.removeEventListener("visibilitychange", schedule)
    document.removeEventListener("animationend", overlayEnded, true)
    document.removeEventListener("click", navigate, true)
    exit()
    launcher.remove()
  }
}

function log(message) {
  try {
    const root = path.join(process.env.LOCALAPPDATA || "", "OpenCodeFigma")
    fs.mkdirSync(root, { recursive: true })
    fs.appendFileSync(path.join(root, "opencode-figma.log"), `${new Date().toISOString()} ${message}\n`)
  } catch {}
}

function setupMain(ctx) {
  const { BrowserWindow } = require("electron")
  const req = process.getBuiltinModule("node:module").createRequire(path.join(PLUGIN_DIR, "package.json"))
  const koffi = req("koffi")
  const user = koffi.load("user32.dll"), gdi = koffi.load("gdi32.dll")
  const style = user.func("uint32 __stdcall GetWindowLongW(void*, int)")
  const setStyle = user.func("uint32 __stdcall SetWindowLongW(void*, int, uint32)")
  const setParent = user.func("void* __stdcall SetParent(void*, void*)")
  const getParent = user.func("void* __stdcall GetParent(void*)")
  const position = user.func("bool __stdcall SetWindowPos(void*, void*, int, int, int, int, uint32)")
  const setRegion = user.func("int __stdcall SetWindowRgn(void*, void*, bool)")
  const roundRect = gdi.func("void* __stdcall CreateRoundRectRgn(int, int, int, int, int, int)")
  const combine = gdi.func("int __stdcall CombineRgn(void*, void*, void*, int)")
  const release = gdi.func("bool __stdcall DeleteObject(void*)")
  const hwnd = win => {
    const b = win.getNativeWindowHandle()
    return b.length === 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0))
  }
  const entries = new Map()
  function create(parent) {
    const stage = new BrowserWindow({
      show: false, frame: false, thickFrame: false, skipTaskbar: true, hasShadow: false,
      roundedCorners: false, backgroundColor: "#252525", title: "Figma", autoHideMenuBar: true,
      webPreferences: { partition: "persist:figma-view-web", contextIsolation: true, sandbox: true, nodeIntegration: false },
    })
    stage.removeMenu()
    const child = hwnd(stage), owner = hwnd(parent)
    // WS_CHILD rather than a screen-positioned popup. Remove WS_CAPTION, WS_THICKFRAME
    // and WS_POPUP before reparenting, or Windows adds an invisible resize border.
    setStyle(child, -16, ((style(child, -16) & ~0x80cf0000) | 0x40000000) >>> 0)
    setParent(child, owner)
    if (getParent(child) !== owner) {
      stage.destroy()
      throw Error("Figma: Windows не подключила дочернюю панель")
    }
    const wc = stage.webContents
    const id = parent.id
    const entry = { stage, child, bounds: "", zoom: 0 }
    entries.set(id, entry)
    entry.close = () => {
      entries.delete(id)
      parent.removeListener("closed", entry.close)
      clearTimeout(entry.zoomTimer)
      if (!stage.isDestroyed()) stage.destroy()
    }
    parent.once("closed", entry.close)
    stage.once("closed", () => {
      parent.removeListener("closed", entry.close)
      clearTimeout(entry.zoomTimer)
      entries.delete(id)
    })
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\/(www\.)?figma\.com\/(design|board|proto|file|slides|make|files)\//i.test(url)) {
        wc.loadURL(url).catch(() => log("Figma navigation failed"))
        return { action: "deny" }
      }
      if (!/^https:\/\//i.test(url)) return { action: "deny" }
      return { action: "allow", overrideBrowserWindowOptions: {
        parent, width: 560, height: 700, autoHideMenuBar: true,
        webPreferences: { session: wc.session, contextIsolation: true, sandbox: true, nodeIntegration: false },
      } }
    })
    wc.on("did-finish-load", () => {
      if (entry.zoom) wc.setZoomFactor(entry.zoom)
    })
    wc.loadURL("https://www.figma.com/files/recents-and-sharing").catch(e => {
      if (stage.isDestroyed() || e.code === "ERR_ABORTED") return
      log("Figma load failed: " + e.code)
      wc.reload()
    })
    return entry
  }

  function shape(child, bounds, holes) {
    const { left, top, right, bottom, radius } = bounds
    const outer = roundRect(0, 0, right - left + 1, bottom - top + 1, radius * 2, radius * 2)
    if (!outer) return false
    let transferred = false
    try {
      for (const h of holes) {
        const hole = roundRect(h.left - left, h.top - top, h.right - left + 1, h.bottom - top + 1, h.radius * 2, h.radius * 2)
        if (!hole) return false
        try {
          if (!combine(outer, outer, hole, 4)) return false // RGN_DIFF
        } finally { release(hole) }
      }
      transferred = !!setRegion(child, outer, true)
      return transferred
    } finally {
      // SetWindowRgn takes ownership on success only.
      if (!transferred) release(outer)
    }
  }

  ctx.provide(Stage, {
    back(_input, caller) {
      const parent = ctx.windows.get(caller.window)
      const wc = parent && entries.get(parent.id)?.stage.webContents
      if (!wc || wc.isDestroyed()) return false
      if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
      else if (!wc.getURL().includes("/files/")) wc.loadURL("https://www.figma.com/files/recents-and-sharing").catch(() => {})
      else wc.reload()
      return true
    },
    sync(input, caller) {
      const parent = ctx.windows.get(caller.window)
      if (!parent || parent.isDestroyed()) return false
      let entry = entries.get(parent.id)
      try {
        if (!input.active) {
          if (entry && !entry.stage.isDestroyed()) entry.stage.hide()
          return true
        }
        if (!entry || entry.stage.isDestroyed()) entry = create(parent)
        const { stage, child } = entry
        const { left, top, right, bottom } = input.bounds
        const w = right - left, h = bottom - top
        const key = [left, top, w, h].join()
        if (key !== entry.bounds) {
          // SWP_NOACTIVATE | SWP_FRAMECHANGED on first layout.
          if (!position(child, null, left, top, w, h, entry.bounds ? 0x10 : 0x30)) throw Error("SetWindowPos")
          entry.bounds = key
        }
        if (!shape(child, input.bounds, input.holes)) throw Error("SetWindowRgn")
        if (!stage.isVisible()) stage.showInactive()
        if (input.zoom !== entry.requestedZoom && input.zoom > 0 && input.zoom <= 5) {
          entry.requestedZoom = input.zoom
          clearTimeout(entry.zoomTimer)
          const updateZoom = () => {
            entry.zoom = input.zoom
            if (!stage.isDestroyed()) stage.webContents.setZoomFactor(input.zoom)
          }
          if (!entry.zoom) updateZoom()
          else entry.zoomTimer = setTimeout(updateZoom, 120)
        }
        return true
      } catch (e) {
        log("Figma surface: " + e.message)
        if (entry && !entry.stage.isDestroyed()) entry.stage.hide()
        return false
      }
    },
  })
  ctx.onCleanup(() => { for (const entry of entries.values()) entry.close() })
  log("Figma panel v5 ready")
}

exports.default = GUI.Plugin.define({ os: ["windows"], setup: setupWindow, main: setupMain })
