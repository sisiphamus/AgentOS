// The MCP server an agent starts: passes each tool call on to the running app (src/main/bridge.js).
const { TOOLS } = require('./main/bridge')
const say = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
// not fetch: it gives up after five minutes, and you may take longer to answer a question
const open = new Map()
const post = (id, o) =>
  new Promise((ok, no) => {
    const q = require('node:http').request(
      {
        host: '127.0.0.1',
        port: process.env.AGENTOS_PORT,
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.AGENTOS_KEY}` },
      },
      async (r) => {
        try {
          let b = ''
          for await (const c of r) b += c
          ok(JSON.parse(b))
        } catch (e) {
          no(e)
        }
      },
    )
    open.set(id, q)
    q.on('close', () => open.delete(id))
    q.on('error', no)
    q.end(JSON.stringify(o))
  })
async function answer(m) {
  if (m.method === 'notifications/cancelled') return open.get(m.params?.requestId)?.destroy()
  if (m.id === undefined) return
  if (m.method === 'initialize')
    return say({
      id: m.id,
      result: {
        protocolVersion: m.params?.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'agentos', version: require('../package.json').version },
      },
    })
  if (m.method === 'ping') return say({ id: m.id, result: {} })
  if (m.method === 'tools/list') return say({ id: m.id, result: { tools: TOOLS } })
  if (m.method !== 'tools/call')
    return say({ id: m.id, error: { code: -32601, message: 'Method not found' } })
  const r = await post(m.id, { name: m.params.name, args: m.params.arguments }).catch(() => ({
    error: 'AgentOS is not answering.',
  }))
  say({ id: m.id, result: { content: [{ type: 'text', text: r.error || r.text }], isError: !!r.error } })
}
require('node:readline')
  .createInterface({ input: process.stdin })
  .on('line', (l) => {
    try {
      answer(JSON.parse(l))
    } catch {}
  })
  .on('close', () => process.exit())
