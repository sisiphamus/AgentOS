// Every web app and browser tab is a page of its own inside the one window. They share one sign-in, keep running when
// out of sight (music plays on), and get none of the app's own powers.
const { WebContentsView, session, shell, dialog, Menu, clipboard, app } = require('electron')
const path = require('node:path'), fs = require('node:fs')

const SEARCH = { duckduckgo: 'https://duckduckgo.com/?q=', google: 'https://www.google.com/search?q=', bing: 'https://www.bing.com/search?q=', kagi: 'https://kagi.com/search?q=' }
/** What was typed in the address bar -> an address, or a search for it. */
function toUrl(s, search = 'duckduckgo') {
  s = s.trim(); if (!s) return ''
  if (/^https?:\/\/\S+$/i.test(s)) return URL.canParse(s) ? s : ''
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[\da-f:]+\])(:\d+)?([/?#]\S*)?$/i.test(s)) return 'http://' + s
  if (/^[^\s/?#@]+\.[a-z][a-z\d-]+(:\d+)?([/?#]\S*)?$/i.test(s) && URL.canParse('https://' + s)) return 'https://' + s
  return (SEARCH[search] || SEARCH.duckduckgo) + encodeURIComponent(s)
}
const web = (u) => /^https?:/i.test(u)
const hostOf = (u) => { try { return new URL(u).host } catch { return '' } }

// Runs in a world of its own on the page: the page's scripts cannot see or change it.
const READ = `(() => {
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) }
  const name = (e) => (e.getAttribute('aria-label') || e.labels?.[0]?.innerText || (e.type === 'password' ? '' : e.innerText || (/^(button|submit)$/.test(e.type) && e.value)) || e.placeholder || e.title || e.querySelector('img[alt]')?.alt || '').trim().replace(/\\s+/g, ' ').slice(0, 90)
  const els = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[role=textbox],[contenteditable=""],[contenteditable=true]')].filter(seen).slice(0, 300)
  globalThis.__els = els
  return JSON.stringify({ title: document.title, url: location.href, host: location.host, text: (document.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 20000),
    list: els.map((e, i) => '[' + (i + 1) + '] ' + (e.getAttribute('role') || (e.isContentEditable ? 'field' : e.tagName === 'INPUT' ? e.type + ' field' : { A: 'link', TEXTAREA: 'field', SELECT: 'choice', SUMMARY: 'button' }[e.tagName] || 'button')) + ': ' + name(e) + (/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && e.type !== 'password' && e.value && !/^(button|submit)$/.test(e.type) ? ' = ' + String(e.value).slice(0, 80) : '')) })
})()`
const NAME = `((e) => e?.isConnected ? (e.getAttribute('aria-label') || e.labels?.[0]?.innerText || (e.type === 'password' ? 'password' : e.innerText || (/^(button|submit)$/.test(e.type) && e.value)) || e.placeholder || e.title || e.querySelector('img[alt]')?.alt || e.tagName.toLowerCase()).trim().replace(/\\s+/g, ' ').slice(0, 90) : '')`
const LABEL = (n) => `${NAME}(globalThis.__els?.[${n - 1}])`
const CLICK = (n, { host, what }) => `(() => { if (location.host !== ${JSON.stringify(host)}) return 'moved'; const e = globalThis.__els?.[${n - 1}]; if (!e?.isConnected) return 'gone'; if (${NAME}(e) !== ${JSON.stringify(what)}) return 'moved'; e.scrollIntoView({ block: 'center' }); e.focus?.(); for (const t of ['pointerdown','mousedown','pointerup','mouseup']) e.dispatchEvent(new (t[0] === 'p' ? PointerEvent : MouseEvent)(t, { bubbles: true, cancelable: true, view: window })); e.click(); return 'ok' })()`
const TYPE = (n, { host, what }, text, enter) => `(() => { if (location.host !== ${JSON.stringify(host)}) return 'moved'; const e = globalThis.__els?.[${n - 1}], v = ${JSON.stringify(text)}; if (!e?.isConnected) return 'gone'
  if (${NAME}(e) !== ${JSON.stringify(what)}) return 'moved'
  if (e.type === 'password') return 'secret'
  e.scrollIntoView({ block: 'center' }); e.focus()
  if (e.isContentEditable) { getSelection().selectAllChildren(e); document.execCommand('insertText', false, v) }
  else if (e.tagName === 'SELECT') { const o = [...e.options].find((o) => o.text.trim() === v || o.value === v); if (!o) return 'none'; e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })) }
  else if ('value' in e) { const p = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(p.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })) }
  else return 'none'
  if (${!!enter}) { for (const t of ['keydown','keypress','keyup']) { const go = e.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })); if (t === 'keydown' && !go) return 'ok' } if (e.form && e.tagName === 'INPUT') e.form.requestSubmit() }
  return 'ok' })()`

class Apps {
  constructor({ win, send, settings, saveTabs }) {
    Object.assign(this, { win, send, settings, saveTabs }); this.pages = new Map(); this.shown = null; this.box = { x: 0, y: 0, width: 0, height: 0 }; this.next = 0; this.tab = null
    const s = (this.session = session.fromPartition('persist:apps'))
    // sites that sign you in refuse a browser that names itself Electron; this is the Chromium it really is
    s.setUserAgent(s.getUserAgent().replace(/ (Electron|AgentOS|agentos-desktop)\/\S+/gi, ''))
    s.setPermissionCheckHandler((_w, what, origin) => ['fullscreen', 'clipboard-sanitized-write', 'pointerLock'].includes(what) || !!this.allowed?.has(`${origin.replace(/\/$/, '')} ${what}`))
    this.allowed = new Set()
    s.setPermissionRequestHandler((_w, what, done, d) => {
      if (['fullscreen', 'clipboard-sanitized-write', 'pointerLock'].includes(what)) return done(true)
      const words = { media: 'use your camera or microphone', notifications: 'show notifications', geolocation: 'know where you are', 'clipboard-read': 'read what you copied' }[what]
      const o = URL.canParse(d.requestingUrl || '') ? new URL(d.requestingUrl).origin : ''
      if (!words || !o) return done(false)
      if (this.allowed.has(`${o} ${what}`)) return done(true)
      dialog.showMessageBox(win, { message: `Let ${hostOf(o)} ${words}?`, buttons: ['No', 'Allow'], defaultId: 0, cancelId: 0 }).then(({ response }) => { if (response === 1) this.allowed.add(`${o} ${what}`); done(response === 1) })
    })
    s.on('will-download', (_e, item) => {
      const dir = app.getPath('downloads'), { name, ext } = path.parse(path.basename(item.getFilename()) || 'download'); let f = path.join(dir, name + ext)
      for (let i = 1; fs.existsSync(f); i++) f = path.join(dir, `${name} (${i})${ext}`)
      item.setSavePath(f); send('toast', { text: `Downloading ${path.basename(f)}` })
      item.once('done', (_x, st) => send('toast', st === 'completed' ? { text: `Saved ${path.basename(f)}`, show: f } : { text: `${path.basename(f)} did not download` }))
    })
  }
  make(id, appId, url) {
    const view = new WebContentsView({ webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
    const p = { id, app: appId, view, url, title: '', loading: true, error: '' }, w = view.webContents
    this.pages.set(id, p); view.setBackgroundColor(url === 'about:blank' ? '#0a0a08' : '#ffffff'); view.setVisible(false); this.win.contentView.addChildView(view)
    const tell = () => this.pages.has(id) && !w.isDestroyed() && this.send('page', this.brief(p))
    w.on('page-title-updated', (_e, t) => { p.title = t; tell() })
    w.on('did-start-loading', () => { p.loading = true; tell() }); w.on('did-stop-loading', () => { p.loading = false; tell() })
    w.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) { p.error = ''; if (d.url !== 'about:blank') view.setBackgroundColor('#ffffff'); this.place(); tell() } })
    const moved = () => { p.url = w.getURL() || p.url; tell(); if (appId === 'browser') this.keep() }
    w.on('did-navigate', moved); w.on('did-navigate-in-page', (_e, _u, main) => main && moved())
    w.on('did-fail-load', (_e, code, text, u, main) => { if (!main || code === -3) return; p.error = code === -106 || code === -105 ? `Cannot reach ${hostOf(u)}. Check the address and your internet.` : `${hostOf(u) || 'The page'} did not open (${text || code}).`; p.url = u; p.loading = false; this.place(); tell() })
    w.on('render-process-gone', (_e, d) => { if (d.reason === 'clean-exit') return; p.error = 'This page crashed.'; p.loading = false; this.place(); tell() })
    w.on('audio-state-changed', (e) => { p.audible = e.audible; tell() })
    w.on('focus', () => this.send('focused', id))
    w.on('found-in-page', (_e, r) => this.send('found', { id, n: r.matches, at: r.activeMatchOrdinal }))
    w.once('destroyed', () => this.pages.has(id) && !this.win.isDestroyed() && this.close(id)) // a page may close itself
    this.guard(w, () => this.shown === id && !this.cover); this.menu(w)
    w.loadURL(url).catch(() => {})
    return p
  }
  /** Where a page may go: web addresses stay inside; anything else (mailto:, zoommtg:) is asked about once, after a click. */
  guard(w, seen = () => true) {
    let asking = false
    const out = (u) => {
      if (asking || !seen()) return
      if (/^mailto:/i.test(u) && this.settings().apps.some((a) => hostOf(a.url) === 'mail.google.com')) { const m = new URL(u), q = m.searchParams; let to = m.pathname; try { to = decodeURIComponent(to) } catch {} return this.send('open', { app: 'browser', url: `https://mail.google.com/mail/?view=cm&to=${encodeURIComponent(to)}&su=${encodeURIComponent(q.get('subject') || '')}&body=${encodeURIComponent(q.get('body') || '')}` }) }
      if (!/^[a-z][a-z\d+.-]*:/i.test(u) || /^(file|javascript|data|vbscript|chrome|devtools|about|blob|smb|ms-[\w-]+|search-ms):/i.test(u)) return
      asking = true
      dialog.showMessageBox(this.win, { message: 'Open this in another program?', detail: u.slice(0, 300), buttons: ['No', 'Open'], defaultId: 0, cancelId: 0 }).then(({ response }) => { asking = false; if (response === 1) shell.openExternal(u).catch(() => {}) })
    }
    w.on('will-navigate', (e) => { if (!web(e.url) && !/^(about|blob):/.test(e.url)) { e.preventDefault(); out(e.url) } })
    w.setWindowOpenHandler(({ url, disposition }) => {
      const now = Date.now(); this.opened = (this.opened || []).filter((t) => now - t < 10_000)
      if (this.opened.length >= (seen() ? 6 : 1) || this.win.getChildWindows().length >= 5) return { action: 'deny' } // pages that keep opening pages, counted together
      this.opened.push(now)
      if (disposition === 'new-window' && seen() && (web(url) || url === 'about:blank')) return { action: 'allow', overrideBrowserWindowOptions: { parent: this.win, width: 520, height: 680, autoHideMenuBar: true, webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false } } } // a sign-in window must be able to report back to its page
      if (web(url)) this.send('open', { app: 'browser', url, quiet: disposition === 'background-tab' || !seen() }); else out(url)
      return { action: 'deny' }
    })
    w.on('did-create-window', (b) => { // no address bar there, so its title says where you are
      const c = b.webContents, name = () => b.isDestroyed() || b.setTitle(`${hostOf(c.getURL()) || 'New window'}  ${c.getTitle()}`)
      this.guard(c); b.removeMenu?.(); b.on('page-title-updated', (e) => { e.preventDefault(); name() }); c.on('did-navigate', name)
    })
  }
  menu(w) {
    w.on('context-menu', (_e, c) => {
      const it = [], open = (url) => this.send('open', { app: 'browser', url, quiet: true })
      if (web(c.linkURL)) it.push({ label: 'Open link in a new tab', click: () => open(c.linkURL) }, { label: 'Copy link', click: () => clipboard.writeText(c.linkURL) }, { type: 'separator' })
      if (c.mediaType === 'image' && web(c.srcURL)) it.push({ label: 'Save picture', click: () => w.downloadURL(c.srcURL) }, { label: 'Copy picture', click: () => w.copyImageAt(c.x, c.y) }, { type: 'separator' })
      if (c.selectionText.trim()) it.push({ role: 'copy' }, { label: 'Give this to an agent', click: () => this.send('give', { text: c.selectionText.trim(), url: w.getURL() }) }, { type: 'separator' })
      if (c.isEditable) it.push({ role: 'cut' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' })
      it.push({ label: 'Back', enabled: w.navigationHistory.canGoBack(), click: () => w.navigationHistory.goBack() }, { label: 'Reload', click: () => w.reload() })
      Menu.buildFromTemplate(it).popup({ window: this.win })
    })
  }
  brief(p) { const h = p.view.webContents.navigationHistory; return { id: p.id, app: p.app, url: p.url, title: p.title, loading: p.loading, error: p.error, audible: !!p.audible, back: h.canGoBack(), forward: h.canGoForward() } }
  all() { return [...this.pages.values()].map((p) => this.brief(p)) }
  keep() { this.saveTabs(this.tabs().map((t) => t.url).filter(web)) }
  tabs() { return [...this.pages.values()].filter((p) => p.app === 'browser') }
  current() { return this.pages.get(this.shown) }
  newTab() { const p = this.make(`tab-${++this.next}`, 'browser', 'about:blank'); this.show(p.id); return p.id }
  /** Bring an app up. Returns the id of its page. */
  open(appId, url, quiet) {
    if (url && !web(url)) throw new Error('Only web addresses open here')
    let p
    if (appId === 'browser') {
      if (url || !this.tabs().length) { p = this.make(`tab-${++this.next}`, 'browser', url || 'about:blank'); if (quiet) return p.id; this.tab = p.id }
      else p = this.pages.get(this.tab) || this.tabs().at(-1)
    } else {
      const a = this.settings().apps.find((x) => x.id === appId && x.url); if (!a) throw new Error('That app was removed')
      p = this.pages.get(appId) || this.make(appId, appId, a.url)
    }
    if (p.app === 'browser') this.tab = p.id
    this.show(p.id); return p.id
  }
  show(id) { this.shown = this.pages.has(id) ? id : null; this.place(); const p = this.current(); if (p?.app === 'browser') this.tab = id; if (p) this.send('page', this.brief(p)) }
  /** hidden: something of ours is drawn over the page's place */
  bounds(box, hidden) { this.box = Object.fromEntries(['x', 'y', 'width', 'height'].map((k) => [k, Math.max(0, Math.round(+box[k] || 0))])); this.cover = !!hidden; this.place() }
  place() { for (const p of this.pages.values()) { const on = p.id === this.shown && !this.cover && !p.error && this.box.width > 0; if (on) p.view.setBounds(this.box); p.view.setVisible(on) } }
  close(id) {
    const p = this.pages.get(id); if (!p) return
    const i = this.tabs().indexOf(p); this.pages.delete(id); this.win.contentView.removeChildView(p.view); if (!p.view.webContents.isDestroyed()) p.view.webContents.close()
    let next = null
    if (p.app === 'browser') { const left = this.tabs(); next = left[Math.min(i, left.length - 1)]?.id || null; if (this.tab === id) this.tab = next; this.keep() }
    if (this.shown === id) this.show(next)
    this.send('unpage', { id, next })
  }
  go(id, what, arg) {
    const p = this.pages.get(id); if (!p) return
    const w = p.view.webContents, h = w.navigationHistory
    if (what === 'to') { const u = toUrl(String(arg), this.settings().search); if (u) { p.error = ''; w.loadURL(u).catch(() => {}); w.focus() } }
    else if (what === 'back') h.canGoBack() && h.goBack()
    else if (what === 'forward') h.canGoForward() && h.goForward()
    else if (what === 'reload') p.error ? (p.error = '', w.loadURL(p.url).catch(() => {})) : w.reload()
    else if (what === 'stop') w.stop()
    else if (what === 'home') { const a = this.settings().apps.find((x) => x.id === p.app); if (a?.url) w.loadURL(a.url).catch(() => {}) }
    else if (what === 'zoom') w.setZoomLevel(arg === 0 ? 0 : Math.max(-4, Math.min(6, w.getZoomLevel() + arg)))
    else if (what === 'find') arg ? w.findInPage(String(arg.text), { forward: !arg.up, findNext: !!arg.again }) : w.stopFindInPage('keepSelection')
    else if (what === 'focus') w.focus()
  }
  // ---- for agents (bridge.js)
  target(id) { if (id === 'browser') return this.pages.get(this.tab); return this.pages.get(id) }
  whose(name, a) {
    if (name === 'open_page') { if (!web(a.url)) throw new Error('Give a full https address'); return { host: hostOf(a.url), name: hostOf(a.url) } }
    const id = String(a.app), known = this.settings().apps.find((x) => x.id === id && (x.url || id === 'browser')); if (!known) throw new Error(`There is no app "${id}" that can be read. Use list_apps.`)
    const p = this.target(id); if (id === 'browser' && !p) throw new Error('No page is open in the browser. Use open_page.')
    const host = hostOf((p && !p.error && p.view.webContents.getURL()) || p?.url || known.url); if (!host) throw new Error('No page is open in the browser. Use open_page.'); return { host, name: id === 'browser' ? host : `${known.name} (${host})` }
  }
  /** What the thing with this number is called, for the question. */
  async label(a) { const p = this.target(String(a.app)), n = Math.floor(Number(a.number)), s = p && n > 0 && (await this.js(p, LABEL(n))); if (!s) throw new Error('That is not there any more. Read the app again.'); return s }
  /** see: for reading, a function that must pass for the host; for acting, the host and the thing that were allowed. */
  async act(name, a, see) {
    if (name === 'list_apps') return this.settings().apps.filter((x) => x.url || x.id === 'browser').map((x) => { const p = this.target(x.id); return `${x.id}: ${x.name}${p ? ', open' : ', not open yet'}` }).join('\n')
    if (name === 'open_page') { const id = this.make(`tab-${++this.next}`, 'browser', a.url).id; this.tab = id; this.send('tab', id); await this.settled(this.pages.get(id)); return this.read(this.pages.get(id), see) }
    const id = String(a.app); const p = this.target(id) || this.make(id, id, this.settings().apps.find((x) => x.id === id).url) // kept out of sight: the user may be looking at something else
    if (name === 'read_app') { await this.settled(p); return this.read(p, see) }
    const n = Math.floor(Number(a.number)); if (!(n > 0)) throw new Error('Give a number from read_app')
    const r = await this.js(p, name === 'click' ? CLICK(n, see) : TYPE(n, see, String(a.text), a.enter))
    if (r !== 'ok') throw new Error({ moved: 'The page changed. Read the app again.', gone: 'That is not there any more. Read the app again.', secret: 'Passwords are typed by the user only.', none: 'That cannot be typed in, or has no such choice.' }[r] || 'It did not work.')
    await new Promise((d) => setTimeout(d, 400)); await this.settled(p); return 'Done. Read the app again to see what changed.'
  }
  js(p, code) { return p.view.webContents.executeJavaScriptInIsolatedWorld(977, [{ code }]) }
  async read(p, see) {
    if (!p || !this.pages.has(p.id)) throw new Error('That page was closed'); if (p.error) return p.error
    let r = JSON.parse(await this.js(p, READ)), n = 0
    while (await see(r.host), r.host !== (r = JSON.parse(await this.js(p, READ))).host) if (++n > 5) throw new Error('The page keeps moving. Try again.')
    return `${r.title}\n${r.url}\n\n${r.text}\n\nCan be clicked or typed in:\n${r.list.join('\n')}`
  }
  async settled(p) { const end = Date.now() + 12_000; await new Promise((d) => setTimeout(d, 150)); while (p.loading && Date.now() < end) await new Promise((d) => setTimeout(d, 100)) }
}
module.exports = { Apps, toUrl }
