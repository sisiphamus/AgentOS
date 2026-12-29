// The agents: what was said, which account runs each one, and what it is doing. Every agent is a file in <data>/agents.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { Acp } = require('./acp')
const { command, home } = require('./accounts')
const { ApiAgent } = require('./api')

const CLIENT = {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  clientInfo: { name: 'agentos', title: 'AgentOS', version: require('../../package.json').version },
}
const textOf = (c) =>
  (Array.isArray(c)
    ? c.map(textOf).filter(Boolean).join('\n')
    : c?.type === 'content'
      ? textOf(c.content)
      : c?.type === 'text'
        ? c.text
        : c?.type === 'diff'
          ? diff(c)
          : '') || ''
/** A change to a file, as the lines that go and the lines that come. */
function diff({ path: p, oldText, newText }) {
  const a = oldText ? oldText.split('\n') : [],
    b = (newText || '').split('\n')
  let s = 0,
    e = 0
  while (s < a.length && s < b.length && a[s] === b[s]) s++
  while (e < a.length - s && e < b.length - s && a.at(-1 - e) === b.at(-1 - e)) e++
  return [
    p,
    ...a.slice(s, a.length - e).map((l) => '- ' + l),
    ...b.slice(s, b.length - e).map((l) => '+ ' + l),
  ].join('\n')
}
const titleOf = (t) => {
  const l = t.trim().split('\n')[0]
  return l.length > 60 ? l.slice(0, 57).replace(/\s+\S*$/, '') + '...' : l || 'Picture'
}
/**
 * Is this a call to AgentOS's own tools (src/main/bridge.js)? They ask the user themselves, by site and in plain words,
 * so the agent's own question about the same click is answered yes. Only the agent program can say where a tool came
 * from: 'dynamic' is the server AgentOS handed it at the start, never one a folder or a page brought along.
 */
function isOurs(call) {
  const { toolName = '', mcpServer } = call?._meta?.claudeCode || {}
  return (
    mcpServer?.name === 'agentos' && mcpServer.source === 'dynamic' && toolName.startsWith('mcp__agentos__')
  )
}
/** What our own tools are called in the talk, whichever way an agent spells them. */
const PLAIN = {
  list_apps: 'Look at which apps are open',
  open_page: 'Open a page',
  read_app: 'Read the page',
  click: 'Click',
  type_text: 'Type',
}
const plain = (title) =>
  PLAIN[/^(?:mcp__|mcp\.)?agentos(?:__|[:./]\s?)(\w+)$/.exec(title)?.[1]] ||
  title.replace(/^`([^`]+)`$/, '$1')
const KEEP = 20_000 // characters kept of one tool's output
const IDLE = 30 * 60_000 // an agent nobody has talked to for this long is put away; its talk goes on where it was

class Agents {
  /** send(channel, data) tells the window. account(id) finds an account. env() is the environment agents start with. apps: { on(), mcp(threadId), tools, call(threadId, name, args) } */
  constructor({ dir, send, account, env, apps, notify = () => {} }) {
    Object.assign(this, { dir, send, account, env, apps, notify })
    this.list = new Map()
    this.live = new Map()
    this.asks = new Map()
    this.dirty = new Map()
    this.unsent = []
    this.idle = new Map()
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    for (const f of fs.readdirSync(dir)) {
      if (!/^[\w-]+\.json$/.test(f)) continue
      try {
        const t = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
        if (t.state === 'working' || t.state === 'asks') {
          t.state = 'ready'
          t.items = t.items.filter((i) => i.who !== 'ask' || i.answer)
          settle(t)
          t.items.push({
            who: 'note',
            text: 'AgentOS closed while this was working. Send a message to go on.',
          })
        }
        for (const i of t.items.filter((x) => x.queued))
          this.unsent.push({ id: t.id, text: i.text, images: i.images }) // never sent by itself later
        t.items = t.items.filter((x) => !x.queued)
        this.list.set(t.id, t)
      } catch (e) {
        console.error('could not read', f, e.message)
      } // left on disk as it is
    }
  }
  brief(t) {
    const { items, history, ...b } = t
    const last = [...items].reverse().find((i) => i.who === 'ai' || i.who === 'you' || i.who === 'err')
    return { ...b, last: (last?.text || '').slice(0, 160) }
  }
  all() {
    return [...this.list.values()].map((t) => this.brief(t))
  }
  get(id) {
    const t = this.list.get(id)
    if (!t) throw new Error('That agent is gone')
    return t
  }
  items(id) {
    return this.get(id).items
  }

  create({ account, cwd, text = '', images = [] }) {
    const dir = path.resolve(home(cwd || '~'))
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`There is no folder ${dir}`)
    this.account(account) // throws when there is none
    const t = {
      id: randomUUID(),
      title: titleOf(text),
      account,
      cwd: dir,
      at: Date.now(),
      state: 'ready',
      items: [],
      options: {},
    }
    this.list.set(t.id, t)
    this.say(t.id, text, images)
    return t.id
  }
  /** Send a message. While the agent works it waits its turn. */
  say(id, text, images = []) {
    const t = this.get(id)
    if (!text.trim() && !images.length) return
    const i = { who: 'you', text, at: Date.now(), ...(images.length ? { images } : {}) }
    if (t.state !== 'ready') i.queued = true
    t.items.push(i)
    t.at = Date.now()
    t.done = false
    if (i.queued) return this.changed(t, i)
    this.changed(t, i)
    this.turn(t, i)
  }
  async turn(t, said) {
    clearTimeout(this.idle.get(t.id))
    t.state = 'working'
    t.stopped = false
    this.changed(t)
    try {
      const a = await this.start(t)
      if (t.stopped) throw new Error('stopped')
      const why = await a.prompt(said)
      if (why === 'max_tokens')
        this.add(t, { who: 'note', text: 'The answer hit the length limit. Say "go on" to continue.' })
      else if (why === 'refusal') this.add(t, { who: 'note', text: 'The model refused to go on.' })
      else if (why === 'max_turn_requests')
        this.add(t, { who: 'note', text: 'It stopped after many steps. Say "go on" to continue.' })
      else if (why === 'cancelled') this.add(t, { who: 'note', text: 'Stopped.' })
    } catch (e) {
      if (!this.list.has(t.id)) return
      this.add(
        t,
        t.stopped
          ? { who: 'note', text: 'Stopped.' }
          : { who: 'err', text: e.message, login: e.code === -32000 },
      )
    }
    if (!this.list.has(t.id)) return
    this.dropAsks(t.id)
    t.state = 'ready'
    t.at = Date.now()
    settle(t)
    const next = t.items.find((i) => i.queued)
    if (next) {
      t.items.splice(t.items.indexOf(next), 1)
      delete next.queued
      t.items.push(next)
      this.changed(t, null, true)
      return this.turn(t, next)
    }
    this.changed(t, null, true)
    this.notify(t, 'done')
    this.idle.set(t.id, setTimeout(() => t.state === 'ready' && this.end(t.id), IDLE).unref())
  }
  async start(t) {
    const have = this.live.get(t.id)
    if (have) return have
    const acc = this.account(t.account)
    const live = acc.base ? this.startApi(t, acc) : await this.startAcp(t, acc)
    if (!this.list.has(t.id)) {
      live.close()
      throw new Error('stopped')
    }
    this.live.set(t.id, live)
    return live
  }
  startApi(t, acc) {
    t.choices = [
      {
        id: 'mode',
        name: 'Permission',
        value: t.options.mode === 'all' ? 'all' : 'ask',
        options: [
          { value: 'ask', name: 'Ask first' },
          { value: 'all', name: 'Allow everything' },
        ],
      },
    ]
    const on = this.apps.on(),
      a = new ApiAgent({
        acc: { ...acc, model: t.options.model || acc.model },
        cwd: t.cwd,
        history: (t.history ??= []),
        update: (u) => this.update(t, u),
        ask: async (q) =>
          t.options.mode === 'all'
            ? true
            : await this.ask(
                t,
                {
                  ...q,
                  options: [
                    { id: 'yes', name: 'Allow' },
                    { id: 'all', name: 'Allow everything in this chat' },
                    { id: 'no', name: 'No' },
                  ],
                },
                (o) => {
                  if (o === 'all') t.options.mode = t.choices[0].value = 'all'
                  return o === 'yes' || o === 'all'
                },
                false,
              ),
        extra: on ? { tools: this.apps.tools, call: (n, x) => this.apps.call(t.id, n, x) } : null,
      })
    return {
      prompt: (i) =>
        a.prompt(
          i.images
            ? [
                { type: 'text', text: i.text },
                ...i.images.map((p) => ({
                  type: 'image_url',
                  image_url: { url: `data:${p.type};base64,${p.data}` },
                })),
              ]
            : i.text,
        ),
      cancel: () => a.cancel(),
      close: () => a.cancel(),
      set: (k, v) => {
        if (k === 'model') a.acc.model = v
      },
    }
  }
  async startAcp(t, acc) {
    const { cmd, args, env, own } = command(acc)
    let quiet = false,
      sid = ''
    const c = new Acp(
      { cmd, args, cwd: own ? this.dir : t.cwd, env: { ...this.env(), ...env } },
      (method, p) => {
        if (method === 'session/update') {
          if (!quiet) this.update(t, p.update)
          return null
        }
        if (method === 'session/request_permission') {
          const once = this.apps.on() && isOurs(p.toolCall) && p.options.find((o) => o.kind === 'allow_once')
          if (once) return { outcome: { outcome: 'selected', optionId: once.optionId } }
          const call = p.toolCall || {},
            seen = t.items.findLast((x) => x.who === 'tool' && x.id === call.toolCallId) || {} // some agents tell it once, before they ask
          return this.ask(
            t,
            {
              title: call.title || seen.title || 'Go ahead?',
              detail: textOf(call.content) || detail(call.rawInput) || seen.what || seen.out || '',
              options: p.options.map((o) => ({ id: o.optionId, name: o.name, kind: o.kind })),
            },
            (o) => ({ outcome: { outcome: 'selected', optionId: o } }),
            { outcome: { outcome: 'cancelled' } },
          )
        }
      },
      () => {
        if (this.live.get(t.id)?.c === c) this.live.delete(t.id)
      },
    )
    const stop = () => c.close()
    this.starting ??= new Map()
    this.starting.set(t.id, stop)
    try {
      const hi = await c.call('initialize', CLIENT, 180_000) // the first start downloads the adapter
      const cap = hi?.agentCapabilities || {},
        mcpServers = this.apps.on() ? [this.apps.mcp(t.id)] : [],
        base = { cwd: t.cwd, mcpServers }
      let s,
        again = false
      if (t.sid && (cap.sessionCapabilities?.resume || cap.loadSession)) {
        quiet = true // loading replays the whole talk, which is already here
        try {
          s = await c.call(
            cap.sessionCapabilities?.resume ? 'session/resume' : 'session/load',
            { sessionId: t.sid, ...base },
            60_000,
          )
          sid = t.sid
        } catch {
          s = null
        }
        quiet = false
      }
      if (!s) {
        again = t.items.filter((i) => i.who === 'ai').length > 0
        s = await c.call('session/new', base, 90_000)
        sid = t.sid = s.sessionId
      }
      this.choices(t, s)
      for (const [k, v] of Object.entries(t.options))
        if (t.choices?.some((x) => x.id === k && x.value !== v && x.options.some((o) => o.value === v)))
          await this.put(c, sid, t, k, v).catch(() => {})
      this.changed(t)
      return {
        c,
        close: stop,
        cancel: () => c.notify('session/cancel', { sessionId: sid }),
        set: (k, v) => this.put(c, sid, t, k, v),
        prompt: async (i) => {
          let text = i.text
          if (again) {
            again = false
            text = `Earlier in this conversation:\n\n${recap(t, i)}\n\nNow:\n\n${text}`
          } // the tool lost its own copy
          const prompt = [
            ...(text ? [{ type: 'text', text }] : []),
            ...(i.images || []).map((p) => ({ type: 'image', mimeType: p.type, data: p.data })),
          ]
          return (await c.call('session/prompt', { sessionId: sid, prompt }))?.stopReason
        },
      }
    } catch (e) {
      c.close()
      throw e
    } finally {
      this.starting.delete(t.id)
    }
  }
  /** Models, modes and the like: some agents list them as models and modes, newer ones as config options. */
  choices(t, s) {
    const out = (s?.configOptions || [])
      .filter((o) => o.type === 'select')
      .map((o) => ({
        id: o.id,
        name: o.name,
        how: 'config',
        value: o.currentValue,
        options: o.options.flatMap((x) => x.options || [x]).map((x) => ({ value: x.value, name: x.name })),
      }))
    if (s?.models?.availableModels?.length && !out.some((o) => o.id === 'model'))
      out.unshift({
        id: 'model',
        name: 'Model',
        how: 'model',
        value: s.models.currentModelId,
        options: s.models.availableModels.map((m) => ({ value: m.modelId, name: m.name })),
      })
    if (s?.modes?.availableModes?.length && !out.some((o) => o.id === 'mode'))
      out.push({
        id: 'mode',
        name: 'Mode',
        how: 'mode',
        value: s.modes.currentModeId,
        options: s.modes.availableModes.map((m) => ({ value: m.id, name: m.name })),
      })
    if (out.length) t.choices = out
  }
  async put(c, sessionId, t, k, value) {
    const o = t.choices?.find((x) => x.id === k)
    if (!o) return
    if (o.how === 'config') {
      const r = await c.call('session/set_config_option', { sessionId, configId: k, value }, 20_000)
      if (r?.configOptions) {
        const rest = t.choices.filter((x) => x.how !== 'config')
        this.choices(t, r)
        t.choices.push(...rest.filter((x) => !t.choices.some((y) => y.id === x.id)))
      }
    } else if (o.how === 'mode') await c.call('session/set_mode', { sessionId, modeId: value }, 20_000)
    else await c.call('session/set_model', { sessionId, modelId: value }, 20_000)
    const now = t.choices.find((x) => x.id === k)
    if (now) now.value = value
  }
  async set(id, k, v) {
    const t = this.get(id),
      live = this.live.get(id)
    if (live) await live.set(k, v)
    t.options[k] = v
    const o = t.choices?.find((x) => x.id === k)
    if (o) o.value = v
    this.changed(t)
  }

  update(t, u) {
    if (!u || !this.list.has(t.id)) return
    const last = t.items.at(-1)
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = textOf(u.content)
        if (!text) return
        const same = last?.who === 'ai' && (!u.messageId || !last.mid || last.mid === u.messageId)
        if (same) {
          last.text += text
          return this.changed(t, last)
        }
        return this.add(t, { who: 'ai', text, ...(u.messageId ? { mid: u.messageId } : {}) })
      }
      case 'tool_call':
      case 'tool_call_update': {
        let i = t.items.findLast((x) => x.who === 'tool' && x.id === u.toolCallId)
        if (!i) {
          i = { who: 'tool', id: u.toolCallId, title: 'Working', status: 'pending' }
          t.items.push(i)
        }
        if (u.title) i.title = plain(u.title)
        if (u.status) i.status = u.status
        if (u.rawInput) i.what = detail(u.rawInput).slice(0, KEEP)
        if (u.kind) i.kind = u.kind
        if (u.locations?.[0]?.path) i.file = u.locations[0].path
        const out = textOf(u.content) || (typeof u.rawOutput === 'string' ? u.rawOutput : '')
        if (out) i.out = out.slice(0, KEEP)
        return this.changed(t, i)
      }
      case 'plan': {
        const start = t.items.findLastIndex((x) => x.who === 'you')
        let i = t.items.slice(start + 1).find((x) => x.who === 'plan')
        const steps = u.entries.map((e) => ({ text: e.content, status: e.status }))
        if (i) {
          i.steps = steps
          return this.changed(t, i)
        }
        return this.add(t, { who: 'plan', steps })
      }
      case 'usage_update':
        if (u.size) {
          t.full = Math.round((u.used / u.size) * 100)
          this.changed(t)
        }
        return
      case 'current_mode_update': {
        const m = t.choices?.find((x) => x.id === 'mode')
        if (m) {
          m.value = u.currentModeId
          this.changed(t)
        }
        return
      }
      case 'config_option_update':
        this.choices(t, u)
        return this.changed(t)
      case 'session_info_update':
        if (u.title && !t.named) {
          t.title = u.title
          this.changed(t)
        }
    }
  }
  /** A question in the talk. Resolves to answer(optionId), or to no when the turn is stopped. */
  ask(t, q, answer, no) {
    if (t.state === 'ready') return Promise.resolve(no) // nothing is running that could use the answer
    const all = q.detail || ''
    return new Promise((done) => {
      const i = {
        who: 'ask',
        id: randomUUID(),
        ...q,
        detail:
          all.length > KEEP
            ? `${all.slice(0, KEEP)}\n[... ${all.length - KEEP} more characters are not shown]`
            : all,
      }
      this.asks.set(i.id, {
        t,
        i,
        pick: (o) => {
          this.asks.delete(i.id)
          i.answer = o === null ? 'Stopped' : i.options.find((x) => x.id === o)?.name || o
          if (![...this.asks.values()].some((a) => a.t === t) && t.state === 'asks') t.state = 'working'
          this.changed(t, i)
          done(o === null ? no : answer(o))
        },
      })
      t.items.push(i)
      t.state = 'asks'
      this.changed(t, i)
      this.notify(t, 'asks')
    })
  }
  answer(askId, option) {
    const a = this.asks.get(askId)
    if (a && a.i.options.some((o) => o.id === option)) a.pick(option)
  }
  dropAsks(id) {
    for (const a of [...this.asks.values()]) if (a.t.id === id) a.pick(null)
  }
  stop(id) {
    const t = this.get(id)
    if (t.state === 'ready') return
    t.stopped = true
    for (const i of t.items.filter((x) => x.queued)) {
      t.items.splice(t.items.indexOf(i), 1)
      this.send('unsent', { id, text: i.text, images: i.images })
    } // back in the box, not lost
    this.dropAsks(id)
    const live = this.live.get(id)
    if (!live) {
      this.starting?.get(id)?.()
      return this.changed(t, null, true)
    }
    live.cancel()
    this.changed(t, null, true)
    // an agent that does not listen is ended; the talk goes on in a new one
    clearTimeout(t.id && this.kill?.get(id))
    ;(this.kill ??= new Map()).set(
      id,
      setTimeout(() => {
        if (t.stopped && t.state !== 'ready' && this.live.get(id) === live) {
          this.live.delete(id)
          live.close()
        }
      }, 8000),
    )
  }
  edit(id, p) {
    const t = this.get(id)
    if (typeof p.title === 'string' && p.title.trim()) {
      t.title = p.title.trim()
      t.named = true
    }
    if ('pinned' in p) t.pinned = !!p.pinned
    if ('done' in p) {
      t.done = !!p.done
      if (t.done && t.state === 'ready') this.end(id)
    }
    this.changed(t)
  }
  end(id) {
    clearTimeout(this.idle.get(id))
    this.idle.delete(id)
    const l = this.live.get(id)
    this.live.delete(id)
    l?.close()
  }
  remove(id) {
    const t = this.get(id)
    t.stopped = true
    this.list.delete(id)
    this.dropAsks(id)
    this.starting?.get(id)?.()
    this.end(id)
    clearTimeout(this.dirty.get(id))
    this.dirty.delete(id)
    fs.rmSync(this.file(id), { force: true })
    this.send('gone', id)
  }
  /** Agents of an account start again with its new settings. */
  restart(account) {
    for (const t of this.list.values())
      if ((!account || t.account === account) && t.state === 'ready') this.end(t.id)
  }

  add(t, i) {
    t.items.push(i)
    this.changed(t, i)
  }
  /** Tell the window (all: every item) and write the file, at most once a second. */
  changed(t, item, all) {
    if (!this.list.has(t.id)) return
    this.send('agent', {
      agent: this.brief(t),
      ...(all ? { items: t.items } : item ? { at: t.items.indexOf(item), item } : {}),
    })
    if (!this.dirty.has(t.id))
      this.dirty.set(
        t.id,
        setTimeout(() => this.write(t), 1000),
      )
  }
  file(id) {
    return path.join(this.dir, id + '.json')
  }
  write(t) {
    clearTimeout(this.dirty.get(t.id))
    this.dirty.delete(t.id)
    const f = this.file(t.id)
    try {
      fs.writeFileSync(f + '.new', JSON.stringify(t), { mode: 0o600 })
      fs.renameSync(f + '.new', f)
    } catch (e) {
      console.error('could not save', e.message)
    }
  }
  quit() {
    for (const id of [...this.dirty.keys()]) this.write(this.list.get(id))
    for (const id of [...this.live.keys()]) this.end(id)
    for (const s of this.starting?.values() || []) s()
  }
}
/** Steps left open when a turn ends are over. */
function settle(t) {
  for (const i of t.items)
    if (i.who === 'tool' && (i.status === 'pending' || i.status === 'in_progress')) i.status = 'completed'
}
function detail(r) {
  if (!r || typeof r !== 'object') return ''
  return typeof r.command === 'string' ? r.command : Object.keys(r).length ? JSON.stringify(r, null, 2) : ''
}
function recap(t, now) {
  const s = t.items
    .filter((i) => i !== now && !i.queued && (i.who === 'you' || i.who === 'ai'))
    .map((i) => `${i.who === 'you' ? 'User' : 'You'}: ${i.text}`)
    .join('\n\n')
  return s.length > 24_000 ? '[...]\n' + s.slice(-24_000) : s
}
module.exports = { Agents, textOf, titleOf }
