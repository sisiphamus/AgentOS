// The whole app, driven like a person would, with pretend agents, a pretend provider and a pretend website.
// SHOTS=<folder> also saves pictures. AGENTOS_BIN=<file> tests a built app. ARGS=--ozone-platform=headless opens no window.
const { _electron } = require('playwright-core')
const assert = require('node:assert')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const root = path.join(__dirname, '../..')
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-app-'))
const work = path.join(data, 'work')
const notes = path.join(data, 'notes')
fs.mkdirSync(work)
fs.mkdirSync(notes)
fs.writeFileSync(path.join(notes, 'Ideas.md'), 'First idea')
fs.writeFileSync(path.join(work, 'plan.txt'), 'the plan')
fs.mkdirSync(path.join(work, 'sub'))
const site = http.createServer((q, r) => {
  if (q.url === '/go') {
    r.writeHead(302, { location: `http://localhost:${site.address().port}/secret` })
    return r.end()
  }
  if (q.url === '/bomb') {
    r.setHeader('content-type', 'text/html')
    return r.end('<script>for(let i=0;i<9;i++)open("/bomb","_blank")</script>')
  }
  if (q.url === '/secret') {
    r.setHeader('content-type', 'text/html')
    return r.end('<title>Inbox</title>PRIVATE')
  }
  r.setHeader('content-type', 'text/html')
  r.end(
    {
      '/': '<title>Shop</title><h1>Shop</h1><a href="/two">Two</a> <a href="/two" target="_blank">New</a><input placeholder="Name"><input type="password" placeholder="Pass"><button onclick="document.title=\'Bought \'+document.querySelector(\'input\').value">Buy</button>',
      '/two':
        '<title>Page two</title>two <script>window.leak=[typeof require,typeof process,typeof os,navigator.userAgent].join()</script>',
    }[q.url] || '<title>else</title>',
  )
})
let app, page
const checks = []
const step = (name, f) => checks.push([name, f])
const until = async (f, what = f, ms = 12000) => {
  const end = Date.now() + ms
  let last
  for (;;) {
    try {
      const v = await f()
      if (v) return v
    } catch (e) {
      last = e
    }
    if (Date.now() > end) throw new Error(`waited too long for ${what} ${last || ''}`)
    await new Promise((r) => setTimeout(r, 40))
  }
}
const launch = async () => {
  const env = { ...process.env, AGENTOS_DATA: data, AGENTOS_PATH: process.env.PATH }
  delete env.ELECTRON_RUN_AS_NODE
  app = await _electron.launch({
    executablePath: process.env.AGENTOS_BIN || require('electron'),
    args: [
      ...(process.env.AGENTOS_BIN ? [] : [root]),
      ...(process.env.ARGS || '').split(' ').filter(Boolean),
    ],
    env,
    timeout: 30000,
  })
  page = await app.firstWindow()
  page.on('pageerror', (e) => {
    console.log('PAGE ERROR', e.message)
    process.exitCode = 1
  })
  page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()))
  app
    .process()
    .stderr.on(
      'data',
      (d) =>
        /Error|Unhandled/.test(d) &&
        !/gpu|dbus|vaapi|gl_|vulkan/i.test(d) &&
        console.log('MAIN', String(d).slice(0, 400)),
    )
  await page.waitForSelector('.comp textarea')
}
const shot = async (n) => {
  if (!process.env.SHOTS) return
  await new Promise((r) => setTimeout(r, 350))
  const b = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'),
  )
  fs.writeFileSync(path.join(process.env.SHOTS, n + '.png'), Buffer.from(b, 'base64'))
}
const box = (t) => page.fill('.comp textarea', t),
  send = async (t) => {
    await box(t)
    await page.press('.comp textarea', 'Enter')
  },
  top = (n) => page.click(`.bar >> text="${n}"`),
  txt = (s) => page.textContent(s),
  has = (s, t) => until(async () => (await txt(s)).includes(t), `${t} in ${s}`)
/** the web pages, as the program sees them: [url, title, on screen] */
const views = () =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]
      .contentView.children.filter((v) => v.webContents)
      .map((v) => [v.webContents.getURL(), v.webContents.getTitle(), v.getVisible(), v.getBounds()]),
  )
const inView = (url, code) =>
  app.evaluate(
    ({ webContents }, [u, c]) =>
      webContents
        .getAllWebContents()
        .find((w) => w.getURL() === u)
        .executeJavaScript(c, true),
    [url, code],
  )
const key = (id, arg) => page.evaluate(([id, arg]) => on.key({ id, arg }), [id, arg])

step('settings: add an agent by its command, and an app by its address', async () => {
  await top('Settings')
  await page.selectOption('.form select', 'command')
  await page.fill('.form >> nth=0 >> input >> nth=0', 'Robo')
  await page.fill(
    '.form >> nth=0 >> input >> nth=1',
    `"${process.execPath}" "${path.join(root, 'test/fake-acp.js')}"`,
  )
  await page.click('text="Add account"')
  await has('#left', 'Robo')
  await page.fill('[placeholder="Slack"]', 'Shop')
  await page.fill('[placeholder="app.slack.com"]', here)
  await page.click('text="Add app"')
  await has('#apps', 'Shop')
  await shot('settings')
})
step('settings: an API key, its models picked from a list, a wrong key told', async () => {
  const api = await require('../fake-api')()
  global.api = api
  await page.selectOption('.form select', 'other')
  const f = '.form >> nth=0 >> '
  await page.fill(f + 'input >> nth=0', 'Local')
  await page.fill(f + '[placeholder="https://example.com/v1"]', api.base)
  await page.fill(f + '[type=password]', 'bad')
  await page.click('text="Next: pick a model"')
  await has('.form .err', 'refused')
  await page.fill(f + '[type=password]', 'good')
  await page.click('text="Next: pick a model"')
  await page.waitForSelector('.form select >> nth=1')
  await page.selectOption('.form select >> nth=1', { index: 1 })
  await page.click('text="Add account"')
  await until(
    async () =>
      /Local is ready/.test(await txt('#toasts')) || /keychain/.test(await txt('.form .err').catch(() => '')),
    'the account or the keychain message',
  )
})
step('an agent works, asks, and finishes', async () => {
  await key('home')
  await page.selectOption('[aria-label="Account"]', { label: 'Robo' })
  await send('needs permission please')
  await page.waitForSelector('.ask')
  await shot('ask')
  await key('home')
  await has('#list', 'Needs your answer')
  await page.click('.r button')
  await page.click('.ask >> text="Allow"')
  await has('#feed', '"optionId":"y"')
  assert.match(await txt('details.work summary'), /1 step/)
})
step('markdown is drawn, scripts in it are not run', async () => {
  await send(
    '**bold** <img src=x onerror="document.title=1"> [link](javascript:alert(1)) [site](' + here + ')',
  )
  await page.waitForSelector('.said strong')
  const h = await page.innerHTML('#feed')
  assert.ok(
    !/onerror="/.test(h.split('class="said"').at(-1)) && !/href="javascript|data-href="javascript/.test(h),
  )
})
step('a link opens in the browser beside the talk', async () => {
  await page.click('.said a >> text="site"')
  await until(
    async () => (await views()).some((v) => v[0] === here && v[2] && v[3].width > 300),
    'the page on screen',
  )
  assert.ok(!(await page.$('.tabs')))
})
step('the page sits exactly in its place, also after a resize', async () => {
  for (const w of [1100, 1440]) {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 860), w)
    await until(async () => {
      const r = await page.evaluate(() => {
          const b = document.getElementById('place').getBoundingClientRect()
          return [b.x, b.y, b.width, b.height].map(Math.round)
        }),
        v = (await views()).find((x) => x[2])[3]
      return Math.max(...[v.x - r[0], v.y - r[1], v.width - r[2], v.height - r[3]].map(Math.abs)) <= 1
    }, 'page in place')
  }
})
step('web pages get no powers, and look like plain Chromium', async () => {
  await inView(here, 'document.querySelector("[target]").click()')
  await until(async () => (await views()).some((v) => v[1] === 'Page two' && v[2]), 'new tab')
  const l = await inView(here + 'two', 'leak')
  assert.match(l, /^undefined,undefined,undefined,/)
  assert.ok(!/Electron|agentos/i.test(l), l)
  assert.equal((await page.$$('.tab')).length, 2)
})
step('the address bar searches, goes, and tells when a page is not there', async () => {
  await page.fill('#addr', 'http://127.0.0.1:9/')
  await page.press('#addr', 'Enter')
  await page.waitForSelector('text="Try again"')
  assert.ok(!(await views()).some((v) => v[2]))
  await page.fill('#addr', here + 'three')
  await page.press('#addr', 'Enter')
  await until(async () => (await views()).some((v) => v[1] === 'else' && v[2]), 'recovered')
})
step('closing tabs goes to the one beside it, and the last closes the panel', async () => {
  await key('close')
  await until(async () => !(await page.$('.tabs')))
  await key('close')
  await until(() => page.isHidden('#dock'))
  assert.equal((await views()).length, 0)
})
step('a web app opens, hides behind the search box, and comes back', async () => {
  await top('Shop')
  const up = () => views().then((v) => v.some((x) => x[1] === 'Shop' && x[2]))
  await until(up)
  await key('find')
  await until(async () => !(await up()))
  await page.keyboard.type('note')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.nts')
  await until(async () => !(await up()))
  await top('Shop')
  await until(up)
})
step('agents cannot use apps until it is switched on; then each site is asked', async () => {
  const use = (n, a) => send(`use app ${n} ${JSON.stringify(a)}`),
    id = await page.evaluate(() => S.settings.apps.at(-1).id)
  await top('Settings')
  await page.click('[role=switch]')
  await page.waitForSelector('[aria-checked=true]')
  await key('home')
  await use('list_apps', {})
  await has('#feed', 'Shop, open')
  await use('read_app', { app: id })
  await page.click('.ask >> text="Allow in this chat"')
  await has('#feed', 'field: Name')
  const list = await txt('.said >> nth=-1'),
    n = (re) => +re.exec(list)[1]
  await use('type_text', { app: id, number: n(/\[(\d+)\] text field: Name/), text: 'Ada' })
  await has('.ask', 'Click and type in Shop')
  await page.click('.ask >> text="Allow in this chat"')
  await until(async () => (await page.$$('.said')).length === 3)
  await use('type_text', { app: id, number: n(/\[(\d+)\] password field/), text: 'x' })
  await has('#feed', 'typed by the user only')
  await use('click', { app: id, number: n(/\[(\d+)\] button: Buy/) })
  await has('.ask', 'Click: Buy')
  assert.ok(!(await txt('.ask')).includes('Allow in this chat'))
  await page.click('.ask >> text="Allow once"')
  await until(async () => (await views()).some((v) => v[1] === 'Bought Ada'), 'bought')
  await use('open_page', { url: here + 'go' })
  await has('.ask', 'Read localhost')
  await page.click('.ask >> text="No"')
  await has('#feed', 'said no')
  assert.ok(!(await txt('#feed')).includes('PRIVATE'))
  await use('open_page', { url: 'file:///etc/passwd' })
  await has('#feed', 'full https address')
})
step('files: look around, preview, give to an agent', async () => {
  await page.evaluate((d) => openApp('files').then(() => held.files.file(d + '/plan.txt')), work)
  await has('.view .out', 'the plan')
  await shot('files')
  await page.click('text="Give to an agent"')
  assert.match(await page.inputValue('.comp textarea'), /plan\.txt/)
  await box('')
})
step('notes: write, and it is on disk; changed elsewhere, it is not lost', async () => {
  await page.evaluate((n) => save({ notes: n }), notes)
  await top('Notes')
  await page.click('.nts >> text="Ideas"')
  await until(() => page.inputValue('.nts textarea'))
  await page.fill('.nts textarea', 'Second idea')
  await until(() => fs.readFileSync(path.join(notes, 'Ideas.md'), 'utf8') === 'Second idea')
  fs.writeFileSync(path.join(notes, 'Ideas.md'), 'from Obsidian')
  await page.fill('.nts textarea', 'mine')
  await until(
    () =>
      fs.existsSync(path.join(notes, 'Ideas copy.md')) &&
      fs.readFileSync(path.join(notes, 'Ideas copy.md'), 'utf8') === 'mine',
  )
  assert.equal(fs.readFileSync(path.join(notes, 'Ideas.md'), 'utf8'), 'from Obsidian')
})
step('the terminal is a real shell', async () => {
  await top('Terminal')
  await page.waitForSelector('.xterm-screen')
  await new Promise((r) => setTimeout(r, 900))
  const win = process.platform === 'win32' // PowerShell there
  if (win) await new Promise((r) => setTimeout(r, 4000)) // it is slow to start
  const say = win ? 'Set-Content -Encoding ascii -Path ' : 'echo $((6*7))-$TERM > '
  await page.keyboard.type(say + path.join(data, 'out') + (win ? ' -Value "$(6*7)-$env:TERM"' : ''))
  await page.keyboard.press('Enter')
  await until(
    () =>
      fs.existsSync(path.join(data, 'out')) &&
      fs.readFileSync(path.join(data, 'out'), 'utf8').trim() === '42-xterm-256color',
  )
  await shot('terminal')
})
step('the box keeps its words and its cursor while agents work', async () => {
  await key('home')
  await page.selectOption('[aria-label="Account"]', { label: 'Robo' })
  await send('slow one')
  await key('home')
  await box('half a thought')
  await page.evaluate(() => W.box.setSelectionRange(3, 3))
  await until(async () => !(await txt('#list')).includes('Working'))
  assert.deepEqual(
    await page.evaluate(() => [document.activeElement === W.box, W.box.selectionStart, W.box.value]),
    [true, 3, 'half a thought'],
  )
  await box('')
})
step('the address bar follows the page while it has the keyboard', async () => {
  await page.evaluate((u) => openApp('browser', u), here + 'two')
  await until(async () => (await views()).some((v) => v[1] === 'Page two'))
  await page.focus('#addr')
  await inView(here + 'two', `location.href = '/three'`)
  await until(async () => (await page.inputValue('#addr')).endsWith('/three'))
  await key('close')
})
step('pages that open each other stay few', async () => {
  const n = (await views()).length
  await page.evaluate((u) => openApp('browser', u), here + 'bomb')
  await new Promise((r) => setTimeout(r, 2500))
  const more = (await views()).length - n
  assert.ok(more >= 1 && more <= 8, more + ' pages')
  await page.evaluate(async () => {
    for (const p of [...S.pages.values()]) if (p.app === 'browser') await os.call('closePage', p.id)
  })
  await until(() => page.isHidden('#dock'))
  await top('Terminal')
})
step('narrow windows show one side at a time', async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(640, 700))
  await until(() => page.isHidden('#left'))
  await key('close')
  await until(() => page.isVisible('#left'))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('narrow')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
})
step('after a restart everything is still there, also words written just before', async () => {
  await top('Notes')
  await page.click('.nts >> text="Ideas copy"')
  await until(async () => (await page.inputValue('.nts textarea')) === 'mine')
  await page.fill('.nts textarea', 'last words')
  await app.close()
  assert.equal(fs.readFileSync(path.join(notes, 'Ideas copy.md'), 'utf8'), 'last words')
  await launch()
  await key('home')
  const n = (await page.$$('.r')).length
  assert.ok(n >= 1)
  await top('Browser')
  await page.fill('#addr', here + 'two')
  await page.press('#addr', 'Enter')
  await until(async () => (await views()).some((v) => v[1] === 'Page two'))
  await app.close()
  await launch()
  assert.equal((await page.$$('.r')).length, n)
  await until(async () => (await views()).some((v) => v[0] === here + 'two'))
  await page.click('.r >> text="needs permission please"')
  await has('#feed', 'needs permission')
  await send('still here?')
  await has('#feed', 'Echo (big): still here?')
  assert.ok(!(await txt('#feed')).includes('REPLAYED'))
})
let here
;(async () => {
  await new Promise((r) => site.listen(0, '127.0.0.1', r))
  here = `http://127.0.0.1:${site.address().port}/`
  let bad = 0
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ cwd: work, notes }))
  await launch()
  for (const [n, f] of checks) {
    try {
      await f()
      console.log('ok  ', n)
    } catch (e) {
      bad++
      console.log('FAIL', n, '\n    ', e.message.split('\n').slice(0, 4).join('\n     '))
      process.env.SHOTS && (await shot('fail-' + bad).catch(() => {}))
    }
  }
  await app.close().catch(() => {})
  global.api?.close()
  site.close()
  site.closeAllConnections()
  await require('../clean')(data)
  console.log(bad ? `${bad} failed` : 'all passed')
  process.exit(bad ? 1 : process.exitCode || 0)
})().catch((e) => {
  console.log(e)
  process.exit(1)
})
