function go(view) {
  S.view = view
  if (view !== 'agent') S.sel = null
  draw()
  if (view === 'home' && !S.app) W?.box.focus()
}
function draw() {
  $('back').hidden = S.view === 'home'
  if (S.view !== 'agent') {
    $('acts').replaceChildren()
    $('title').ondblclick = null
    $('title').textContent = S.view === 'home' ? 'AgentOS' : 'Settings'
  }
  if (S.view === 'agent') {
    talk()
    W?.box.focus()
  } else if (S.view === 'settings') {
    const y = $('setsc')?.scrollTop || 0
    settingsPage()
    $('setsc').scrollTop = y
  } else {
    const f = document.activeElement?.closest?.('.comp'),
      y = document.querySelector('#left .scroll')?.scrollTop || 0
    home()
    document.querySelector('#left .scroll').scrollTop = y
    if (f) W.box.focus()
  }
  tops()
}
let soon = 0
const later = () => {
  soon ||= requestAnimationFrame(() => {
    soon = 0
    if (S.view === 'home') $('list') ? $('list').fill() : draw()
    else if (S.view === 'agent') {
      head()
      feedDraw()
    }
  })
}
const on = {
  agent({ agent, items, at, item }) {
    S.agents.set(agent.id, agent)
    const l = S.items.get(agent.id)
    if (items) S.items.set(agent.id, items)
    else if (l && item) l[at] = item
    if (S.view === 'home' || S.sel === agent.id) later()
  },
  gone(id) {
    S.agents.delete(id)
    S.items.delete(id)
    S.sel === id ? go('home') : later()
  },
  unsent({ id, text, images = [] }) {
    const d = (S.drafts[id] ??= { text: '', images: [] })
    d.text = d.text ? d.text + '\n' + text : text
    d.images.push(...images)
    if (S.sel === id && W) W.put(d.text)
  },
  page(p) {
    const was = S.pages.get(p.id)
    S.pages.set(p.id, p)
    if (S.page === p.id || (S.app === 'browser' && p.app === 'browser')) {
      pageBar()
      if (S.page === p.id) {
        pagePlace()
        if (was?.error !== p.error) sit()
      }
    }
    if (!was || was.audible !== p.audible) tops()
  },
  unpage({ id, next }) {
    S.pages.delete(id)
    if (S.page === id) next ? tab(next) : closeDock()
    else if (S.app === 'browser') pageBar()
  },
  open({ app, url, quiet }) {
    quiet ? ask('openApp', { app, url, quiet }) : openApp(app, url)
  },
  tab(id) {
    S.app === 'browser' || !S.app
      ? tab(id)
      : toast('An agent opened a page', { name: 'Show', do: () => tab(id) })
  },
  async flush() {
    try {
      await held.notes?.flush()
    } finally {
      os.call('flushed')
    }
  },
  give({ text, url }) {
    give(`${text}\n(from ${url})\n`)
  },
  goto: open,
  toast: (t) => toast(t.text, t.show && { name: 'Show', do: () => ask('reveal', t.show) }),
  term: ({ id, d, end }) => {
    const t = terms.get(id)
    if (!t) return d && setTimeout(() => terms.get(id)?.data(d), 60)
    if (end) {
      terms.delete(id)
      t.end()
    } else t.data(d)
  },
  found: ({ n, at }) => {
    const c = $('fcount')
    if (c) c.textContent = n ? `${at} of ${n}` : 'None'
  },
  focused() {
    if ($('pal').open) $('pal').close()
  },
  key({ id, arg }) {
    const p = S.page
    if (id === 'home') return go('home')
    if (id === 'new') {
      go('home')
      document.body.classList.remove('wide')
      sit()
      return W?.box.focus()
    }
    if (id === 'find') return palette()
    if (id === 'settings') return go('settings')
    if (id === 'app') {
      const a = S.settings.apps[arg]
      return a && (S.app === a.id ? closeDock() : openApp(a.id))
    }
    if (id === 'tab') return newTab()
    if (id === 'close')
      return S.app === 'browser' && p ? closeTab(p) : S.app ? closeDock() : S.view !== 'home' && go('home')
    if (id === 'address')
      return S.app === 'browser' ? $('addr')?.focus() : openApp('browser').then(() => $('addr')?.focus())
    if (id === 'wide') {
      if (S.app) {
        document.body.classList.toggle('wide')
        sit()
      }
      return
    }
    if (id === 'back' && !p) return S.view !== 'home' && go('home')
    if (p) id === 'findpage' ? findBar() : ask('go', { id: p, what: id, arg })
  },
}
function findBar() {
  document.querySelector('#dbar .fnd')?.remove()
  const i = el('input', {
    placeholder: 'Find in page',
    'aria-label': 'Find in page',
    oninput: () => ask('go', { id: S.page, what: 'find', arg: i.value ? { text: i.value } : null }),
    onkeydown: (e) => {
      if (e.key === 'Enter')
        ask('go', { id: S.page, what: 'find', arg: { text: i.value, again: true, up: e.shiftKey } })
      if (e.key === 'Escape') {
        e.stopPropagation()
        ask('go', { id: S.page, what: 'find' })
        $('dbar').replaceChildren()
        pageBar()
        ask('go', { id: S.page, what: 'focus' })
      }
    },
  })
  $('dbar').replaceChildren(i, el('span.ctx', { id: 'fcount' }))
  i.id = 'addr'
  i.focus() // the bar is left alone while its box has the keyboard
  i.onblur = () =>
    setTimeout(() => {
      if ($('addr') === i) {
        $('dbar').replaceChildren()
        S.app && dock()
      }
    }, 100)
}
function palette() {
  const d = $('pal')
  if (d.open) return d.close()
  const rows = el('div.rows', { role: 'listbox' }),
    i = el('input', {
      placeholder: 'Search agents and apps, or type an address',
      'aria-label': 'Search everything',
    })
  let at = 0,
    hits = []
  const fill = () => {
    const q = i.value.trim().toLowerCase(),
      has = (s) => s.toLowerCase().includes(q)
    hits = [
      ...S.settings.apps.filter((a) => has(a.name)).map((a) => [a.name, 'App', () => openApp(a.id)]),
      ...(has('settings') ? [['Settings', '', () => go('settings')]] : []),
      ...[...S.pages.values()]
        .filter((p) => p.app === 'browser' && has(p.title + p.url))
        .map((p) => [p.title || p.url, 'Tab', () => tab(p.id)]),
      ...[...S.agents.values()]
        .sort((a, b) => b.at - a.at)
        .filter((a) => has(a.title))
        .slice(0, 30)
        .map((a) => [a.title, 'Agent', () => open(a.id)]),
    ]
    if (q)
      hits.push(
        [
          `Start an agent: ${i.value}`,
          'New',
          () => {
            go('home')
            W.put(i.value)
          },
        ],
        [`Search the web: ${i.value}`, 'Browser', () => openApp('browser', null, i.value)],
      )
    at = 0
    paint()
  }
  const paint = () => {
    rows.replaceChildren(
      ...hits.map((h, n) =>
        el(
          'button.f' + (n === at ? '.on' : ''),
          { role: 'option', 'aria-selected': n === at, tabIndex: -1, onclick: () => run(n) },
          el('span', {}, h[0]),
          el('span', {}, h[1]),
        ),
      ),
    )
    rows.children[at]?.scrollIntoView({ block: 'nearest' })
  }
  const run = (n) => {
    d.close()
    hits[n]?.[2]()
  }
  i.oninput = fill
  i.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % (hits.length || 1)
      paint()
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      run(at)
    }
  }
  d.onclick = (e) => e.target === d && d.close()
  d.onclose = sit
  d.replaceChildren(i, rows)
  fill()
  d.showModal()
  sit()
}
$('back').onclick = () => go('home')
$('setb').onclick = () => go(S.view === 'settings' ? 'home' : 'settings')
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('pal').open || e.target.closest?.('.term')) return
  if (S.view !== 'home') go('home')
})
addEventListener('dragover', (e) => e.preventDefault())
addEventListener('drop', (e) => e.preventDefault())
os.on((what, data) => on[what]?.(data))
os.call('hello').then((h) => {
  S.settings = h.settings
  S.home = h.home
  for (const a of h.agents) S.agents.set(a.id, a)
  for (const p of h.pages) S.pages.set(p.id, p)
  for (const u of h.unsent) on.unsent(u)
  go('home')
})
