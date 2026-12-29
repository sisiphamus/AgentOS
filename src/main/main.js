const { app, BrowserWindow, ipcMain, Menu, shell, dialog, safeStorage, Notification } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { randomUUID } = require('node:crypto')
const { Agents } = require('./agents')
const { Apps, toUrl } = require('./apps')
const { Bridge } = require('./bridge')
const { Settings } = require('./settings')
const { TOOLS, PROVIDERS, shellPath, which, home, address } = require('./accounts')
const { models } = require('./api')
const local = require('./local')

if (process.env.AGENTOS_DATA) app.setPath('userData', path.resolve(process.env.AGENTOS_DATA)) // a second, separate copy (tests use it)
if (!app.requestSingleInstanceLock()) app.quit()
else app.whenReady().then(start)

let win,
  agents,
  apps,
  settings,
  terms,
  PATH = process.env.PATH
const UI = path.join(__dirname, '../ui/index.html')
const send = (what, data) => {
  if (win && !win.isDestroyed()) win.webContents.send('app', what, data)
}
/** What agents and terminals start with: your own PATH, without the marks of an agent this app was itself started from. */
function env() {
  const e = { ...process.env, PATH }
  for (const k of Object.keys(e)) if (/^(CLAUDECODE|CLAUDE_CODE_|ELECTRON_|AGENTOS_)/.test(k)) delete e[k]
  return e
}

function account(id) {
  const tool = TOOLS.find((t) => t.id === id)
  if (tool) return { id, name: tool.name }
  const a = settings.v.accounts.find((x) => x.id === id)
  if (!a) throw new Error('That account was removed. Pick another one.')
  return a.base ? { ...a, key: settings.key(id) } : a
}
const accounts = () => [
  ...TOOLS.map(({ run, ...t }) => ({ ...t, kind: 'tool', ready: !!which(t.bin, PATH) })),
  ...settings.v.accounts.map((a) => ({
    ...a,
    kind: a.base ? 'key' : 'command',
    ready: true,
    about: a.base ? `${a.model} at ${new URL(a.base).host}` : a.command,
  })),
]
const shared = () => {
  const { accounts: _a, tabs: _t, ...v } = settings.v
  return { ...v, accounts: accounts(), providers: PROVIDERS }
}

const api = {
  flushed: () => {
    setImmediate(() => win.destroy())
  },
  hello: () => ({
    settings: shared(),
    agents: agents.all(),
    unsent: agents.unsent.splice(0),
    pages: apps.all(),
    home: app.getPath('home'),
    mac: process.platform === 'darwin',
    version: app.getVersion(),
  }),
  settings: (p) => {
    const ok = {}
    if ('appAccess' in p) ok.appAccess = !!p.appAccess
    for (const k of ['cwd', 'account', 'search', 'notes']) if (typeof p[k] === 'string') ok[k] = p[k]
    if (ok.cwd && !fs.existsSync(home(ok.cwd))) throw new Error('That folder is not there')
    settings.set(ok)
    if ('appAccess' in ok) agents.restart()
    return shared()
  },
  addApp: ({ name, url }) => {
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url
    if (!name?.trim() || !URL.canParse(url)) throw new Error('An app needs a name and a web address')
    settings.set({
      apps: [
        ...settings.v.apps,
        { id: 'app-' + randomUUID().slice(0, 8), name: name.trim().slice(0, 30), url },
      ],
    })
    return shared()
  },
  dropApp: (id) => {
    if (id === 'browser') throw new Error('Links open in the browser, so it stays')
    apps.close(id)
    settings.set({ apps: settings.v.apps.filter((a) => a.id !== id) })
    return shared()
  },
  resetApps: () => {
    const have = new Set(settings.v.apps.map((a) => a.id))
    settings.set({
      apps: [...settings.v.apps, ...require('./settings').DEFAULTS.apps.filter((a) => !have.has(a.id))],
    })
    return shared()
  },
  models: ({ base, key }) => models({ base: address(base, key), key }),
  addAccount: async ({ name, base, key, model, command }) => {
    const id = 'acc-' + randomUUID().slice(0, 8)
    if (!name?.trim()) throw new Error('Give the account a name')
    if (command) settings.set({ accounts: [...settings.v.accounts, { id, name: name.trim(), command }] })
    else {
      address(base, key)
      if (!model) throw new Error('Pick a model')
      if (key) settings.setKey(id, key)
      settings.set({ accounts: [...settings.v.accounts, { id, name: name.trim(), base, model }] })
    }
    return { id, settings: shared() }
  },
  dropAccount: (id) => {
    settings.setKey(id, '')
    settings.set({
      accounts: settings.v.accounts.filter((a) => a.id !== id),
      ...(settings.v.account === id ? { account: '' } : {}),
    })
    return shared()
  },
  checkAccounts: async () => {
    PATH = process.env.PATH = await shellPath()
    return shared()
  },
  create: (p) => {
    settings.set({ account: p.account, cwd: p.cwd || settings.v.cwd })
    return agents.create(p)
  },
  items: (id) => agents.items(id),
  say: ({ id, text, images }) => agents.say(id, text, images),
  answer: ({ ask, option }) => agents.answer(ask, option),
  stop: (id) => agents.stop(id),
  set: ({ id, k, v }) => agents.set(id, k, v),
  edit: ({ id, ...p }) => agents.edit(id, p),
  remove: async (id) => {
    const t = agents.get(id)
    const r = await dialog.showMessageBox(win, {
      message: `Delete "${t.title}"?`,
      detail: 'The conversation is removed from AgentOS. Files it made stay.',
      buttons: ['Keep', 'Delete'],
      defaultId: 0,
      cancelId: 0,
    })
    if (r.response === 1) {
      agents.remove(id)
      return true
    }
    return false
  },
  openApp: ({ app: a, url, typed, quiet }) =>
    apps.open(a, typed ? toUrl(typed, settings.v.search) : url, quiet),
  show: (id) => apps.show(id),
  bounds: ({ box, hidden }) => apps.bounds(box, hidden),
  closePage: (id) => apps.close(id),
  go: ({ id, what, arg }) => apps.go(id, what, arg),
  pickFolder: async (from) => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: home(from || '~'),
    })
    return r.canceled ? '' : r.filePaths[0]
  },
  ls: (d) => local.list(d),
  peek: (f) => local.preview(f),
  newTab: () => apps.newTab(),
  openFile: async (f) => {
    const e = await shell.openPath(f)
    if (e) throw new Error(e)
  },
  reveal: (f) => shell.showItemInFolder(f),
  mkdir: ({ dir, name }) => {
    if (!name || /[\\/]/.test(name) || /^\.\.?$/.test(name))
      throw new Error('That name does not work for a folder')
    fs.mkdirSync(path.join(dir, name))
  },
  trash: async (f) => {
    const r = await dialog.showMessageBox(win, {
      message: `Move "${path.basename(f)}" to the trash?`,
      buttons: ['Keep', 'Move to trash'],
      defaultId: 0,
      cancelId: 0,
    })
    if (r.response === 1) await shell.trashItem(f)
    return r.response === 1
  },
  notes: () => local.notes(settings.v.notes),
  readNote: (id) => local.readNote(settings.v.notes, id),
  saveNote: ({ id, text, at }) => local.saveNote(settings.v.notes, id, text, at),
  newNote: (name) => local.newNote(settings.v.notes, name),
  termOpen: ({ cwd, cols, rows }) => terms.open(cwd, cols, rows),
  termWrite: ({ id, d }) => terms.write(id, d),
  termSize: ({ id, cols, rows }) => terms.size(id, cols, rows),
}

async function start() {
  PATH = process.env.PATH = process.env.AGENTOS_PATH || (await shellPath())
  settings = new Settings(app.getPath('userData'), safeStorage)
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 420,
    minHeight: 420,
    show: false,
    title: 'AgentOS',
    backgroundColor: '#0a0a08',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '../../docs/icon.png'),
    webPreferences: { preload: path.join(__dirname, '../preload.js'), sandbox: true, contextIsolation: true },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  apps = new Apps({ win, send, settings: () => settings.v, saveTabs: (tabs) => settings.set({ tabs }) })
  const bridge = new Bridge({
    on: () => settings.v.appAccess,
    act: (n, a, see) => apps.act(n, a, see),
    label: (a) => apps.label(a),
    name: (n, a) => apps.whose(n, a),
    allow: (id, { always, ...q }) =>
      agents.ask(
        agents.get(id),
        {
          ...q,
          options: [
            { id: 'yes', name: 'Allow once' },
            ...(always ? [] : [{ id: 'chat', name: 'Allow in this chat' }]),
            { id: 'no', name: 'No' },
          ],
        },
        (o) => o,
        'no',
      ),
  })
  await bridge.listen()
  agents = new Agents({
    dir: path.join(app.getPath('userData'), 'agents'),
    send,
    account,
    env,
    apps: {
      on: () => settings.v.appAccess,
      mcp: (id) => bridge.mcp(id),
      tools: bridge.tools,
      call: (...a) => bridge.call(...a),
    },
    notify: (t, why) => {
      if (win.isDestroyed() || win.isFocused() || !Notification.isSupported()) return
      const n = new Notification({ title: t.title, body: why === 'asks' ? 'Needs your answer' : 'Finished' })
      n.on('click', () => {
        win.show()
        win.focus()
        send('goto', t.id)
      })
      n.show()
    },
  })
  terms = new local.Terminals(send, env)
  const mine = pathToFileURL(UI).href
  ipcMain.handle('api', async (e, name, arg) => {
    if (e.senderFrame?.url.split('#')[0] !== mine || !Object.hasOwn(api, name)) throw new Error('Not allowed') // only our own page, never a web page
    try {
      return { ok: await api[name](arg) }
    } catch (x) {
      return { error: x.message || String(x) }
    }
  })
  win.on('closed', () => app.quit())
  win.on('close', (e) => {
    e.preventDefault()
    send('flush')
    setTimeout(() => win.destroy(), 1500)
  }) // a note may still be on its way to the disk
  keys()
  win.once('ready-to-show', () => win.show())
  await win.loadFile(UI)
  for (const u of settings.v.tabs.slice(0, 30)) if (/^https?:/.test(u)) apps.open('browser', u, true)
}
function keys() {
  const c = (label, accelerator, id, arg) => ({
    label,
    accelerator,
    click: () => {
      if (id !== 'zoom') win.webContents.focus()
      send('key', { id, arg })
    },
  })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      { role: 'editMenu' },
      {
        label: 'Go',
        submenu: [
          c('New agent', 'CmdOrCtrl+N', 'new'),
          c('Search everything', 'CmdOrCtrl+K', 'find'),
          c('Your agents', 'CmdOrCtrl+0', 'home'),
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => c(`App ${n}`, `CmdOrCtrl+${n}`, 'app', n - 1)),
          c('Settings', 'CmdOrCtrl+,', 'settings'),
        ],
      },
      {
        label: 'Page',
        submenu: [
          c('Address', 'CmdOrCtrl+L', 'address'),
          c('New tab', 'CmdOrCtrl+T', 'tab'),
          c('Close', 'CmdOrCtrl+W', 'close'),
          c('Reload', 'CmdOrCtrl+R', 'reload'),
          c('Find in page', 'CmdOrCtrl+F', 'findpage'),
          c('Back', 'Alt+Left', 'back'),
          c('Forward', 'Alt+Right', 'forward'),
          c('Full width', 'CmdOrCtrl+Shift+F', 'wide'),
          c('Bigger', 'CmdOrCtrl+=', 'zoom', 0.5),
          c('Smaller', 'CmdOrCtrl+-', 'zoom', -0.5),
        ],
      },
    ]),
  )
}
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore()
    win.focus()
  }
})
app.on('window-all-closed', () => app.quit())
app.on('will-quit', (e) => {
  agents?.quit()
  if (!terms?.all.size) return
  e.preventDefault()
  terms.quit().then(() => app.exit())
})
