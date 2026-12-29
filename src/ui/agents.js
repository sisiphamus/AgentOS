// The left side: the list of agents, and the talk with one.
function writer({ key, placeholder, send, extra = [], busy, stop }) {
  const d = (S.drafts[key] ??= { text: '', images: [] })
  const box = el('textarea', {
      rows: 1,
      placeholder,
      'aria-label': placeholder,
      value: d.text,
      spellcheck: true,
    }),
    pics = el('div.imgs'),
    go = el('button.send', { type: 'button' })
  const full = () => box.value.trim() || d.images.length
  const look = () => {
    const halt = busy && !full()
    go.className = 'send' + (halt ? ' halt' : full() ? ' go' : '')
    go.replaceChildren(icon(halt ? 'stop' : 'up'))
    go.ariaLabel = go.title = halt ? 'Stop' : 'Send'
    go.disabled = !halt && !full()
    pics.hidden = !d.images.length
  }
  const show = () => {
    pics.replaceChildren(
      ...d.images.map((p, i) =>
        el(
          'button',
          {
            title: 'Remove picture',
            'aria-label': 'Remove picture',
            onclick: () => {
              d.images.splice(i, 1)
              show()
            },
          },
          el('img', { src: `data:${p.type};base64,${p.data}`, alt: '' }),
        ),
      ),
    )
    look()
  }
  const add = async (files) => {
    for (const f of files)
      if (/^image\/(png|jpeg|gif|webp)$/.test(f.type)) {
        if (f.size > 8e6) {
          toast('That picture is over 8 MB')
          continue
        }
        const b = await new Promise((ok) => {
          const r = new FileReader()
          r.onload = () => ok(r.result)
          r.readAsDataURL(f)
        })
        d.images.push({ type: f.type, data: b.split(',')[1] })
      }
    show()
  }
  let sending = false
  const fire = async () => {
    if (!full()) return busy && stop()
    if (sending) return
    sending = true
    const text = box.value,
      images = d.images
    box.value = d.text = ''
    d.images = []
    show()
    try {
      await send(text, images)
    } catch (e) {
      box.value = d.text = text + (box.value ? '\n' + box.value : '')
      d.images = images
      show()
      toast(e.message)
    } finally {
      sending = false
    }
  }
  go.onclick = fire
  box.oninput = () => {
    d.text = box.value
    look()
  }
  box.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      fire()
    }
  }
  box.onpaste = (e) => {
    const f = [...e.clipboardData.files]
    if (f.length) {
      e.preventDefault()
      add(f)
    }
  }
  const file = el('input', {
    type: 'file',
    accept: 'image/png,image/jpeg,image/gif,image/webp',
    multiple: true,
    hidden: true,
    onchange: () => {
      add([...file.files])
      file.value = ''
    },
  })
  const c = el(
    'div.comp',
    {},
    pics,
    box,
    el(
      'div.crow',
      {},
      ib('pic', 'Add a picture', () => file.click()),
      file,
      extra,
      el('span.sp'),
      go,
    ),
  )
  c.ondragover = (e) => {
    e.preventDefault()
    c.classList.add('drop')
  }
  c.ondragleave = () => c.classList.remove('drop')
  c.ondrop = (e) => {
    e.preventDefault()
    c.classList.remove('drop')
    add([...e.dataTransfer.files])
  }
  show()
  return {
    node: el('div.box', {}, el('div.w', {}, c)),
    box,
    busy: (b) => {
      busy = b
      look()
    },
    put: (t) => {
      box.value = d.text = t
      show()
      box.focus()
    },
  }
}
function pick(label, value, options, onchange) {
  const s = el(
    'select.pick',
    { 'aria-label': label, title: label, onchange: () => onchange(s.value) },
    options.map((o) => el('option', { value: o.value }, o.name)),
  )
  s.value = value
  return s
}

let W = null // the box on screen
function home() {
  const ready = S.settings.accounts.filter((a) => a.ready)
  const list = el('div.w.list', { id: 'list' })
  const fill = (list.fill = () => {
    const all = [...S.agents.values()].sort((a, b) => b.at - a.at),
      live = all.filter((a) => !a.done),
      done = all.filter((a) => a.done)
    list.replaceChildren()
    if (!ready.length)
      return list.append(
        el(
          'div.hello',
          {},
          el('h2', {}, 'Connect an AI account'),
          el('p', {}, 'Use a subscription you already pay for, an API key, or a model on your own computer.'),
          el(
            'div.btns',
            { style: 'margin-top:20px' },
            el('button.btn.go', { onclick: () => go('settings') }, 'Connect an account'),
          ),
        ),
      )
    if (!all.length)
      return list.append(
        el(
          'div.hello',
          {},
          el('h2', {}, 'What should get done?'),
          el(
            'p',
            {},
            'Write it below. Each agent works in a folder on this computer, on the account you pick.',
          ),
        ),
      )
    const pinned = live.filter((a) => a.pinned),
      rest = live.filter((a) => !a.pinned)
    list.append(...pinned.map(row))
    if (pinned.length && rest.length) list.append(el('div', { style: 'height:26px' }))
    list.append(...rest.map(row))
    if (done.length) {
      list.append(
        el(
          'button.grp',
          {
            'aria-expanded': S.showDone,
            onclick: () => {
              S.showDone = !S.showDone
              draw()
            },
          },
          S.showDone ? 'Hide done' : `Done (${done.length})`,
        ),
      )
      if (S.showDone) list.append(...done.map(row))
    }
  })
  fill()
  const acc = S.settings.accounts.find((a) => a.id === S.settings.account && a.ready)?.id || ready[0]?.id
  W = writer({
    key: 'new',
    placeholder: 'Start a new agent',
    extra: ready.length
      ? [
          pick(
            'Account',
            acc,
            ready.map((a) => ({ value: a.id, name: a.name })),
            (v) => {
              S.settings.account = v
              save({ account: v })
            },
          ),
          el(
            'button.pick',
            {
              title: `Works in ${S.settings.cwd}`,
              onclick: async () => {
                const d = await ask('pickFolder', S.settings.cwd)
                if (d) {
                  await save({ cwd: d })
                  draw()
                }
              },
            },
            S.settings.cwd === '~' ? 'Home folder' : base(S.settings.cwd),
          ),
        ]
      : [],
    send: async (text, images) => {
      if (!ready.length) {
        go('settings')
        throw new Error('Connect an account first')
      }
      const id = await os.call('create', {
        account:
          S.settings.account && ready.some((a) => a.id === S.settings.account) ? S.settings.account : acc,
        cwd: S.settings.cwd,
        text,
        images,
      })
      open(id)
    },
  })
  $('left').replaceChildren(el('div.scroll', {}, list), W.node)
}
function row(a) {
  const ln =
    a.state === 'asks'
      ? 'Needs your answer'
      : a.state === 'working'
        ? 'Working'
        : a.last.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ')
  return el(
    'div.r',
    { 'data-id': a.id },
    el(
      'button',
      { onclick: () => open(a.id) },
      el('b', {}, a.title),
      el('span.ln' + (a.state === 'asks' ? '.asks' : ''), {}, a.state === 'working' && el('i.busy'), ln),
    ),
    el(
      'button.tb',
      { onclick: () => ask('edit', { id: a.id, pinned: !a.pinned }) },
      a.pinned ? 'Unpin' : 'Pin',
    ),
    a.done
      ? el('button.tb', { onclick: () => ask('remove', a.id) }, 'Delete')
      : el('button.tb', { onclick: () => ask('edit', { id: a.id, done: true }) }, 'Done'),
  )
}

async function open(id) {
  if (!S.agents.has(id)) return
  S.sel = id
  S.view = 'agent'
  if (!S.items.has(id)) {
    const got = await ask('items', id)
    if (!got) return
    if (!S.items.has(id)) S.items.set(id, got)
  }
  if (S.sel === id && S.view === 'agent') draw()
}
let nodes = [],
  opened = new Set() // what each part of the talk was drawn as; steps he opened stay open
function talk() {
  const a = S.agents.get(S.sel)
  if (!a) return go('home')
  nodes = []
  const feed = el('div.w.talk', { id: 'feed' }),
    sc = el('div.scroll', { id: 'sc' }, feed)
  W = writer({
    key: a.id,
    placeholder: 'Message ' + a.title,
    busy: a.state !== 'ready',
    stop: () => ask('stop', a.id),
    send: (text, images) => {
      S.follow = true
      return os.call('say', { id: a.id, text, images })
    },
    extra: [el('span', { id: 'opts', style: 'display:contents' })],
  })
  $('left').replaceChildren(sc, W.node)
  S.follow = true
  sc.onscroll = () => {
    S.follow = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 60
  }
  new ResizeObserver(stick).observe(feed)
  feedDraw()
  head()
}
const stick = () => {
  const s = $('sc')
  if (s && S.follow) s.scrollTop = s.scrollHeight
}
function head() {
  const a = S.agents.get(S.sel)
  if (!a) return
  $('title').textContent = a.title
  $('title').ondblclick = () => rename(a)
  $('acts').replaceChildren(
    el(
      'button.tb',
      {
        onclick: () => {
          ask('edit', { id: a.id, done: !a.done })
          if (!a.done) go('home')
        },
      },
      a.done ? 'Not done' : 'Done',
    ),
    el('button.tb', { onclick: () => rename(a) }, 'Rename'),
  )
  W?.busy(a.state !== 'ready')
  const o = $('opts'),
    sig = JSON.stringify([a.choices, a.full])
  if (!o || o.sig === sig || o.contains(document.activeElement)) return
  o.sig = sig
  const show = (a.choices || [])
    .filter((c) => ['model', 'mode', 'effort'].includes(c.id) || /model|mode|thought/.test(c.category || ''))
    .slice(0, 3)
  o.replaceChildren(
    ...show.map((c) => pick(c.name, c.value, c.options, (v) => ask('set', { id: a.id, k: c.id, v }))),
    ...(show.length ? [] : [el('span.ctx', {}, accountName(a.account))]),
    ...(a.full >= 50 ? [el('span.ctx' + (a.full > 85 ? '.full' : ''), {}, `Memory ${a.full}% full`)] : []),
  )
}
function rename(a) {
  const t = $('title'),
    i = el('input', {
      value: a.title,
      'aria-label': 'Name',
      style:
        'height:32px;border:1px solid var(--ln);border-radius:8px;background:var(--panel);padding:0 10px;width:280px;max-width:40vw',
    })
  let end = (ok) => {
    end = () => {}
    if (ok && i.value.trim()) ask('edit', { id: a.id, title: i.value })
    t.textContent = a.title
  }
  t.replaceChildren(i)
  i.select()
  i.onblur = () => end(true)
  i.onkeydown = (e) => {
    if (e.key === 'Enter') end(true)
    if (e.key === 'Escape') {
      e.stopPropagation()
      end(false)
    }
  }
}

/** Steps in a row are one line; the rest is drawn one by one. Only what changed is drawn again. */
function feedDraw() {
  const feed = $('feed'),
    a = S.agents.get(S.sel)
  if (!feed || !a) return
  const parts = []
  for (const i of S.items.get(S.sel) || []) {
    const p = parts.at(-1)
    if (i.who === 'tool' && p?.work) p.work.push(i)
    else parts.push(i.who === 'tool' ? { work: [i] } : i)
  }
  parts.forEach((p, n) => {
    const sig = JSON.stringify(p)
    if (nodes[n]?.sig === sig) return
    const node = p.work ? work(p.work) : one(p)
    nodes[n] ? nodes[n].node.replaceWith(node) : feed.append(node)
    nodes[n] = { sig, node }
  })
  for (const x of nodes.splice(parts.length)) x.node.remove()
  let b = $('busy')
  const on = a.state === 'working' && !parts.at(-1)?.work?.some((s) => /pending|in_progress/.test(s.status))
  if (on && !b) b = el('div.note', { id: 'busy' }, el('i.busy'), 'Working')
  on ? feed.append(b) : b?.remove()
  stick()
}
function work(steps) {
  const now = steps.findLast((s) => /pending|in_progress/.test(s.status)),
    k = 'w' + steps[0].id
  const d = el(
    'details.work',
    { open: opened.has(k) },
    el(
      'summary',
      {},
      now && el('i.busy'),
      now ? now.title : `${steps.length} step${steps.length > 1 ? 's' : ''}`,
    ),
  )
  d.ontoggle = (e) => {
    if (e.target === d) d.open ? opened.add(k) : opened.delete(k)
  }
  d.append(
    ...steps.map((s) => {
      const x = el(
        'details',
        { open: opened.has(s.id) },
        el('summary' + (s.status === 'failed' ? '.bad' : ''), { title: s.title }, s.title),
        el('div.out', {}, s.out || 'No output'),
      )
      x.ontoggle = () => (x.open ? opened.add(s.id) : opened.delete(s.id))
      return x
    }),
  )
  const saved = now
    ? []
    : [
        ...new Set(
          steps.filter((s) => s.kind === 'edit' && s.status === 'completed' && s.file).map((s) => s.file),
        ),
      ]
  return saved.length
    ? el(
        'div',
        {},
        d,
        el(
          'div.saved',
          {},
          'Saved',
          saved.map((f) => el('button', { title: f, onclick: () => openFile(f) }, base(f))),
        ),
      )
    : d
}
function one(i) {
  if (i.who === 'you')
    return el(
      'div.you' + (i.queued ? '.queued' : ''),
      { title: i.queued ? 'Sent when it is ready' : '' },
      (i.images || []).map((p) => el('img', { src: `data:${p.type};base64,${p.data}`, alt: 'Your picture' })),
      i.text,
    )
  if (i.who === 'ai') {
    const d = el('div.said')
    d.innerHTML = md(i.text)
    d.onclick = (e) => {
      const l = e.target.closest('a')
      if (!l) return
      e.preventDefault()
      link(l.dataset.href)
    }
    return d
  }
  if (i.who === 'plan')
    return el(
      'ul.plan',
      {},
      i.steps.map((s) => el('li.' + s.status, {}, s.text)),
    )
  if (i.who === 'ask')
    return i.answer
      ? el('div.note', {}, `${i.title} You said: ${i.answer}`)
      : el(
          'div.ask',
          { role: 'group', 'aria-label': 'Question' },
          el('p', {}, i.title),
          i.detail && i.detail !== i.title && el('div.out', {}, i.detail),
          el(
            'div.btns',
            {},
            i.options.map((o, n) =>
              el(
                'button.btn' + (n ? '' : '.go'),
                { onclick: () => ask('answer', { ask: i.id, option: o.id }) },
                o.name,
              ),
            ),
          ),
        )
  if (i.who === 'err')
    return el(
      'div.err',
      { role: 'alert' },
      i.text,
      el(
        'div.btns',
        {},
        el('button.btn', { onclick: () => go('settings') }, i.login ? 'Sign in' : 'Accounts'),
      ),
    )
  return el('div.note', {}, i.text)
}
function link(u) {
  if (/^https?:/i.test(u)) return openApp('browser', u)
  const f = decodeURI(u.replace(/^file:\/\//, '').replace(/:\d+$/, ''))
  if (/^(\/|~|\.|[A-Za-z]:\\)/.test(f)) openFile(f.startsWith('.') ? S.agents.get(S.sel).cwd + '/' + f : f)
}
