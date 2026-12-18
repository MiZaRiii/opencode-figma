export type Selectable = { id: string; ready: boolean }
export type ActivationResult =
  | { ok: true; activeAccountId: string }
  | { ok: false; reason: "busy" | "unavailable" | "unconfirmed" }

type ActivationDependencies = {
  connections(): Promise<Selectable[]>
  activeId(): Promise<string | null>
  prepareSwitch(root?: string): Promise<null | (() => Promise<void>)>
  activate(id: string): Promise<void>
  invalidate(): void
}

export function createActivation(deps: ActivationDependencies) {
  let switching = false
  return async (id: string, root?: string): Promise<ActivationResult> => {
    if (switching) return { ok: false, reason: "busy" }
    switching = true
    let attempted = false
    try {
      const connections = await deps.connections()
      const target = connections.find((connection) => connection.id === id)
      if (!target?.ready) return { ok: false, reason: "unavailable" }
      if ((await deps.activeId()) === id) return { ok: true, activeAccountId: id }
      const commit = await deps.prepareSwitch(root)
      if (!commit) return { ok: false, reason: "busy" }
      attempted = true
      await deps.activate(id)
      if ((await deps.activeId()) !== id) return { ok: false, reason: "unconfirmed" }
      await commit()
      return { ok: true, activeAccountId: id }
    } catch {
      return { ok: false, reason: "unconfirmed" }
    } finally {
      if (attempted) deps.invalidate()
      switching = false
    }
  }
}
