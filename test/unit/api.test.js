const { test, before, after } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { ApiAgent, inside, models, readStream } = require('../../src/main/api')
const { words } = require('../../src/main/accounts')
const fakeApi = require('../fake-api')
let api, cwd, out
before(async () => {
  api = await fakeApi()
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-api-'))
  cwd = path.join(out, 'work')
  fs.mkdirSync(cwd)
})
after(() => {
  api.close()
  fs.rmSync(out, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})
function make({ yes = true, key = 'good', extra } = {}) {
  const seen = [],
    asked = [],
    a = new ApiAgent({
      acc: { base: api.base, key, model: 'm1' },
      cwd,
      update: (u) => seen.push(u),
      ask: async (q) => {
        asked.push(q)
        return yes
      },
      extra,
    })
  return Object.assign(a, {
    seen,
    asked,
    text: () =>
      seen
        .filter((u) => u.sessionUpdate === 'agent_message_chunk')
        .map((u) => u.content.text)
        .join(''),
  })
}
const tool = (n, a) => `tool ${n} ${JSON.stringify(a)}`

test('letters cut in half by the network arrive whole', async () => {
  const a = make()
  assert.equal(await a.prompt('you'), 'end_turn')
  assert.equal(a.text(), 'Héllo you')
})
test('a command is asked about, run, and its output goes back', async () => {
  const a = make()
  const command = 'node -e "console.log(40+2); process.exit(3)"' // the same words work in every system's shell
  await a.prompt(tool('run_command', { command }))
  assert.equal(a.asked[0].title, command)
  assert.match(a.text(), /42\s+\[exit code 3\]/)
})
test('no means it does not run', async () => {
  const a = make({ yes: false })
  await a.prompt(tool('run_command', { command: 'touch bad' }))
  assert.match(a.text(), /user said no/)
  assert.ok(!fs.existsSync(path.join(cwd, 'bad')))
})
test('reading inside the folder is free; outside, also through a link, is asked', async () => {
  fs.writeFileSync(path.join(cwd, 'in.txt'), 'IN')
  fs.writeFileSync(path.join(out, 'secret'), 'OUT')
  fs.symlinkSync(path.join(out, 'secret'), path.join(cwd, 'link'))
  const a = make({ yes: false })
  await a.prompt(tool('read_file', { path: 'in.txt' }))
  assert.match(a.text(), /IN/)
  assert.equal(a.asked.length, 0)
  for (const p of ['../secret', 'link', path.join(out, 'secret')])
    await a.prompt(tool('read_file', { path: p }))
  assert.equal(a.asked.length, 3)
  assert.doesNotMatch(a.text(), /OUT/)
  assert.equal((await inside(cwd, 'new/deep/file')).ok, true)
  assert.equal((await inside(cwd, '../workshop/x')).ok, false)
})
test('files are written, folders made', async () => {
  const a = make()
  await a.prompt(tool('write_file', { path: 'a/b.txt', content: 'hé' }))
  assert.equal(fs.readFileSync(path.join(cwd, 'a/b.txt'), 'utf8'), 'hé')
  assert.equal(a.asked.length, 1)
})
test('stop ends a running command and the talk stays valid', async () => {
  const a = make(),
    t = Date.now(),
    p = a.prompt(tool('run_command', { command: 'sleep 30' }))
  setTimeout(() => a.cancel(), 400)
  assert.equal(await p, 'cancelled')
  assert.ok(Date.now() - t < 5000)
  assert.equal(a.messages.at(-1).role, 'tool')
  assert.equal(await a.prompt('ok'), 'end_turn')
})
test('stop in the middle of words', async () => {
  const a = make(),
    p = a.prompt('hang')
  setTimeout(() => a.cancel(), 300)
  assert.equal(await p, 'cancelled')
  assert.deepEqual(
    a.messages.map((m) => m.role),
    ['user', 'assistant'],
  )
})
test('a wrong key says so, and the question is not sent twice', async () => {
  const a = make({ key: 'bad' })
  await assert.rejects(a.prompt('x'), /key was refused.*bad key/)
  assert.equal(a.messages.length, 0)
})
test('nothing listening says so', async () => {
  const a = make()
  a.acc.base = 'http://127.0.0.1:9/v1'
  await assert.rejects(a.prompt('x'))
})
test('the app tools are offered and called', async () => {
  const a = make({
    extra: {
      tools: [{ type: 'function', function: { name: 'read_app' } }],
      call: async (n, x) => `${n}:${x.app}`,
    },
  })
  await a.prompt(tool('read_app', { app: 'mail' }))
  assert.match(a.text(), /read_app:mail/)
})
test('tool calls without an index, sent whole', async () => {
  const one = (id) =>
    `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ id, function: { name: 'f', arguments: '{}' } }] } }] })}\n\n`
  const { msg } = await readStream([Buffer.from(one('a') + one('b'))], () => {})
  assert.deepEqual(
    msg.tool_calls.map((c) => c.id),
    ['a', 'b'],
  )
})
test('models are listed', async () =>
  assert.deepEqual(await models({ base: api.base, key: 'good' }), ['m1', 'm2']))
test('a command is split into words', () =>
  assert.deepEqual(words(`goose acp --name "my agent" 'x y'`), ['goose', 'acp', '--name', 'my agent', 'x y']))
