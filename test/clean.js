const fs = require('node:fs')
/** Removes a test folder. Windows holds on to it until the last program started in it is really gone. */
module.exports = async (dir) => {
  for (let i = 0; ; i++)
    try {
      return fs.rmSync(dir, { recursive: true, force: true })
    } catch (e) {
      if (i === 100) throw e
      await new Promise((r) => setTimeout(r, 100))
    }
}
