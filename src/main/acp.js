// One client for every agent that speaks the Agent Client Protocol (https://agentclientprotocol.com): JSON-RPC, one message a line.
const { spawn } = require('node:child_process')
const readline = require('node:readline')

class Acp {
  /** on(method, params) handles what the agent sends; for a request, what it returns (or resolves to) is the answer. */
  constructor({ cmd, args = [], env = process.env, cwd }, on, onExit = () => {}) {
    this.waiting = new Map()
    this.next = 0
    this.dead = null
    this.err = ''
    this.on = on
    const win = process.platform === 'win32'
    // Windows can only start npx and other .cmd files through its shell
    this.child = spawn(win ? quote(cmd) : cmd, win ? args.map(quote) : args, {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: win,
      detached: !win,
      windowsHide: true,
    })
    this.child.stderr.on('data', (d) => {
      this.err = (this.err + d).slice(-4000)
    })
    this.child.stdin.on('error', () => {})
    const end = (why) => {
      if (this.dead) return
      this.dead = why
      for (const w of this.waiting.values()) w.reject(new Error(why))
      this.waiting.clear()
      onExit(why)
    }
    this.child.on('error', (e) => end(e.code === 'ENOENT' ? `${cmd} is not installed` : e.message))
    const over = (code) =>
      (this.sweep(), end)(`The agent stopped${code ? ` (code ${code})` : ''}. ${lastLine(this.err)}`.trim())
    this.child.on('close', over)
    this.child.on('exit', (code) => setTimeout(over, 500, code)) // something it started may hold its output open
    readline.createInterface({ input: this.child.stdout }).on('line', (l) => this.read(l))
  }
  async read(line) {
    let m
    try {
      m = JSON.parse(line)
    } catch {
      return
    } // a tool that prints a greeting first
    if (!m || typeof m !== 'object') return
    if (!m.method) {
      const w = this.waiting.get(m.id)
      if (!w) return
      this.waiting.delete(m.id)
      return m.error
        ? w.reject(Object.assign(new Error(errorText(m.error)), { code: m.error.code }))
        : w.resolve(m.result)
    }
    if (m.id === undefined) {
      try {
        this.on(m.method, m.params)
      } catch (e) {
        console.error(m.method, e)
      }
      return
    }
    try {
      const result = await this.on(m.method, m.params)
      if (result === undefined) this.write({ id: m.id, error: { code: -32601, message: 'Method not found' } })
      else this.write({ id: m.id, result })
    } catch (e) {
      this.write({ id: m.id, error: { code: -32603, message: String(e.message || e) } })
    }
  }
  write(o) {
    if (!this.dead) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
  }
  notify(method, params) {
    this.write({ method, params })
  }
  call(method, params, ms = 0) {
    if (this.dead) return Promise.reject(new Error(this.dead))
    const id = ++this.next
    return new Promise((resolve, reject) => {
      const t =
        ms &&
        setTimeout(() => {
          this.waiting.delete(id)
          reject(new Error(`No answer in ${Math.round(ms / 1000)} seconds. ${lastLine(this.err)}`.trim()))
        }, ms)
      const done = (f) => (v) => {
        clearTimeout(t)
        f(v)
      }
      this.waiting.set(id, { resolve: done(resolve), reject: done(reject) })
      this.write({ id, method, params })
    })
  }
  close() {
    if (this.dead) return
    // npx starts the agent as a child of its own: end the whole group, or it stays behind
    if (process.platform === 'win32')
      spawn('taskkill', ['/pid', String(this.child.pid), '/T', '/F']).on('error', () => {})
    else this.sweep()
  }
  sweep() {
    if (this.swept || process.platform === 'win32' || !this.child.pid) return
    this.swept = true
    const group = (sig) => {
      try {
        process.kill(-this.child.pid, sig)
      } catch {}
    }
    group('SIGTERM')
    setTimeout(group, 3000, 'SIGKILL').unref()
  }
}
const quote = (s) => (/[\s&()^]/.test(s) ? `"${s}"` : s)
const lastLine = (s) =>
  s
    .trim()
    .split('\n')
    .filter((l) => l.trim() && !/^\s+at /.test(l))
    .pop()
    ?.slice(0, 300) || ''
function errorText(e) {
  const d = e.data
  const more = typeof d === 'string' ? d : d?.details || d?.message
  return more && more !== e.message ? `${e.message}: ${more}` : e.message || 'Unknown error'
}
module.exports = { Acp, errorText, lastLine }
