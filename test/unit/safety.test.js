// The rules that keep an agent, a folder or a page from getting more than you allowed.
const { test, after } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const clean = require('../clean')
const { Bridge } = require('../../src/main/bridge')
const { Agents, textOf } = require('../../src/main/agents')
const { TOOLS, address } = require('../../src/main/accounts')
const { inside, recent, mend, run } = require('../../src/main/api')
const { Acp } = require('../../src/main/acp')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-safe-'))
after(() => clean(tmp))

function bridge({ say = 'yes', leadsTo } = {}) {
  const asked = [],
    did = [],
    b = new Bridge({
      on: () => true,
      label: async () => 'Send',
      name: (_n, a) => ({ host: a.at || 'one.test', name: a.at || 'one.test' }),
      allow: async (_t, q) => {
        asked.push(`${q.title} ${q.detail}`)
        return typeof say === 'function' ? say(q) : say
      },
      act: async (n, a, see) => {
        if (typeof see === 'function') await see(leadsTo || a.at || 'one.test')
        did.push(n)
        return 'text'
      },
    })
  return Object.assign(b, { asked, did })
}
test('yes to one site is not yes to the site it leads to', async () => {
  const b = bridge({ leadsTo: 'mail.test', say: (q) => (/mail/.test(q.title) ? 'no' : 'yes') })
  await assert.rejects(b.call('t', 'open_page', { url: 'https://one.test/x' }), /said no/)
  assert.equal(b.asked.length, 2)
  assert.match(b.asked[1], /Read mail\.test\?/)
  assert.deepEqual(b.did, [])
})
test('one site is asked once for each call, or once for the chat', async () => {
  const b = bridge()
  await b.call('t', 'read_app', {})
  assert.equal(b.asked.length, 1)
  await b.call('t', 'read_app', {})
  assert.equal(b.asked.length, 2)
  const c = bridge({ say: 'chat' })
  await c.call('t', 'read_app', {})
  await c.call('t', 'read_app', {})
  assert.equal(c.asked.length, 1)
  await c.call('other', 'read_app', {})
  assert.equal(c.asked.length, 2)
  await c.call('t', 'click', { number: 1 })
  assert.equal(c.asked.length, 3)
})
test('the question for a click names what is clicked', async () => {
  const b = bridge()
  await b.call('t', 'click', { number: 4 })
  assert.match(b.asked[0], /Click: Send/)
})
test('a yes that comes after the agent gave up does nothing', async () => {
  const stop = new AbortController(),
    b = bridge({
      say: () => {
        stop.abort()
        return 'yes'
      },
    })
  await assert.rejects(b.call('t', 'click', { number: 1 }, stop.signal), /stopped waiting/)
  assert.deepEqual(b.did, [])
})
test('the local address wants the key of a chat', async () => {
  const b = bridge()
  await b.listen()
  const url = `http://127.0.0.1:${b.server.address().port}/`,
    key = b.mcp('t').env.find((e) => e.name === 'AGENTOS_KEY').value
  assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 403)
  assert.deepEqual(
    await (
      await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}` },
        body: JSON.stringify({ name: 'read_app' }),
      })
    ).json(),
    { text: 'text' },
  )
  b.server.close()
  b.server.closeAllConnections()
})
test('a key only travels locked, or stays on this computer', () => {
  for (const ok of [
    'https://api.x.ai/v1',
    'http://127.0.0.1:11434/v1',
    'http://localhost:1/v1',
    'http://[::1]:1/v1',
  ])
    assert.equal(address(ok, 'k'), ok)
  for (const bad of [
    'http://192.168.1.5/v1',
    'http://127.evil.com/v1',
    'http://localhost.evil.com/v1',
    'file:///x',
    'nonsense',
  ])
    assert.throws(() => address(bad, 'k'))
  assert.equal(address('http://192.168.1.5/v1', ''), 'http://192.168.1.5/v1')
})
test('reading is free only in plain places of a project folder', async () => {
  const free = async (root, p) => (await inside(root, p)).free
  assert.equal(await free(tmp, 'a.txt'), true)
  assert.equal(await free(tmp, '.env'), false)
  assert.equal(await free(tmp, '.git/config'), false)
  assert.equal(await free(os.homedir(), 'notes.txt'), false)
  assert.equal(await free('/', 'etc/hosts'), false)
})
test('a long talk is cut at the start, from a message of the user on', () => {
  const m = (role, n) => ({ role, content: 'x'.repeat(n) }),
    all = [m('user', 50), m('assistant', 50), m('user', 50), m('assistant', 50)]
  assert.equal(recent(all).length, 4)
  assert.deepEqual(recent(all, 200), all.slice(2))
  assert.deepEqual(recent([m('user', 900)], 200), [m('user', 900)])
})
test('a picture does not push the talk out', () => {
  const all = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: 'b' },
    {
      role: 'user',
      content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'A'.repeat(900_000) } }],
    },
  ]
  assert.equal(recent(all).length, 3)
})
test('a talk cut off in the middle of a step is made whole', () => {
  const c = (id) => ({ id, function: { name: 'x', arguments: '{}' } }),
    all = mend([
      { role: 'user' },
      { role: 'assistant', tool_calls: [c('1'), c('2')] },
      { role: 'tool', tool_call_id: '1' },
      { role: 'user' },
    ])
  assert.deepEqual(
    all.map((m) => m.tool_call_id || m.role),
    ['user', 'assistant', '1', '2', 'user'],
  )
})
test(
  'a command that leaves something running does not hold the talk up',
  { skip: process.platform === 'win32' },
  async () => {
    // a program in a group of its own, out of reach of the stop (a Mac has no setsid command)
    const code = 'require("child_process").spawn("sleep", ["5"], { detached: true, stdio: "inherit" })'
    const alone = `"${process.execPath}" -e '${code}'`
    const t = Date.now()
    assert.match(await run('echo hi; sleep 5 &', tmp, new AbortController().signal), /hi/)
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 200)
    assert.match(await run(alone, tmp, stop.signal), /stopped/)
    assert.ok(Date.now() - t < 3500)
  },
)
test('a call the agent cancels is taken back', async () => {
  let gone
  const b = bridge({ say: () => new Promise(() => {}) }),
    call = b.call.bind(b)
  b.call = (t, n, a, s) => {
    s.addEventListener('abort', () => {
      gone = true
    })
    return call(t, n, a, s)
  }
  await b.listen()
  const m = b.mcp('t'),
    c = require('node:child_process').spawn(process.execPath, m.args, {
      env: { ...process.env, ...Object.fromEntries(m.env.map((e) => [e.name, e.value])) },
      stdio: ['pipe', 'ignore', 'inherit'],
    }),
    say = (o) => c.stdin.write(JSON.stringify(o) + '\n')
  say({ id: 7, method: 'tools/call', params: { name: 'click', arguments: { number: 1 } } })
  await new Promise((r) => setTimeout(r, 700))
  say({ method: 'notifications/cancelled', params: { requestId: 7 } })
  for (let i = 0; i < 100 && !gone; i++) await new Promise((r) => setTimeout(r, 30))
  assert.ok(gone)
  c.kill()
  b.server.close()
  b.server.closeAllConnections()
})
test('a change to a file is shown as the lines that go and come', () =>
  assert.equal(
    textOf([{ type: 'diff', path: 'a.js', oldText: 'one\ntwo\nthree', newText: 'one\n2\nthree' }]),
    'a.js\n- two\n+ 2',
  ))
test('npx never starts in the folder the agent works in', () => {
  for (const id of ['claude', 'codex']) assert.equal(TOOLS.find((t) => t.id === id).run('x').own, true)
})

const agents = (dir) =>
  new Agents({
    dir,
    send() {},
    account: () => ({ id: 'f', command: 'nothing' }),
    env: () => process.env,
    apps: { on: () => false },
  })
test('messages that waited when the app closed go back in the box, and are not sent later', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'q-'))
  fs.writeFileSync(
    path.join(dir, 'a.json'),
    JSON.stringify({
      id: 'a',
      title: 'a',
      account: 'f',
      cwd: tmp,
      state: 'working',
      options: {},
      items: [
        { who: 'you', text: 'now' },
        { who: 'you', text: 'later', queued: true, images: [{ type: 'image/png', data: 'A' }] },
      ],
    }),
  )
  const a = agents(dir)
  assert.deepEqual(a.unsent, [{ id: 'a', text: 'later', images: [{ type: 'image/png', data: 'A' }] }])
  assert.ok(!a.items('a').some((i) => i.queued))
})
test('a question from an agent that is not working is refused', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'r-'))
  fs.writeFileSync(
    path.join(dir, 'a.json'),
    JSON.stringify({ id: 'a', title: 'a', account: 'f', cwd: tmp, state: 'ready', options: {}, items: [] }),
  )
  const a = agents(dir)
  assert.equal(await a.ask(a.get('a'), { title: 'x', options: [] }, (o) => o, 'no'), 'no')
  assert.equal(a.get('a').state, 'ready')
})
test(
  'a crash is noticed although a child still holds the output, and one that ignores the end is ended',
  { skip: process.platform === 'win32' },
  async () => {
    const gone = (script) =>
      new Promise((ok) => {
        const c = new Acp(
          { cmd: process.execPath, args: ['-e', script] },
          () => {},
          () => ok(true),
        )
        c.child.stdout.once('data', () => c.close())
      })
    const t = Date.now()
    await gone(
      "require('child_process').spawn('sleep',['6'],{stdio:'inherit'});setTimeout(()=>process.exit(1),100)",
    )
    assert.ok(Date.now() - t < 4000)
    await gone("process.on('SIGTERM',()=>{});console.log('up');setInterval(()=>{},1000)")
    assert.ok(Date.now() - t < 9000)
  },
)

test('sending, deleting and buying are asked about every time, also after yes for the whole chat', async () => {
  let label = 'Next page'
  const asked = [],
    b = new Bridge({
      on: () => true,
      label: async () => label,
      name: () => ({ host: 'one.test', name: 'one.test' }),
      allow: async (_t, q) => (asked.push(q.always), q.always ? 'yes' : 'chat'),
      act: async () => 'ok',
    })
  const click = () => b.call('t', 'click', { number: 1 })
  const type = (enter) => b.call('t', 'type_text', { number: 1, text: 'x', enter })
  await click()
  await click()
  assert.deepEqual(asked, [false]) // yes for the chat covers the ordinary ones
  for (label of ['Send', 'Delete forever', 'Place order']) await click()
  label = 'Message Ada'
  await type(false)
  await type(true)
  label = 'Search mail'
  await type(true)
  assert.deepEqual(asked, [false, true, true, true, true])
})
