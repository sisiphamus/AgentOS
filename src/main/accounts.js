// The AI accounts an agent can run on. Two kinds: a tool that speaks ACP and signs in by itself (your subscription),
// or an address with an API key that speaks the OpenAI chat format (nearly every provider, and models on your own computer).
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFile } = require('node:child_process')

const NPX = {
  claude: '@agentclientprotocol/claude-agent-acp@0.120.1',
  codex: '@agentclientprotocol/codex-acp@2.18.0',
} // pinned: a new release never changes the app by itself
// own: started from this app's folder, because npx would run a look-alike found in the folder the agent works in
const TOOLS = [
  {
    id: 'claude',
    name: 'Claude',
    bin: 'claude',
    about: 'Your Claude subscription, through Claude Code',
    install: 'npm install -g @anthropic-ai/claude-code',
    login: 'claude',
    run: (bin) => ({ cmd: 'npx', own: true, args: ['-y', NPX.claude], env: { CLAUDE_CODE_EXECUTABLE: bin } }),
  },
  {
    id: 'codex',
    name: 'ChatGPT',
    bin: 'codex',
    about: 'Your ChatGPT subscription, through Codex',
    install: 'npm install -g @openai/codex',
    login: 'codex login',
    run: (bin) => ({ cmd: 'npx', own: true, args: ['-y', NPX.codex], env: { CODEX_PATH: bin } }),
  },
  {
    id: 'gemini',
    name: 'Gemini',
    bin: 'gemini',
    about: 'Your Google account, through Gemini CLI',
    install: 'npm install -g @google/gemini-cli',
    login: 'gemini',
    run: (bin) => ({ cmd: bin, args: ['--acp'] }),
  },
  {
    id: 'grok',
    name: 'Grok',
    bin: 'grok',
    about: 'Your Grok account, through Grok Build',
    login: 'grok login',
    site: 'https://docs.grok.com/build',
    run: (bin) => ({ cmd: bin, args: ['agent', 'stdio'] }),
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    bin: 'opencode',
    about: 'Whatever you signed in to with OpenCode',
    install: 'npm install -g opencode-ai',
    login: 'opencode auth login',
    run: (bin) => ({ cmd: bin, args: ['acp'] }),
  },
]
const PROVIDERS = [
  { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1' },
  { id: 'anthropic', name: 'Anthropic', base: 'https://api.anthropic.com/v1' },
  { id: 'google', name: 'Google', base: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { id: 'xai', name: 'xAI', base: 'https://api.x.ai/v1' },
  { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1' },
  { id: 'ollama', name: 'Ollama, on this computer', base: 'http://127.0.0.1:11434/v1', keyless: true },
  { id: 'other', name: 'Another address', base: '' },
]

/** An app started from a menu gets a short PATH: ask the login shell for the one you use in a terminal. */
function shellPath() {
  if (process.platform === 'win32') return Promise.resolve(process.env.PATH)
  return new Promise((done) => {
    const c = execFile(
      process.env.SHELL || '/bin/sh',
      ['-ilc', 'printf "\\n__P:%s\\n" "$PATH"'],
      { timeout: 4000 },
      (_e, out = '') => done(/__P:(.+)/.exec(out)?.[1] || process.env.PATH),
    )
    c.stdin?.end()
  })
}
function which(bin, PATH = process.env.PATH) {
  const ends = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : ['']
  for (const d of (PATH || '').split(path.delimiter))
    for (const e of ends) {
      const f = path.join(d, bin + e)
      try {
        fs.accessSync(f, fs.constants.X_OK)
        if (fs.statSync(f).isFile()) return f
      } catch {} // not its real path: tools like Volta and mise look at the name they are called by
    }
  return ''
}
/** "my-agent --acp 'a b'" -> words. Quotes group; nothing is expanded, and no shell is involved. */
const words = (s) => [...String(s).matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3])
const home = (p) => (p === '~' || p?.startsWith('~/') ? os.homedir() + p.slice(1) : p)

/** How to start an account's agent, or why it cannot start. */
function command(acc) {
  if (acc.command) {
    const [cmd, ...args] = words(acc.command)
    return { cmd: home(cmd), args, env: {}, own: cmd === 'npx' }
  }
  const t = TOOLS.find((x) => x.id === acc.id)
  if (!t) throw new Error('That account was removed. Pick another one.')
  const bin = which(t.bin)
  if (!bin) throw new Error(`${t.name} is not installed on this computer. Settings shows how.`)
  return t.run(bin)
}
/** A provider's address, or why it cannot be used. A key only travels locked, or stays on this computer. */
function address(base, key) {
  if (!URL.canParse(base || '') || !/^https?:$/.test(new URL(base).protocol))
    throw new Error('That is not a web address')
  const u = new URL(base)
  if (
    key &&
    u.protocol !== 'https:' &&
    !/^(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\])$/.test(u.hostname)
  )
    throw new Error('That address is not https, so the key would travel in the open')
  return base
}
module.exports = { address, TOOLS, PROVIDERS, shellPath, which, words, home, command }
