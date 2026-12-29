// Files, Notes and the terminal: the apps that are about this computer and not a web page.
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { home } = require('./accounts')
const IMG = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

async function list(dir) {
  const d = path.resolve(home(dir || '~')),
    all = await fs.readdir(d, { withFileTypes: true })
  const items = await Promise.all(
    all
      .filter((e) => !e.name.startsWith('.'))
      .map(async (e) => {
        const s = await fs.stat(path.join(d, e.name)).catch(() => null)
        return s && { name: e.name, dir: s.isDirectory(), size: s.size, at: s.mtimeMs }
      }),
  )
  return {
    dir: d,
    up: path.dirname(d) === d ? '' : path.dirname(d),
    items: items
      .filter(Boolean)
      .sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name, undefined, { numeric: true })),
  }
}
async function preview(file) {
  const s = await fs.stat(file),
    type = IMG[path.extname(file).toLowerCase()]
  if (type)
    return s.size > 20e6
      ? { kind: 'none' }
      : { kind: 'image', url: `data:${type};base64,${await fs.readFile(file, 'base64')}` }
  const h = await fs.open(file),
    b = Buffer.alloc(Math.min(s.size, 200_000))
  try {
    await h.read(b, 0, b.length, 0)
  } finally {
    await h.close()
  }
  return b.subarray(0, 8000).includes(0)
    ? { kind: 'none' }
    : { kind: 'text', text: b.toString('utf8'), cut: s.size > b.length }
}

/** Notes are plain Markdown files in one folder, so an Obsidian vault works as it is. */
async function notes(root) {
  const r = path.resolve(home(root)),
    out = []
  const walk = async (d, deep) => {
    for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || out.length >= 5000) continue
      const f = path.join(d, e.name)
      if (e.isDirectory()) {
        if (deep < 8) await walk(f, deep + 1)
      } else if (/\.md$/i.test(e.name))
        out.push({ id: path.relative(r, f), at: (await fs.stat(f).catch(() => ({ mtimeMs: 0 }))).mtimeMs })
    }
  }
  await walk(r, 0)
  return out.sort((a, b) => b.at - a.at)
}
function noteFile(root, id) {
  const r = path.resolve(home(root)),
    f = path.resolve(r, id)
  if (!f.startsWith(r + path.sep) || !/\.md$/i.test(f)) throw new Error('Not a note')
  return f
}
const readNote = async (root, id) => {
  const f = noteFile(root, id),
    text = await fs.readFile(f, 'utf8')
  return { text, at: (await fs.stat(f)).mtimeMs }
}
/** Saves only over the version that was opened: a note changed elsewhere (Obsidian, an agent) is never lost. */
async function saveNote(root, id, text, at) {
  const f = noteFile(root, id),
    now = (await fs.stat(f).catch(() => null))?.mtimeMs
  if (at && now && now !== at) return { clash: true }
  await fs.mkdir(path.dirname(f), { recursive: true })
  await fs.writeFile(f, text)
  return { at: (await fs.stat(f)).mtimeMs }
}
async function newNote(root, name) {
  const base =
    (name || 'Untitled')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
      .replace(/^\.+/, '')
      .trim()
      .slice(0, 100) || 'Untitled'
  for (let i = 0; ; i++) {
    const id = `${base}${i ? ` ${i + 1}` : ''}.md`,
      f = noteFile(root, id)
    await fs.mkdir(path.dirname(f), { recursive: true })
    try {
      await fs.writeFile(f, '', { flag: 'wx' })
      return id
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
}

class Terminals {
  constructor(send, env) {
    this.send = send
    this.env = env
    this.all = new Map()
    this.n = 0
  }
  open(cwd, cols, rows) {
    const pty = require('@lydell/node-pty'),
      win = process.platform === 'win32',
      id = ++this.n
    const t = pty.spawn(win ? 'powershell.exe' : process.env.SHELL || '/bin/sh', win ? [] : ['-l'], {
      name: 'xterm-256color',
      cwd: path.resolve(home(cwd || os.homedir())),
      cols: cols || 80,
      rows: rows || 24,
      env: { ...this.env(), TERM: 'xterm-256color' },
    })
    t.onData((d) => this.send('term', { id, d }))
    t.onExit(() => {
      this.all.delete(id)
      this.send('term', { id, end: true })
    })
    this.all.set(id, t)
    return id
  }
  write(id, d) {
    this.all.get(id)?.write(d)
  }
  size(id, c, r) {
    if (c > 1 && r > 1) this.all.get(id)?.resize(Math.floor(c), Math.floor(r))
  }
  /** Ends the shells, and waits a moment for them: a shell that ends after the app is gone crashes it on the way out. */
  async quit() {
    for (const t of this.all.values()) t.kill()
    for (let i = 0; this.all.size && i < 40; i++) await new Promise((r) => setTimeout(r, 25))
  }
}
module.exports = { list, preview, notes, readNote, saveNote, newNote, Terminals }
