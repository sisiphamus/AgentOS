async function save(p) {
  const s = await ask('settings', p)
  if (s) S.settings = s
  return s
}
function settingsPage() {
  const s = S.settings,
    w = el('div.w.set'),
    again = (n) => {
      if (n) S.settings = n
      draw()
    }
  const install = (cmd) => {
    openApp('terminal')
    termRun(cmd)
  }
  const it = (name, about, ...acts) =>
    el('div.it', {}, el('div', {}, el('b', {}, name), el('small', {}, about)), acts)
  w.append(
    el('h2', {}, 'Accounts'),
    el('p', {}, 'Every agent runs on one of these. Sign in opens the terminal beside this page.'),
  )
  for (const a of s.accounts)
    w.append(
      a.kind === 'tool'
        ? it(
            a.name,
            a.ready ? a.about : `${a.about}. Not installed.`,
            a.ready
              ? el('button.btn', { onclick: () => install(a.login) }, 'Sign in')
              : a.install
                ? el('button.btn', { title: a.install, onclick: () => install(a.install) }, 'Install')
                : el('button.btn', { onclick: () => openApp('browser', a.site) }, 'How to install'),
          )
        : it(
            a.name,
            a.about,
            el('button.tb', { onclick: async () => again(await ask('dropAccount', a.id)) }, 'Remove'),
          ),
    )
  w.append(
    el(
      'div.btns',
      { style: 'margin-top:14px' },
      el(
        'button.btn',
        {
          onclick: async () => {
            again(await ask('checkAccounts'))
            toast('Looked again for installed tools')
          },
        },
        'Look again',
      ),
    ),
  )
  w.append(el('h2', {}, 'Add an account'), addAccount(again))

  w.append(
    el('h2', {}, 'Apps'),
    el('p', {}, 'Any website can be an app here. Each one stays open and signed in.'),
  )
  for (const a of s.apps)
    w.append(
      it(
        a.name,
        a.url ||
          {
            browser: 'Every link opens here',
            notes: `Markdown files in ${short(s.notes)}`,
            files: 'The files on this computer',
            terminal: 'Your own shell',
          }[a.id],
        a.id === 'notes' &&
          el(
            'button.btn',
            {
              onclick: async () => {
                const d = await ask('pickFolder', s.notes)
                if (d) {
                  await save({ notes: d })
                  draw()
                }
              },
            },
            'Change folder',
          ),
        a.id !== 'browser' &&
          el('button.tb', { onclick: async () => again(await ask('dropApp', a.id)) }, 'Remove'),
      ),
    )
  const n = el('input', { placeholder: 'Slack', 'aria-label': 'Name' }),
    u = el('input', { placeholder: 'app.slack.com', 'aria-label': 'Web address' })
  w.append(
    el(
      'form.form',
      {
        onsubmit: async (e) => {
          e.preventDefault()
          again(await ask('addApp', { name: n.value, url: u.value }))
        },
      },
      el('label', {}, 'Name', n),
      el('label', {}, 'Web address', u),
      el(
        'div.btns',
        {},
        el('button.btn.go', {}, 'Add app'),
        el(
          'button.btn',
          { type: 'button', onclick: async () => again(await ask('resetApps')) },
          'Bring back removed apps',
        ),
      ),
    ),
  )

  const sw = el('button.sw', {
    role: 'switch',
    'aria-checked': String(s.appAccess),
    'aria-label': 'Agents can use your apps',
    onclick: async () => {
      await save({ appAccess: !S.settings.appAccess })
      draw()
    },
  })
  const se = el(
    'select',
    { 'aria-label': 'Search with', onchange: () => save({ search: se.value }) },
    ['duckduckgo', 'google', 'bing', 'kagi'].map((x) =>
      el(
        'option',
        { value: x },
        { duckduckgo: 'DuckDuckGo', google: 'Google', bing: 'Bing', kagi: 'Kagi' }[x],
      ),
    ),
  )
  se.value = s.search
  w.append(
    el('h2', {}, 'Agents and your apps'),
    el(
      'div.it',
      {},
      el(
        'div',
        {},
        el('b', {}, 'Agents can use your apps'),
        el(
          'small',
          {},
          'They can read, click and type in the web apps here, signed in as you. You are asked first for each site. A page can try to trick an agent, so allow only what the task needs.',
        ),
      ),
      sw,
    ),
    el('div.it', {}, el('div', {}, el('b', {}, 'Search with')), se),
  )
  $('left').replaceChildren(el('div.scroll', { id: 'setsc' }, w))
  W = null
}
function addAccount(again) {
  const P = [...S.settings.providers, { id: 'command', name: 'An agent of your own (a command)' }],
    f = el('form.form'),
    v = { provider: 'openai', name: '', base: '', key: '', model: '', command: '' }
  let list = null,
    wrong = ''
  const field = (k, label, more = {}) => {
    const i = el('input', {
      value: v[k],
      ...more,
      oninput: () => {
        v[k] = i.value
        if (k === 'key' || k === 'base') list = null
      },
    })
    return el('label', {}, label, i)
  }
  const paint = () => {
    const p = P.find((x) => x.id === v.provider),
      s = el(
        'select',
        {
          onchange: () => {
            v.provider = s.value
            list = null
            wrong = ''
            v.model = ''
            paint()
          },
        },
        P.map((x) => el('option', { value: x.id }, x.name)),
      )
    s.value = v.provider
    const where = () => p.base || v.base
    f.replaceChildren(
      el('label', {}, 'Provider', s),
      ...(p.id === 'command'
        ? [
            field('name', 'Name', { placeholder: 'Goose' }),
            field('command', 'Command, for any tool that speaks the Agent Client Protocol', {
              placeholder: 'goose acp',
            }),
          ]
        : [
            !p.base && field('name', 'Name'),
            !p.base && field('base', 'Address', { placeholder: 'https://example.com/v1' }),
            !p.keyless && field('key', 'API key', { type: 'password', autocomplete: 'off' }),
            list &&
              el(
                'label',
                {},
                'Model',
                (() => {
                  const m = el(
                    'select',
                    {
                      onchange: () => {
                        v.model = m.value
                      },
                    },
                    [
                      el('option', { value: '' }, 'Pick one'),
                      ...list.map((x) => el('option', { value: x }, x)),
                    ],
                  )
                  m.value = v.model
                  return m
                })(),
              ),
            list === null && !p.base && field('model', 'Model, if you know its name'),
          ].filter(Boolean)),
      wrong ? el('div.err', { role: 'alert' }, wrong) : '',
      el(
        'div.btns',
        {},
        el('button.btn.go', {}, p.id === 'command' || list || v.model ? 'Add account' : 'Next: pick a model'),
      ),
    )
    f.onsubmit = async (e) => {
      e.preventDefault()
      wrong = ''
      const b = e.submitter
      if (b) b.disabled = true
      try {
        if (p.id !== 'command' && !list && !v.model) {
          list = await os.call('models', { base: where(), key: v.key })
          if (!list.length) {
            list = null
            throw new Error('It lists no models. With another address, type the name of the model.')
          }
          v.model = list.length === 1 ? list[0] : ''
          return paint()
        }
        if (list && !v.model) throw new Error('Pick a model')
        const r = await os.call(
          'addAccount',
          p.id === 'command'
            ? { name: v.name, command: v.command }
            : { name: v.name || p.name.split(',')[0], base: where(), key: v.key, model: v.model },
        )
        S.settings = r.settings
        await save({ account: r.id })
        toast(`${accountName(r.id)} is ready`)
        if (f.isConnected) again() // unless you have gone on to something else
      } catch (x) {
        wrong = x.message
        paint()
      }
    }
  }
  paint()
  return f
}
