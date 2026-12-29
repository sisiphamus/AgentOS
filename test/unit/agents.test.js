const { test, after } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Agents } = require('../../src/main/agents')
const FAKE = path.join(__dirname, '../fake-acp.js')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-'))
const open = []
after(() => {
  open.forEach((a) => a.quit())
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})
function make(dir = fs.mkdtempSync(path.join(tmp, 'd-')), env = {}, appsOn = false) {
  const sent = [],
    a = new Agents({
      dir,
      send: (w, d) => sent.push([w, d]),
      account: (id) => {
        if (id !== 'fake') throw new Error('gone')
        return { id, name: 'Fake', command: `"${process.execPath}" "${FAKE}"` }
      },
      env: () => ({ ...process.env, ...env }),
      apps: { on: () => appsOn, mcp: () => ({ name: 'agentos', command: 'true', args: [], env: [] }) },
    })
  open.push(a)
  return Object.assign(a, { sent, dirName: dir })
}
const until = async (f, ms = 12000) => {
  const end = Date.now() + ms
  for (;;) {
    const v = f()
    if (v) return v
    if (Date.now() > end) throw new Error('waited too long for ' + f)
    await new Promise((r) => setTimeout(r, 15))
  }
}
const ready = (a, id) => until(() => a.get(id).state === 'ready')
const said = (a, id) =>
  a
    .items(id)
    .filter((i) => i.who === 'ai')
    .map((i) => i.text)
const start = (a, text, more) => a.create({ account: 'fake', cwd: tmp, text, ...more })

test('an answer in pieces is one message, and a second message keeps the talk', async () => {
  const a = make(),
    id = start(a, 'hello there')
  assert.equal(a.get(id).title, 'hello there')
  await ready(a, id)
  assert.deepEqual(said(a, id), ['Echo (big): hello there'])
  a.say(id, 'again')
  await ready(a, id)
  assert.deepEqual(said(a, id), ['Echo (big): hello there', 'Echo (big): again'])
})
test('pictures are sent, and a picture alone is enough', async () => {
  const a = make(),
    id = start(a, '', { images: [{ type: 'image/png', data: 'AAAA' }] })
  await ready(a, id)
  assert.deepEqual(said(a, id), ['Echo (big): [image]'])
})
test('a question waits for the answer', async () => {
  const a = make(),
    id = start(a, 'needs permission'),
    q = await until(() => a.items(id).find((i) => i.who === 'ask'))
  assert.equal(a.get(id).state, 'asks')
  a.answer(q.id, 'nonsense')
  assert.equal(a.get(id).state, 'asks')
  a.answer(q.id, 'n')
  await ready(a, id)
  assert.match(said(a, id)[0], /"optionId":"n"/)
  assert.equal(q.answer, 'Reject')
  assert.equal(a.items(id).find((i) => i.who === 'tool').out, 'gone')
})
test('stop during a question answers it with cancelled', async () => {
  const a = make(),
    id = start(a, 'needs permission')
  await until(() => a.get(id).state === 'asks')
  a.stop(id)
  await ready(a, id)
  assert.match(said(a, id)[0], /cancelled/)
  assert.equal(a.items(id).at(-1).text, 'Stopped.')
})
test('messages sent while it works wait their turn, in order', async () => {
  const a = make(),
    id = start(a, 'slow one')
  a.say(id, 'two')
  a.say(id, 'three')
  assert.equal(a.items(id).filter((i) => i.queued).length, 2)
  await until(() => said(a, id).length === 3)
  assert.deepEqual(said(a, id).slice(1), ['Echo (big): two', 'Echo (big): three'])
})
test('stop gives waiting messages back', async () => {
  const a = make(),
    id = start(a, 'slow one')
  await until(() => said(a, id).length)
  a.say(id, 'later')
  a.stop(id)
  await ready(a, id)
  assert.deepEqual(a.sent.find(([w]) => w === 'unsent')[1], { id, text: 'later', images: undefined })
  assert.equal(said(a, id).length, 1)
})
test('stop while it is still starting', async () => {
  const a = make(),
    id = start(a, 'hello')
  a.stop(id)
  await ready(a, id)
  assert.equal(a.items(id).at(-1).text, 'Stopped.')
  a.say(id, 'now')
  await ready(a, id)
  assert.equal(said(a, id).length, 1)
})
test(
  'an agent that ignores stop is ended, and the talk goes on',
  async () => {
    const a = make(),
      id = start(a, 'deaf')
    await until(() => a.live.get(id))
    a.stop(id)
    await ready(a, id)
    a.say(id, 'hi')
    await ready(a, id)
    assert.equal(said(a, id).length, 1)
  },
  { timeout: 20000 },
)
test('a crash is told plainly, and the next message starts it again', async () => {
  const a = make(),
    id = start(a, 'crash')
  await ready(a, id)
  assert.match(a.items(id).at(-1).text, /stopped \(code 3\)\. Out of luck/)
  a.say(id, 'back')
  await ready(a, id)
  assert.deepEqual(said(a, id), ['Echo (big): back'])
})
test('not signed in is marked as such', async () => {
  const a = make(),
    id = start(a, 'signin')
  await ready(a, id)
  assert.equal(a.items(id).at(-1).login, true)
})
test('a removed account is an error in the talk, not a crash', async () => {
  const a = make(),
    id = start(a, 'x')
  await ready(a, id)
  a.end(id)
  a.get(id).account = 'old'
  a.say(id, 'y')
  await ready(a, id)
  assert.equal(a.items(id).at(-1).text, 'gone')
})
test('after a restart the talk is loaded without being repeated', async () => {
  const a = make(),
    id = start(a, 'one')
  await ready(a, id)
  a.quit()
  const b = make(a.dirName)
  assert.equal(b.items(id).length, 2)
  b.say(id, 'two')
  await ready(b, id)
  assert.deepEqual(said(b, id), ['Echo (big): one', 'Echo (big): two'])
})
test('a tool that lost the talk is told what was said', async () => {
  const a = make(),
    id = start(a, 'my dog is Rex')
  await ready(a, id)
  a.end(id)
  a.get(id).sid = 'lost-1'
  a.say(id, 'who?')
  await ready(a, id)
  assert.match(said(a, id)[1], /Earlier in this conversation[^]*Rex[^]*Now:[^]*who\?/)
})
test('closed in the middle of work: says so, asks nothing twice', async () => {
  const a = make(),
    id = start(a, 'needs permission')
  await until(() => a.get(id).state === 'asks')
  a.quit()
  const b = make(a.dirName)
  assert.equal(b.get(id).state, 'ready')
  assert.ok(!b.items(id).some((i) => i.who === 'ask'))
  assert.match(b.items(id).at(-1).text, /closed while/)
})
test('the model picked is used, also after a restart', async () => {
  const a = make(),
    id = start(a, 'one')
  await ready(a, id)
  await a.set(id, 'model', 'small')
  a.say(id, 'two')
  await ready(a, id)
  assert.equal(said(a, id)[1], 'Echo (small): two')
  a.quit()
  const b = make(a.dirName)
  b.say(id, 'three')
  await ready(b, id)
  assert.equal(said(b, id)[2], 'Echo (small): three')
})
test('delete while it works leaves no file and no process', async () => {
  const a = make(),
    id = start(a, 'slow')
  const l = await until(() => a.live.get(id))
  a.remove(id)
  await until(() => l.c.dead)
  await new Promise((r) => setTimeout(r, 1200))
  assert.deepEqual(fs.readdirSync(a.dirName), [])
})
test('a file that cannot be read is left alone', () => {
  const d = fs.mkdtempSync(path.join(tmp, 'd-'))
  fs.writeFileSync(path.join(d, 'x.json'), '{oops')
  assert.equal(make(d).all().length, 0)
  assert.ok(fs.existsSync(path.join(d, 'x.json')))
})
test('an agent needs a folder that exists', () =>
  assert.throws(() => start(make(), 'x', { cwd: '/nope' }), /no folder/))

test('the app asks about its own tools itself, so the agent does not ask the same again', async () => {
  const a = make(undefined, {}, true),
    id = start(a, 'own tool from dynamic')
  await ready(a, id)
  assert.match(said(a, id)[0], /"optionId":"y"/)
  assert.ok(!a.items(id).some((i) => i.who === 'ask'))
})
test('a tool that only calls itself ours is still asked about, and so is ours while app access is off', async () => {
  for (const [on, from] of [
    [true, 'project'],
    [false, 'dynamic'],
  ]) {
    const a = make(undefined, {}, on),
      id = start(a, 'own tool from ' + from)
    const q = await until(() => a.items(id).find((i) => i.who === 'ask'))
    a.answer(q.id, 'n')
    await ready(a, id)
    assert.match(said(a, id)[0], /"optionId":"n"/)
  }
})
