// RpcAsync wraps input itself. Its response is the HTTP envelope, not the
// result returned by the typed JS client used in pre-Rune Desktop.
/** @param {ServerService} server */
async function call(server, target, method, input) {
  const res = await server.RpcAsync("balance", method, input, {
    server: target.server, directory: target.directory, timeout: 25,
  })
  if (!res?.ok) throw new Error(res?.json?.type || "rpc")
  const output = res.json?.output ?? res.json?.data?.output
  if (!output) throw new Error("rpc")
  return output
}

module.exports = { call }
