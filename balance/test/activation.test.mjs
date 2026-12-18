import test from "node:test"
import assert from "node:assert/strict"

import { createActivation } from "../src/activation.ts"

const deferred = () => {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

// Собирает зависимости с учётом вызовов. `activate` можно переопределить,
// `activeSeq` — очередь ответов activeId (последнее значение повторяется).
function makeDeps(options = {}) {
  const state = {
    connections: options.connections ?? [
      { id: "A", ready: true },
      { id: "B", ready: true },
    ],
    active: options.active ?? "A",
    running: options.running ?? false,
  }
  const activeSeq = options.activeSeq ? [...options.activeSeq] : null
  const calls = { connections: 0, activeId: 0, sessions: 0, activate: [], invalidate: 0 }

  const deps = {
    connections: async () => {
      calls.connections += 1
      return state.connections
    },
    activeId: async () => {
      calls.activeId += 1
      if (activeSeq && activeSeq.length > 0) {
        return activeSeq.length > 1 ? activeSeq.shift() : activeSeq[0]
      }
      return state.active
    },
    prepareSwitch: async () => {
      calls.sessions += 1
      return state.running ? null : async () => {}
    },
    activate: async (id) => {
      calls.activate.push(id)
      if (options.activate) return options.activate(id, state)
      state.active = id
    },
    invalidate: () => {
      calls.invalidate += 1
    },
  }

  return { deps, state, calls }
}

test("successful switch A -> B -> A", async () => {
  const { deps, state, calls } = makeDeps({ active: "A" })
  const activate = createActivation(deps)

  assert.deepEqual(await activate("B"), { ok: true, activeAccountId: "B" })
  assert.equal(state.active, "B")
  assert.deepEqual(calls.activate, ["B"])
  assert.equal(calls.invalidate, 1)

  assert.deepEqual(await activate("A"), { ok: true, activeAccountId: "A" })
  assert.equal(state.active, "A")
  assert.deepEqual(calls.activate, ["B", "A"])
  assert.equal(calls.invalidate, 2)
})

test("missing target is unavailable and nothing is attempted", async () => {
  const { deps, state, calls } = makeDeps({ active: "A" })
  const activate = createActivation(deps)

  assert.deepEqual(await activate("Z"), { ok: false, reason: "unavailable" })
  assert.equal(state.active, "A")
  assert.deepEqual(calls.activate, [])
  assert.equal(calls.invalidate, 0)
})

test("not ready target is unavailable", async () => {
  const { deps, calls } = makeDeps({
    active: "A",
    connections: [
      { id: "A", ready: true },
      { id: "B", ready: false },
    ],
  })
  const activate = createActivation(deps)

  assert.deepEqual(await activate("B"), { ok: false, reason: "unavailable" })
  assert.deepEqual(calls.activate, [])
  assert.equal(calls.sessions, 0)
  assert.equal(calls.invalidate, 0)
})

test("success is confirmed by re-reading the active id", async () => {
  // Первое чтение видит старый аккаунт, второе (после activate) — новый.
  const { deps, calls } = makeDeps({ activeSeq: ["A", "B"] })
  const activate = createActivation(deps)

  assert.deepEqual(await activate("B"), { ok: true, activeAccountId: "B" })
  assert.deepEqual(calls.activate, ["B"])
  assert.equal(calls.activeId, 2)
  assert.equal(calls.invalidate, 1)
})

test("stale activation target is unconfirmed and still invalidated", async () => {
  // activate «не срабатывает»: повторное чтение возвращает прежний id.
  const { deps, calls } = makeDeps({
    active: "A",
    activate: async () => {
      /* намеренно не меняем активный аккаунт */
    },
  })
  const activate = createActivation(deps)

  assert.deepEqual(await activate("B"), { ok: false, reason: "unconfirmed" })
  assert.equal(calls.activeId, 2)
  assert.deepEqual(calls.activate, ["B"])
  assert.equal(calls.invalidate, 1)
})

test("concurrent call while first is in flight returns busy", async () => {
  const gate = deferred()
  const { deps, calls } = makeDeps({ active: "A" })
  deps.connections = () => gate.promise // первый await зависает на отложенном Promise

  const activate = createActivation(deps)
  const first = activate("B")

  const second = await activate("A")
  assert.deepEqual(second, { ok: false, reason: "busy" })
  assert.deepEqual(calls.activate, [])
  assert.equal(calls.invalidate, 0)

  gate.resolve([
    { id: "A", ready: true },
    { id: "B", ready: true },
  ])
  assert.deepEqual(await first, { ok: true, activeAccountId: "B" })
  assert.equal(calls.invalidate, 1)
})

test("running sessions block the switch with busy", async () => {
  const { deps, calls } = makeDeps({ active: "A", running: true })
  const activate = createActivation(deps)

  assert.deepEqual(await activate("B"), { ok: false, reason: "busy" })
  assert.deepEqual(calls.activate, [])
  assert.equal(calls.invalidate, 0)
})

test("failing activation is unconfirmed, invalidated and releases the guard", async () => {
  let attempts = 0
  const { deps, state, calls } = makeDeps({
    active: "A",
    activate: async (id, s) => {
      attempts += 1
      if (attempts === 1) throw new Error("activation failed")
      s.active = id
    },
  })
  const activate = createActivation(deps)

  assert.deepEqual(await activate("B"), { ok: false, reason: "unconfirmed" })
  assert.equal(state.active, "A")
  assert.deepEqual(calls.activate, ["B"])
  assert.equal(calls.invalidate, 1)

  // guard сброшен в finally: повторный вызов не busy, а выполняется
  assert.deepEqual(await activate("B"), { ok: true, activeAccountId: "B" })
  assert.equal(state.active, "B")
  assert.deepEqual(calls.activate, ["B", "B"])
  assert.equal(calls.invalidate, 2)
})

test("already active target is a no-op without activation or invalidation", async () => {
  const { deps, calls } = makeDeps({ active: "A" })
  const activate = createActivation(deps)

  assert.deepEqual(await activate("A"), { ok: true, activeAccountId: "A" })
  assert.deepEqual(calls.activate, [])
  assert.equal(calls.sessions, 0)
  assert.equal(calls.invalidate, 0)
})
