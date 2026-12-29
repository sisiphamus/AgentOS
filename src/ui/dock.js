// The right side: one app at a time. Web pages are drawn by the program over #place; the rest is drawn here.
const LOCAL = { notes: notesApp, files: filesApp, terminal: termApp }
const held = {} // local apps keep their screen while another one shows
const appOf = (id) => S.settings.apps.find((a) => a.id === id)
async function openApp(id, url, typed) {
  if (!appOf(id)) return
  if (LOCAL[id]) {
    S.app = id
    S.page = null
    ask('show', null)
  } else {
    const p = await ask('openApp', { app: id, url, typed })
    if (!p) return
    S.app = id
    S.page = p
  }
  dock()
  if (LOCAL[id]) return
  isNew(S.pages.get(S.page) || {}) && id === 'browser' && !typed
    ? $('addr')?.focus()
    : ask('go', { id: S.page, what: 'focus' })
}
function closeDock() {
  S.app = S.page = null
  document.body.classList.remove('wide')
  ask('show', null)
  dock()
  W?.box.focus()
}
function dock() {
  document.body.classList.toggle('docked', !!S.app)
  $('dock').hidden = !S.app
  tops()
  if (!S.app) return
  if (LOCAL[S.app]) {
    const h = (held[S.app] ??= LOCAL[S.app]())
    $('dbar').replaceChildren(...h.bar, ...ends())
    document.querySelector('#dock .tabs')?.remove()
    if ($('place').firstChild !== h.node) $('place').replaceChildren(h.node)
    h.shown?.()
  } else {
    pageBar()
    pagePlace()
  }
  sit()
}
const ends = () => [
  ib('wide', 'Full width (Ctrl+Shift+F)', () => {
    document.body.classList.toggle('wide')
    sit()
  }),
  ib('x', 'Close (Ctrl+W)', closeDock),
]
function pageBar() {
  const p = S.pages.get(S.page)
  if (!p) return
  const browser = S.app === 'browser',
    old = $('addr'),
    at = old && document.activeElement === old,
    typing = at && (old.shown === undefined || (old.page === S.page && old.value !== old.shown)) // kept only while it holds words of yours
  if (!typing) {
    const a = browser
      ? el('input', {
          id: 'addr',
          value: isNew(p) ? '' : p.url,
          'aria-label': 'Address or search',
          placeholder: 'Search or type an address',
          spellcheck: false,
          onfocus: () => a.select(),
          onkeydown: (e) => {
            if (e.key === 'Enter') {
              a.blur()
              ask('go', { id: S.page, what: 'to', arg: a.value })
            }
            if (e.key === 'Escape') {
              e.stopPropagation()
              a.value = isNew(p) ? '' : p.url
              a.blur()
            }
          },
        })
      : el('span.name', {}, appOf(S.app).name)
    if (browser) {
      a.shown = a.value
      a.page = S.page
    }
    $('dbar').replaceChildren(
      ib('back', 'Back', () => ask('go', { id: S.page, what: 'back' }), { disabled: !p.back }),
      ib('fwd', 'Forward', () => ask('go', { id: S.page, what: 'forward' }), { disabled: !p.forward }),
      p.loading
        ? ib('x', 'Stop loading', () => ask('go', { id: S.page, what: 'stop' }))
        : ib('again', 'Reload', () => ask('go', { id: S.page, what: 'reload' })),
      a,
      ...(p.loading ? [el('i.busy')] : []),
      ...(browser ? [ib('plus', 'New tab (Ctrl+T)', newTab)] : []),
      ...ends(),
    )
    if (at && browser) a.focus()
  }
  let t = document.querySelector('#dock .tabs')
  const tabs = [...S.pages.values()].filter((x) => x.app === 'browser')
  if (!browser || tabs.length < 2) {
    if (t) {
      t.remove()
      sit()
    }
    return
  } // one page needs no row of tabs
  if (!t) {
    t = el('div.tabs', { role: 'tablist' })
    $('dbar').after(t)
    sit()
  }
  t.replaceChildren(
    ...tabs.map((x) =>
      el(
        'div.tab' + (x.id === S.page ? '.on' : ''),
        {},
        el(
          'button',
          {
            role: 'tab',
            'aria-selected': x.id === S.page,
            title: isNew(x) ? 'New tab' : x.title || x.url,
            onclick: () => tab(x.id),
          },
          isNew(x) ? 'New tab' : x.title || x.url.replace(/^https?:\/\//, ''),
        ),
        ib('x', 'Close tab', () => closeTab(x.id)),
      ),
    ),
  )
}
function pagePlace() {
  const p = S.pages.get(S.page)
  const e = p?.error
  if ($('place').dataset.e === `${S.page}${e}` && $('place').firstChild?.dataset?.page) return
  $('place').dataset.e = `${S.page}${e}`
  $('place').replaceChildren(
    e
      ? el(
          'div.mid',
          { 'data-page': 1 },
          e,
          el('button.btn', { onclick: () => ask('go', { id: S.page, what: 'reload' }) }, 'Try again'),
        )
      : el('div', { 'data-page': 1 }),
  )
}
function tab(id) {
  S.app = 'browser'
  S.page = id
  ask('show', id)
  dock()
}
const isNew = (p) => !p.url || p.url === 'about:blank'
async function newTab() {
  const id = await ask('newTab')
  if (id) {
    tab(id)
    $('addr')?.focus()
  }
}
const closeTab = (id) => ask('closePage', id)
/** Tell the program where the page goes. It is out of sight while something of ours must be on top. */
function sit() {
  requestAnimationFrame(() => {
    const r = $('place').getBoundingClientRect()
    ask('bounds', {
      box: { x: r.x, y: r.y, width: S.page ? r.width : 0, height: r.height },
      hidden: !S.page || $('pal').open,
    })
  })
}
new ResizeObserver(sit).observe($('place'))
function tops() {
  $('apps').replaceChildren(
    ...S.settings.apps.map((a, n) =>
      el(
        'button.tb' +
          (S.app === a.id ? '.on' : '') +
          ([...S.pages.values()].some((p) => p.app === a.id && p.audible) ? '.live' : ''),
        {
          title: n < 9 ? `Ctrl+${n + 1}` : '',
          'aria-pressed': S.app === a.id,
          onclick: () => (S.app === a.id ? closeDock() : openApp(a.id)),
        },
        a.name,
      ),
    ),
  )
  $('setb').classList.toggle('on', S.view === 'settings')
}

function filesApp() {
  let at = '',
    sel = null
  const rows = el('div.rows'),
    view = el('div.view', { hidden: true }),
    where = el('span.name'),
    up = ib('back', 'Up one folder', () => at.up && show(at.up))
  const size = (n) =>
      n < 1e3
        ? `${n} B`
        : n < 1e6
          ? `${Math.round(n / 1e3)} KB`
          : n < 1e9
            ? `${(n / 1e6).toFixed(1)} MB`
            : `${(n / 1e9).toFixed(1)} GB`,
    full = (n) => at.dir.replace(/[\\/]$/, '') + (at.dir.includes('\\') ? '\\' : '/') + n
  const show = async (d) => {
    const r = await ask('ls', d)
    if (!r) return
    at = r
    sel = null
    view.hidden = true
    where.textContent = short(r.dir)
    up.disabled = !r.up
    rows.replaceChildren(
      ...(r.items.length
        ? r.items.map((i) => {
            const b = el(
              'button.f' + (i.dir ? '.dir' : ''),
              { onclick: () => (i.dir ? show(full(i.name)) : peek(full(i.name), b)) },
              el('span', {}, i.name),
              el('span', {}, i.dir ? 'Folder' : size(i.size)),
            )
            b.dataset.f = full(i.name)
            return b
          })
        : [el('div.mid', {}, 'This folder is empty')]),
    )
    rows.scrollTop = 0
  }
  const peek = async (f, b) => {
    const p = await ask('peek', f)
    if (!p) return
    sel = f
    rows.querySelector('.on')?.classList.remove('on')
    b?.classList.add('on')
    view.hidden = false
    view.replaceChildren(
      el(
        'div.dbar',
        {},
        el('span.name', {}, base(f)),
        el('button.tb', { onclick: () => give(f) }, 'Give to an agent'),
        el('button.tb', { onclick: () => ask('openFile', f) }, 'Open'),
        el(
          'button.tb',
          {
            onclick: async () => {
              if (await ask('trash', f)) show(at.dir)
            },
          },
          'Trash',
        ),
        ib('x', 'Close preview', () => {
          view.hidden = true
        }),
      ),
      p.kind === 'image'
        ? el('img', { src: p.url, alt: base(f) })
        : p.kind === 'text'
          ? el('div.out', {}, p.text + (p.cut ? '\n[...]' : ''))
          : el('div.mid', {}, 'No preview for this kind of file'),
    )
  }
  const make = () => {
    const i = el('input', {
      placeholder: 'Folder name',
      'aria-label': 'Folder name',
      style:
        'width:100%;height:36px;border:1px solid var(--ln);border-radius:8px;background:var(--panel);padding:0 12px',
      onkeydown: async (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          i.remove()
        }
        if (e.key === 'Enter') {
          await ask('mkdir', { dir: at.dir, name: i.value.trim() })
          show(at.dir)
        }
      },
    })
    rows.prepend(i)
    i.focus()
  }
  show(S.settings.cwd)
  return {
    bar: [up, where, ib('plus', 'New folder', make), ib('again', 'Look again', () => show(at.dir))],
    node: el('div', { style: 'display:contents' }, rows, view),
    async file(f) {
      await show(f.replace(/[\\/][^\\/]*$/, '') || '/')
      const b = [...rows.children].find((x) => x.dataset.f === f || base(x.dataset.f || '') === base(f))
      if (b) {
        b.scrollIntoView({ block: 'center' })
        peek(b.dataset.f, b)
      }
    },
  }
}
function openFile(f) {
  openApp('files')
  held.files.file(f)
}
function give(text) {
  if (S.view !== 'agent') go('home')
  document.body.classList.remove('wide')
  sit()
  W.put((W.box.value ? W.box.value + '\n' : '') + text)
}

function notesApp() {
  let cur = null,
    at = 0,
    timer,
    dirty = false,
    all = [],
    saving = Promise.resolve()
  const rows = el('div.rows'),
    t = el('textarea', {
      'aria-label': 'Note',
      placeholder: 'Pick a note, or start one',
      disabled: true,
      spellcheck: true,
    }),
    find = el('input', { placeholder: 'Search notes', 'aria-label': 'Search notes', oninput: () => paint() })
  const paint = () => {
    const q = find.value.toLowerCase(),
      l = all.filter((n) => n.id.toLowerCase().includes(q)).slice(0, 300)
    rows.replaceChildren(
      ...(l.length
        ? l.map((n) =>
            el(
              'button.f' + (n.id === cur ? '.on' : ''),
              { title: n.id, onclick: () => load(n.id) },
              el('span', {}, base(n.id).replace(/\.md$/i, '')),
            ),
          )
        : [el('div.mid', {}, q ? 'No note by that name' : 'No notes yet')]),
    )
  }
  const look = async () => {
    const l = await ask('notes')
    if (l) {
      all = l
      paint()
    }
  }
  const moved = {} // a note whose words went to a copy -> that copy
  const put = () => {
    clearTimeout(timer)
    timer = null
    const was = cur,
      text = t.value
    return (saving = saving.then(async () => {
      let id = moved[was] || was,
        r = await ask('saveNote', { id, text, at })
      if (!r) return
      if (r.clash) {
        // changed by Obsidian or an agent: both versions stay
        const c = await ask('newNote', base(id).replace(/\.md$/i, '') + ' copy')
        r = c && (await ask('saveNote', { id: c, text }))
        if (!r) return
        toast(`"${base(id)}" was changed somewhere else, so your words are in "${base(c)}".`)
        moved[was] = id = c
        if (cur === was) cur = c
        await look()
      }
      if (id === cur) {
        at = r.at
        if (t.value === text) dirty = false
      }
    }))
  }
  const load = async (id) => {
    if (dirty) await put()
    await saving
    if (dirty) return
    const r = await ask('readNote', id)
    if (!r) return
    delete moved[id]
    cur = id
    at = r.at
    t.value = r.text
    t.disabled = false
    paint()
    t.focus()
  }
  t.oninput = () => {
    dirty = true
    clearTimeout(timer)
    timer = setTimeout(put, 600)
  }
  t.onblur = () => timer && put()
  const fresh = async () => {
    const id = await ask('newNote', find.value.trim())
    if (id) {
      find.value = ''
      await look()
      load(id)
    }
  }
  find.onkeydown = (e) => {
    if (e.key === 'Enter') {
      const one = rows.querySelector('.f')
      one ? one.click() : fresh()
    }
  }
  return {
    bar: [find, ib('plus', 'New note', fresh)],
    node: el('div.nts', {}, rows, t),
    flush: () => (dirty ? put() : saving),
    async shown() {
      await look()
      if (cur && !dirty) {
        const r = await os.call('readNote', cur).catch(() => null)
        if (r && r.at !== at && !dirty) {
          t.value = r.text
          at = r.at
        }
      }
    },
  }
}

const terms = new Map()
let runNext = ''
function termApp() {
  const node = el('div.term'),
    x = new Terminal({
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--code'),
      fontSize: 14,
      theme: {
        background: '#0a0a08',
        foreground: '#f1f0ea',
        cursor: '#d4ff3a',
        selectionBackground: '#4a4a40',
      },
    }),
    fit = new FitAddon.FitAddon()
  let id = 0,
    on = false
  x.loadAddon(fit)
  x.onData((d) => (id ? os.call('termWrite', { id, d }) : on && start()))
  x.onResize(({ cols, rows }) => id && ask('termSize', { id, cols, rows }))
  x.attachCustomKeyEventHandler((e) => {
    if (e.type === 'keydown' && e.ctrlKey && e.shiftKey && e.code === 'KeyC') {
      navigator.clipboard.writeText(x.getSelection())
      e.preventDefault()
      return false
    }
    return true
  })
  const start = async () => {
    on = false
    id = (await ask('termOpen', { cwd: S.settings.cwd, cols: x.cols, rows: x.rows })) || 0
    if (!id) return
    terms.set(id, {
      data: (d) => {
        x.write(d)
        if (runNext) {
          const c = runNext
          runNext = ''
          setTimeout(() => os.call('termWrite', { id, d: c }), 250)
        }
      },
      end: () => {
        id = 0
        on = true
        x.write('\r\nThe shell ended. Press a key to start it again.\r\n')
      },
    })
  }
  let up = false
  new ResizeObserver(() => {
    if (node.clientWidth > 20) fit.fit()
  }).observe(node)
  return {
    bar: [el('span.name', {}, 'Terminal')],
    node,
    shown() {
      if (!up) {
        up = true
        x.open(node)
        fit.fit()
        start()
      }
      x.focus()
    },
    type: (c) => id && os.call('termWrite', { id, d: c }),
  }
}
/** Puts a command in the terminal, ready for you to press Enter. */
function termRun(cmd) {
  const h = held.terminal
  if (h && [...terms].length) h.type(cmd)
  else runNext = cmd
}
