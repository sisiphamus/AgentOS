const fs = require('node:fs')
const path = require('node:path')
const DEFAULTS = {
  accounts: [],
  cwd: '~',
  account: '',
  appAccess: false,
  search: 'duckduckgo',
  notes: '~/Notes',
  tabs: [],
  apps: [
    { id: 'browser', name: 'Browser' },
    { id: 'mail', name: 'Mail', url: 'https://mail.google.com/' },
    { id: 'calendar', name: 'Calendar', url: 'https://calendar.google.com/' },
    { id: 'music', name: 'Music', url: 'https://music.youtube.com/' },
    { id: 'notes', name: 'Notes' },
    { id: 'files', name: 'Files' },
    { id: 'terminal', name: 'Terminal' },
  ],
}
/** Settings are one JSON file. API keys are kept apart, locked with the computer's own keychain. */
class Settings {
  constructor(dir, safe) {
    this.file = path.join(dir, 'settings.json')
    this.keyFile = path.join(dir, 'keys.json')
    this.safe = safe
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.v = { ...structuredClone(DEFAULTS), ...this.load(this.file) }
    this.keys = this.load(this.keyFile)
  }
  load(f) {
    let s
    try {
      s = fs.readFileSync(f, 'utf8')
    } catch {
      return {}
    }
    try {
      return JSON.parse(s)
    } catch {
      fs.renameSync(f, f + '.broken')
      return {}
    }
  }
  write(f, v) {
    fs.writeFileSync(f + '.new', JSON.stringify(v, null, 2), { mode: 0o600 })
    fs.renameSync(f + '.new', f)
  }
  set(p) {
    for (const k of Object.keys(p)) if (k in DEFAULTS) this.v[k] = p[k]
    this.write(this.file, this.v)
  }
  setKey(id, key) {
    if (!key) delete this.keys[id]
    else {
      if (!this.safe.isEncryptionAvailable() || this.safe.getSelectedStorageBackend?.() === 'basic_text')
        throw new Error('This computer has no keychain to lock the key with, so it was not saved.')
      this.keys[id] = this.safe.encryptString(key).toString('base64')
    }
    this.write(this.keyFile, this.keys)
  }
  key(id) {
    if (!this.keys[id]) return ''
    try {
      return this.safe.decryptString(Buffer.from(this.keys[id], 'base64'))
    } catch {
      throw new Error('The saved API key can no longer be read. Add it again in Settings.')
    }
  }
}
module.exports = { Settings, DEFAULTS }
