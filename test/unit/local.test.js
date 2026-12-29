const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const L = require('../../src/main/local')
const { Settings } = require('../../src/main/settings')
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-l-'))
test('notes: made, saved, never over a newer version, never outside the folder', async () => {
  const r = dir(),
    id = await L.newNote(r, 'Plan: a/b')
  assert.equal(id, 'Plan  a b.md')
  assert.equal(await L.newNote(r, 'Plan: a/b'), 'Plan  a b 2.md')
  const { at } = await L.readNote(r, id),
    s = await L.saveNote(r, id, 'one', at)
  assert.ok(s.at)
  fs.writeFileSync(path.join(r, id), 'from elsewhere')
  fs.utimesSync(path.join(r, id), 1, 1)
  assert.deepEqual(await L.saveNote(r, id, 'two', s.at), { clash: true })
  assert.equal((await L.readNote(r, id)).text, 'from elsewhere')
  await assert.rejects(L.readNote(r, '../x.md'))
  await assert.rejects(L.readNote(r, 'x.txt'))
  assert.equal((await L.notes(r)).length, 2)
  assert.deepEqual(await L.notes(path.join(r, 'none')), [])
})
test('files: folders first, hidden left out, binary not shown as text', async () => {
  const r = dir()
  fs.mkdirSync(path.join(r, 'z'))
  for (const [n, d] of [
    ['a10', 'x'],
    ['a2', 'x'],
    ['.h', 'x'],
    ['bin', Buffer.from([1, 0, 2])],
  ])
    fs.writeFileSync(path.join(r, n), d)
  fs.symlinkSync('/nope', path.join(r, 'dead'))
  assert.deepEqual(
    (await L.list(r)).items.map((i) => i.name),
    ['z', 'a2', 'a10', 'bin'],
  )
  assert.equal((await L.preview(path.join(r, 'bin'))).kind, 'none')
  assert.equal((await L.preview(path.join(r, 'a2'))).text, 'x')
})
test('settings: keys are never written in the clear, a broken file is kept aside', () => {
  const r = dir(),
    safe = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from([...s].reverse().join('')),
      decryptString: (b) => [...b.toString()].reverse().join(''),
    }
  const s = new Settings(r, safe)
  s.setKey('a', 'sk-secret')
  s.set({ cwd: '/x', junk: 1 })
  const t = new Settings(r, safe)
  assert.equal(t.key('a'), 'sk-secret')
  assert.equal(t.v.cwd, '/x')
  assert.ok(!('junk' in t.v))
  for (const f of fs.readdirSync(r))
    assert.ok(!fs.readFileSync(path.join(r, f), 'utf8').includes('sk-secret'))
  assert.throws(
    () => new Settings(dir(), { isEncryptionAvailable: () => false }).setKey('a', 'k'),
    /no keychain/,
  )
  fs.writeFileSync(path.join(r, 'settings.json'), '{')
  assert.equal(new Settings(r, safe).v.cwd, '~')
  assert.ok(fs.existsSync(path.join(r, 'settings.json.broken')))
})
