#!/usr/bin/env node
// `npx github:sisiphamus/AgentOS` lands here: starts the window with the Electron that npm installed.
const { spawn } = require('node:child_process')
const path = require('node:path')

const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`AgentOS needs Node 22.12 or newer. This is ${process.versions.node}.`)
  process.exit(1)
}
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
console.log('Starting AgentOS. The first start downloads Electron, which can take a minute.')
const child = spawn(require('electron'), [path.join(__dirname, '..'), ...process.argv.slice(2)], {
  stdio: 'inherit',
  env,
})
child.on('error', (e) => {
  console.error(`AgentOS could not start: ${e.message}`)
  process.exitCode = 1
})
child.on('exit', (code) => (process.exitCode = code ?? 1))
