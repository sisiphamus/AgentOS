const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('os', {
  call: async (name, arg) => {
    const r = await ipcRenderer.invoke('api', name, arg)
    if (r.error !== undefined) throw new Error(r.error)
    return r.ok
  },
  on: (f) => ipcRenderer.on('app', (_e, what, data) => f(what, data)),
})
