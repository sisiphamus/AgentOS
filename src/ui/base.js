const $ = (id) => document.getElementById(id)
/** el('button.tb', { onclick }, 'text', child): text is always text, never HTML */
function el(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.'),
    e = document.createElement(name)
  if (cls.length) e.className = cls.join(' ')
  for (const [k, v] of Object.entries(props))
    if (v !== undefined && v !== null)
      k.startsWith('on')
        ? e.addEventListener(k.slice(2), v)
        : k in e && !k.includes('-')
          ? (e[k] = v)
          : e.setAttribute(k, v)
  e.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false))
  return e
}
const ICON = {
  back: 'M11 3.5 5.5 9l5.5 5.5',
  fwd: 'M7 3.5 12.5 9 7 14.5',
  x: 'M4.5 4.5l9 9M13.5 4.5l-9 9',
  again: 'M14.5 9a5.5 5.5 0 1 1-1.7-4M14.5 2.5V6H11',
  plus: 'M9 3.5v11M3.5 9h11',
  up: 'M9 14.5v-11M4.5 8 9 3.5 13.5 8',
  wide: 'M10.5 3.5h4v4M7.5 14.5h-4v-4M14.5 3.5l-5 5M3.5 14.5l5-5',
  stop: 'M4 4h10v10H4z',
  pic: 'M3 4h12v10H3zM3 12l3.5-3.5 3 3L12 9l3 3',
}
function icon(n) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
    p = document.createElementNS(s.namespaceURI, 'path')
  s.setAttribute('viewBox', '0 0 18 18')
  s.setAttribute('aria-hidden', 'true')
  p.setAttribute('d', ICON[n])
  s.append(p)
  return s
}
const ib = (n, label, onclick, more = {}) =>
  el('button.ic', { 'aria-label': label, title: label, onclick, ...more }, icon(n))

const S = {
  settings: null,
  agents: new Map(),
  items: new Map(),
  pages: new Map(),
  view: 'home',
  sel: null,
  app: null,
  page: null,
  drafts: {},
  showDone: false,
}
function toast(text, act) {
  const t = el(
    'div.toast',
    {},
    text,
    act &&
      el(
        'button.tb',
        {
          onclick: () => {
            t.remove()
            act.do()
          },
        },
        act.name,
      ),
  )
  if (!act) t.append(el('span', { style: 'width:4px' }))
  $('toasts').replaceChildren(t)
  setTimeout(() => t.remove(), act ? 9000 : 5000)
}
/** Ask the program for something; a failure is shown, and gives undefined. */
const ask = (name, arg) =>
  os.call(name, arg).catch((e) => {
    toast(e.message)
    return undefined
  })
const accountName = (id) => S.settings.accounts.find((a) => a.id === id)?.name || 'Removed account'
const base = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p
const short = (p) => (S.home && p.startsWith(S.home) ? '~' + p.slice(S.home.length) : p)

DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'A') {
    n.dataset.href = n.getAttribute('href') || ''
    n.setAttribute('href', '#')
  }
})
const md = (text) =>
  DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: false }), {
    FORBID_TAGS: [
      'style',
      'form',
      'input',
      'button',
      'textarea',
      'select',
      'video',
      'audio',
      'iframe',
      'svg',
      'math',
    ],
    FORBID_ATTR: ['style', 'class', 'id', 'name'],
    ALLOW_DATA_ATTR: false,
  })
