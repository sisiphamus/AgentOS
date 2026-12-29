// Builds the downloads. electron-builder wants Electron listed as a dev dependency, but `npx github:sisiphamus/AgentOS`
// needs it as a normal one, so this builds from a copy of the project with that one line moved.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const root = path.join(__dirname, '..')
const copy = path.join(root, 'dist/app')
const out = path.join(root, 'dist/out')
fs.rmSync(copy, { recursive: true, force: true })
fs.mkdirSync(copy, { recursive: true })
for (const f of ['src', 'docs/icon.png', 'LICENSE', 'package.json', 'package-lock.json'])
  fs.cpSync(path.join(root, f), path.join(copy, f), { recursive: true })

const pkg = JSON.parse(fs.readFileSync(path.join(copy, 'package.json'), 'utf8'))
const electronVersion = require('electron/package.json').version
delete pkg.dependencies.electron
delete pkg.devDependencies
delete pkg.bin
pkg.desktopName = 'agentos.desktop'
pkg.author = { name: 'sisiphamus', email: 'sisiphamus@users.noreply.github.com' } // a .deb must name someone
pkg.build = {
  appId: 'io.github.sisiphamus.agentos',
  productName: 'AgentOS',
  electronVersion,
  directories: { output: out },
  files: ['src', 'docs/icon.png', 'package.json', 'node_modules'],
  asarUnpack: ['node_modules/@lydell/**'], // the terminal is a native module
  npmRebuild: false, // it comes built for every system
  artifactName: 'AgentOS-${os}-${arch}.${ext}',
  icon: 'docs/icon.png',
  linux: {
    target: ['AppImage', 'deb'],
    category: 'Development',
    executableName: 'agentos',
    syncDesktopName: true,
  },
  mac: { target: ['dmg', 'zip'], category: 'public.app-category.developer-tools', identity: null },
  win: { target: ['nsis'] },
  publish: null,
}
fs.writeFileSync(path.join(copy, 'package.json'), JSON.stringify(pkg, null, 2))

const run = (cmd, args) =>
  execFileSync(cmd, args, { cwd: copy, stdio: 'inherit', shell: process.platform === 'win32' })
run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'])
run('npx', ['-y', 'electron-builder@26.18.0', ...process.argv.slice(2)])
