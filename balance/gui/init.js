const plugin = require("@opencode/plugin")
const rpc = require("./rpc")
const display = require("./display")

module.exports = plugin.defineWindow((ctx) => {
  const { Server, Servers, Sessions, Composer } = ctx.services
  const changed = ctx.CreateSignal()
  let state
  let disposed = false

  // Never reuse a snapshot, handler, or queued request across locations.
  function current(s) {
    if (disposed || !s || s !== state || Servers.Current() !== s.server) return false
    const session = Sessions.Routed()
    return session?.id === s.sessionId && session.serverId === s.server && session.directory === s.directory
  }

  function refresh(s, fresh = false) {
    if (!current(s)) return
    if (s.busy || s.pending) {
      if (fresh) s.queued = true
      return
    }
    s.busy = true
    changed.Fire()
    task.spawn(async () => {
      if (!current(s)) return
      try {
        const data = await rpc.call(Server, s, "get", { fresh })
        if (!current(s)) return
        if (!Array.isArray(data.accounts)) throw new Error("rpc")
        // The server can return active-first. Keep the controls in place.
        const next = new Map(data.accounts.map(a => [a.id, a]))
        if (next.size || !data.error) {
          s.order = s.order.filter(id => next.has(id))
          for (const id of next.keys()) if (!s.order.includes(id)) s.order.push(id)
        }
        s.accounts = s.order.map(id => next.get(id)).filter(Boolean)
        s.active = data.activeAccountId
        s.api = data.api
        s.rate = data.rateText
        s.error = data.error
      } catch {
        if (!current(s)) return
        s.accounts = []
        s.active = s.api = s.rate = null
        s.error = "Нет ответа Balance. Проверьте плагин на сервере этого чата."
      } finally {
        if (current(s)) {
          s.busy = false
          changed.Fire()
          if (s.queued) {
            s.queued = false
            refresh(s, true)
          }
        }
      }
    })
  }

  function select(s, account) {
    if (!current(s) || s.busy || s.pending || s.active === account.id ||
        !account.switchable || !s.accounts.includes(account)) return
    s.pending = account.id
    s.warning = ""
    changed.Fire()
    task.spawn(async () => {
      if (!current(s)) return
      try {
        const result = await rpc.call(Server, s, "activateAccount", {
          accountId: account.id, sessionID: s.sessionId,
        })
        if (result.activeAccountId !== account.id) throw new Error("unconfirmed")
        s.active = result.activeAccountId
      } catch (e) {
        s.warning = e.message === "busy" ? "Занята другая задача OpenAI. Повторите позже."
          : e.message === "unavailable" ? "Аккаунт недоступен. Проверьте подключение."
          : "Не удалось подтвердить смену аккаунта."
      } finally {
        if (current(s)) {
          s.pending = null
          s.queued = false
          refresh(s, true)
        }
      }
    })
  }

  function attach() {
    if (current(state)) return
    const session = Sessions.Routed()
    const server = Servers.Current()
    if (!session?.id || !session.directory || !server || session.serverId !== server) {
      if (state) {
        state = null
        changed.Fire()
      }
      return
    }
    state = {
      server, sessionId: session.id, directory: session.directory,
      order: [], accounts: [], pins: new Map(), busy: false,
    }
    refresh(state)
  }

  Sessions.RoutedChanged.Connect(attach)
  Servers.Changed.Connect(attach)
  Server.Connected.Connect(up => {
    if (up) {
      if (current(state)) refresh(state, true)
      else attach()
    } else {
      state = null
      changed.Fire()
    }
  })
  Server.OnEvent("rpc.balance.changed").Connect(event => {
    if (event.serverId === state?.server) refresh(state, true)
  })
  const poll = setInterval(() => {
    attach()
    refresh(state)
  }, 60000)
  const clock = setInterval(() => {
    if (state?.accounts.length) changed.Fire()
  }, 10000)
  ctx.Disposing.Connect(() => {
    disposed = true
    clearInterval(poll)
    clearInterval(clock)
  })
  attach()

  ctx.AddComposerPill({
    id: "usage",
    order: -1000,
    show(props) {
      changed.Version()
      if (!current(state) || state.sessionId !== props.sessionId || props.directory !== state.directory) return null
      return display.pill(state, Composer.Model()?.providerId, Date.now())
    },
    renderMenu(view, props) {
      const s = state
      if (!current(s) || s.sessionId !== props.sessionId || props.directory !== s.directory) return null
      const name = Servers.List().find(item => item.key === s.server)?.name || "Сервер"
      return view.Memo("balance", `${changed.Version()}:${name}`, () =>
        display.menu(view, s, name, Date.now(), {
          refresh: () => {
            s.warning = ""
            refresh(s, true)
          },
          select: a => select(s, a),
          pin(id, kind) {
            if (s.pins.get(id) === kind) s.pins.delete(id)
            else s.pins.set(id, kind)
            changed.Fire()
          },
        }))
    },
  })
})
