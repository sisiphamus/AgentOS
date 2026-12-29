// What an agent's tools run inside a web page. Each function is sent to the page as text, so it can use nothing from
// this file. They run in a world of their own there: the page's scripts cannot see or change them.
// `box` is what they remember between calls: the things found by the last read, in the order they were numbered.

/** What someone would call this button, link or field. */
function nameOf(e) {
  if (!e?.isConnected) return ''
  const isButton = /^(button|submit)$/.test(e.type)
  const words =
    e.getAttribute('aria-label') ||
    e.labels?.[0]?.innerText ||
    (e.type === 'password' ? '' : e.innerText || (isButton && e.value)) ||
    e.placeholder ||
    e.title ||
    e.querySelector('img[alt]')?.alt ||
    (e.type === 'password' ? 'password' : e.tagName.toLowerCase())
  return words.trim().replace(/\s+/g, ' ').slice(0, 90)
}

function read(box, nameOf) {
  const wanted = [
    'a[href]',
    'button',
    'input:not([type=hidden])',
    'textarea',
    'select',
    'summary',
    '[role=button]',
    '[role=link]',
    '[role=tab]',
    '[role=menuitem]',
    '[role=checkbox]',
    '[role=option]',
    '[role=textbox]',
    '[contenteditable=""]',
    '[contenteditable=true]',
  ]
  const onScreen = (e) => {
    const r = e.getBoundingClientRect()
    return (
      r.width > 1 && r.height > 1 && e.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    )
  }
  const kindOf = (e) => {
    if (e.getAttribute('role')) return e.getAttribute('role')
    if (e.isContentEditable) return 'field'
    if (e.tagName === 'INPUT') return e.type + ' field'
    return { A: 'link', TEXTAREA: 'field', SELECT: 'choice' }[e.tagName] || 'button'
  }
  // a password is never read out
  const valueOf = (e) => {
    const holds = /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !/^(password|button|submit)$/.test(e.type)
    return holds && e.value ? ' = ' + String(e.value).slice(0, 80) : ''
  }
  box.found = [...document.querySelectorAll(wanted.join())].filter(onScreen).slice(0, 300)
  return JSON.stringify({
    title: document.title,
    url: location.href,
    host: location.host,
    text: (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').slice(0, 20000),
    list: box.found.map((e, i) => `[${i + 1}] ${kindOf(e)}: ${nameOf(e)}${valueOf(e)}`),
  })
}

function label(box, nameOf, { number }) {
  return nameOf(box.found?.[number - 1])
}

/** `host` and `what` are what the user said yes to. If the page is no longer that, nothing is clicked. */
function click(box, nameOf, { number, host, what }) {
  if (location.host !== host) return 'moved'
  const e = box.found?.[number - 1]
  if (!e?.isConnected) return 'gone'
  if (nameOf(e) !== what) return 'moved'
  e.scrollIntoView({ block: 'center' })
  e.focus?.()
  const how = { bubbles: true, cancelable: true, view: window }
  e.dispatchEvent(new PointerEvent('pointerdown', how))
  e.dispatchEvent(new MouseEvent('mousedown', how))
  e.dispatchEvent(new PointerEvent('pointerup', how))
  e.dispatchEvent(new MouseEvent('mouseup', how))
  e.click()
  return 'ok'
}

function type(box, nameOf, { number, host, what, text, enter }) {
  if (location.host !== host) return 'moved'
  const e = box.found?.[number - 1]
  if (!e?.isConnected) return 'gone'
  if (nameOf(e) !== what) return 'moved'
  if (e.type === 'password') return 'secret'
  e.scrollIntoView({ block: 'center' })
  e.focus()
  const changed = () => {
    e.dispatchEvent(new Event('input', { bubbles: true }))
    e.dispatchEvent(new Event('change', { bubbles: true }))
  }
  if (e.isContentEditable) {
    getSelection().selectAllChildren(e)
    document.execCommand('insertText', false, text)
  } else if (e.tagName === 'SELECT') {
    const option = [...e.options].find((o) => o.text.trim() === text || o.value === text)
    if (!option) return 'none'
    e.value = option.value
    changed()
  } else if ('value' in e) {
    // past React's own setter, which would hide the change from it
    const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(e, text)
    changed()
  } else return 'none'
  if (enter) {
    for (const t of ['keydown', 'keypress', 'keyup']) {
      const press = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }
      const goesOn = e.dispatchEvent(new KeyboardEvent(t, press))
      if (t === 'keydown' && !goesOn) return 'ok' // the page handled it
    }
    if (e.form && e.tagName === 'INPUT') e.form.requestSubmit()
  }
  return 'ok'
}

/** The text to run in the page for one of the functions above. */
const inPage = (f, args = {}) => `(${f})((globalThis.__box ??= {}), ${nameOf}, ${JSON.stringify(args)})`

module.exports = {
  READ: inPage(read),
  LABEL: (number) => inPage(label, { number }),
  CLICK: (number, { host, what }) => inPage(click, { number, host, what }),
  TYPE: (number, { host, what }, text, enter) => inPage(type, { number, host, what, text, enter: !!enter }),
}
