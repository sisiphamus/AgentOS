#!/usr/bin/env node
// A pretend agent for the tests. What it does depends on the words it is sent.
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const say = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
const wait = new Map()
let n = 0,
  sid = '',
  stop = null,
  mcp = null
const call = (method, params) =>
  new Promise((r) => {
    wait.set(++n, r)
    say({ id: n, method, params })
  })
const up = (update) => say({ method: 'session/update', params: { sessionId: sid, update } })
const text = (t) => up({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } })
const modes = {
  currentModeId: 'ask',
  availableModes: [
    { id: 'ask', name: 'Ask first' },
    { id: 'auto', name: 'Auto' },
  ],
}
const models = {
  currentModelId: 'big',
  availableModels: [
    { modelId: 'big', name: 'Big' },
    { modelId: 'small', name: 'Small' },
  ],
}
let model = 'big'
/** One call of the app's tools, the way a real agent makes it. */
function tool(name, args) {
  return new Promise((done) => {
    const c = spawn(mcp.command, mcp.args, {
      env: { ...process.env, ...Object.fromEntries(mcp.env.map((e) => [e.name, e.value])) },
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    require('node:readline')
      .createInterface({ input: c.stdout })
      .on('line', (l) => {
        const m = JSON.parse(l)
        if (m.id === 2) {
          done(m.result)
          c.kill()
        }
      })
    for (const o of [
      { id: 1, method: 'initialize', params: {} },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/call', params: { name, arguments: args } },
    ])
      c.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
  })
}
const on = {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: { loadSession: !process.env.FAKE_NOLOAD } }),
  'session/new': (p) => {
    mcp = p.mcpServers[0]
    sid = 's' + process.pid
    return { sessionId: sid, modes, models }
  },
  'session/load': (p) => {
    mcp = p.mcpServers[0]
    sid = p.sessionId
    if (sid.startsWith('lost')) throw new Error('no such session')
    text('REPLAYED')
    return { modes, models }
  },
  'session/set_model': (p) => {
    model = p.modelId
    return {}
  },
  'session/set_mode': () => ({}),
  'session/prompt': async (p) => {
    const t = p.prompt.map((x) => x.text || `[${x.type}]`).join(' ')
    if (/crash/.test(t)) {
      console.error('Out of luck')
      process.exit(3)
    }
    if (/signin/.test(t)) throw Object.assign(new Error('Authentication required'), { code: -32000 })
    if (/use app/.test(t)) {
      const [, name, args] = /use app (\w+) (.*)/.exec(t)
      const r = await tool(name, JSON.parse(args))
      text((r.isError ? 'ERROR ' : 'GOT ') + r.content[0].text)
      return { stopReason: 'end_turn' }
    }
    if (/own tool from (\w+)/.test(t)) {
      const mcpServer = { name: 'agentos', source: /own tool from (\w+)/.exec(t)[1] }
      const r = await call('session/request_permission', {
        sessionId: sid,
        toolCall: {
          toolCallId: 't2',
          title: 'agentos: click',
          _meta: { claudeCode: { toolName: 'mcp__agentos__click', mcpServer } },
        },
        options: [
          { optionId: 'y', name: 'Yes', kind: 'allow_once' },
          { optionId: 'n', name: 'No', kind: 'reject_once' },
        ],
      })
      text('Answer: ' + JSON.stringify(r.outcome))
      return { stopReason: 'end_turn' }
    }
    if (/permission/.test(t)) {
      up({
        sessionUpdate: 'tool_call',
        toolCallId: 't1',
        title: 'rm old.txt',
        status: 'pending',
        kind: 'execute',
      })
      const r = await call('session/request_permission', {
        sessionId: sid,
        toolCall: { toolCallId: 't1', title: 'rm old.txt' },
        options: [
          { optionId: 'y', name: 'Allow', kind: 'allow_once' },
          { optionId: 'n', name: 'Reject', kind: 'reject_once' },
        ],
      })
      up({
        sessionUpdate: 'tool_call_update',
        toolCallId: 't1',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'gone' } }],
      })
      text('Answer: ' + JSON.stringify(r.outcome))
      return { stopReason: r.outcome.outcome === 'cancelled' ? 'cancelled' : 'end_turn' }
    }
    if (/slow/.test(t)) {
      text('Starting')
      const why = await new Promise((r) => {
        stop = () => r('cancelled')
        setTimeout(() => r('end_turn'), 3000)
      })
      return { stopReason: why }
    }
    if (/deaf/.test(t)) return new Promise(() => {})
    text('Echo ')
    text(`(${model}): ${t}`)
    return { stopReason: 'end_turn' }
  },
}
console.log('welcome to the fake agent') // real tools greet too
require('node:readline')
  .createInterface({ input: process.stdin })
  .on('line', async (l) => {
    const m = JSON.parse(l)
    if (!m.method) {
      wait.get(m.id)?.(m.result)
      return
    }
    if (m.method === 'session/cancel') return stop?.()
    try {
      const f = on[m.method]
      if (!f) return say({ id: m.id, error: { code: -32601, message: 'Method not found' } })
      say({ id: m.id, result: await f(m.params) })
    } catch (e) {
      say({ id: m.id, error: { code: e.code || -32603, message: e.message } })
    }
  })
  .on('close', () => process.exit())
