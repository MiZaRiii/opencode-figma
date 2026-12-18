import test from "node:test"
import assert from "node:assert/strict"
import { recovery } from "../src/recovery.ts"
import { createActivation } from "../src/activation.ts"

function setup() {
  const db = new Map(), sent = []
  const root = "ses_root"
  const rows = new Map()
  function add(id, parentID = root, providerID = "openai") {
    const s = { id, parentID, agent: "astra-worker", model: { id: "gpt-6.3-astra", providerID },
      time: { busy: { epochMilliseconds: Date.now() - 1000 }, idle: Date.now() - 2000 }, outcome: "succeeded" }
    rows.set(id, s)
    return s
  }
  add(root, null).agent = "build"
  const host = {
    storage: { get: async k => db.get(k), set: async (k,v) => db.set(k, structuredClone(v)), remove: async k => db.delete(k) },
    session: {
      get: async ({sessionID}) => rows.get(sessionID),
      list: async ({cursor}) => ({ data: [...rows.values()].slice(cursor ? 1 : 0, cursor ? undefined : 1), cursor: {next: cursor ? undefined : "next"} }),
      prompt: async input => sent.push(input),
    },
  }
  const api = recovery(host)
  const stop = (s, outcome = "failed") => { s.time.idle = Date.now(); s.outcome = outcome }
  const switchNow = async () => api.save(await api.snapshot(root))
  return {host, root, sent, add, api, stop, switchNow}
}

test("resume same OpenAI sessions once, including late failure; leave DeepSeek alone", async () => {
  const {host,root,sent,add,api,stop,switchNow} = setup()
  const a = add("ses_a"), b = add("ses_b"), d = add("ses_d",root,"deepseek")
  await switchNow()
  stop(a); stop(d)
  await api.terminal(a.id,true)
  assert.equal(sent.length,0)
  const afterReload = recovery(host)
  await Promise.all([afterReload.resume(root),afterReload.resume(root)])
  assert.deepEqual(sent.map(x=>x.sessionID),[a.id])
  stop(b)
  await Promise.all([afterReload.terminal(b.id,true),afterReload.terminal(b.id,true)])
  assert.deepEqual(sent.map(x=>x.sessionID),[a.id,b.id])
  assert.notEqual(sent[0].id,sent[1].id)
})

test("quota failure before switching is eligible, unrelated old failure is not", async () => {
  const {root,sent,add,api,stop,switchNow} = setup()
  const a = add("ses_a"), b = add("ses_b")
  stop(a); stop(b)
  await api.terminal(a.id,true)
  await api.terminal(b.id,false)
  await switchNow()
  await api.resume(root)
  assert.deepEqual(sent.map(x=>x.sessionID),[a.id])
})

test("after continuation, inactivity is recoverable but manual stop is final", async () => {
  const {root,sent,add,api,stop,switchNow} = setup()
  const a = add("ses_a"), b = add("ses_b")
  await switchNow()
  await api.resume(root)
  stop(a,"interrupted"); stop(b,"interrupted")
  await api.terminal(a.id,false,"user")
  await api.terminal(b.id,false,"inactivity")
  assert.deepEqual(sent.map(x=>x.sessionID),[b.id])
})

test("no revival of success, cancellation, changed role, newer execution or moved child", async () => {
  const {root,sent,add,api,stop,switchNow} = setup()
  const all = ["a","b","c","d","e"].map(x=>add("ses_"+x))
  await switchNow()
  all.forEach(s=>stop(s))
  all[0].outcome="succeeded"; all[1].outcome="interrupted"; all[2].agent="other"
  all[3].time.busy=Date.now()-50; all[4].parentID="ses_other"
  await api.resume(root)
  assert.equal(sent.length,0)
})

test("unrelated OpenAI work blocks global change, unrelated DeepSeek does not", async () => {
  const {root,add,api,stop} = setup()
  add("ses_ds",null,"deepseek")
  const other=add("ses_other",null)
  assert.equal(await api.snapshot(root),null)
  stop(other,"succeeded")
  assert.deepEqual((await api.snapshot(root)).children,[])
})

test("unconfirmed account change cannot arm a batch", async () => {
  const {root,add,api,stop,sent} = setup()
  const child = add("ses_child")
  const activate = createActivation({
    connections:async()=>[{id:"B",ready:true}], activeId:async()=>"A", activate:async()=>{},invalidate:()=>{},
    prepareSwitch:async id=>{ const batch=await api.snapshot(id); return ()=>api.save(batch) },
  })
  assert.equal((await activate("B",root)).ok,false)
  stop(child)
  await api.resume(root)
  assert.equal(sent.length,0)
})
