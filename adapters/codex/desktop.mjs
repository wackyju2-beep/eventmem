// Register a local, UI-only plugin on the machine running the desktop app.
// For a remote workspace the stdio channel runs over the user's SSH alias.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const market = 'eventmem-local'
const id = 'eventmem@' + market
const root = join(resolve(process.env.CODEX_HOME || join(homedir(), '.codex')), 'eventmem')
const source = join(root, 'desktop')
const plugin = join(source, 'plugins', 'eventmem')

export function transport(alias) {
  if (alias === undefined) {
    return { command: process.execPath, args: [join(root, 'runtime', 'codex', 'mcp.mjs'), '--sidebar'] }
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(alias)) throw new Error('Use a single SSH host alias')
  return {
    command: process.platform === 'win32' ? 'ssh.exe' : 'ssh',
    args: ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', alias,
      '~/.local/bin/node', '~/.codex/eventmem/runtime/codex/mcp.mjs', '--sidebar'],
  }
}

function write(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
}

function install() {
  const { values } = parseArgs({ options: {
    ssh: { type: 'string' }, codex: { type: 'string', default: 'codex' }, uninstall: { type: 'boolean' },
  } })
  const cli = (...args) => execFileSync(values.codex, ['plugin', ...args], { encoding: 'utf8', windowsHide: true })
  const current = JSON.parse(cli('marketplace', 'list', '--json')).marketplaces.find(m => m.name === market)
  if (current && resolve(current.root) !== source) throw new Error('Marketplace name already in use: ' + market)
  if (values.uninstall) {
    if (current) {
      cli('remove', id)
      cli('marketplace', 'remove', market)
    }
    return
  }
  const server = transport(values.ssh)
  if (!values.ssh && !existsSync(server.args[0])) throw new Error('Run install.mjs first')
  write(join(source, '.agents', 'plugins', 'marketplace.json'), {
    name: market, interface: { displayName: 'eventmem' },
    plugins: [{
      name: 'eventmem', source: { source: 'local', path: './plugins/eventmem' },
      policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity',
    }],
  })
  const description = '在应用内浏览记忆档案、星图、梦境和设置。'
  write(join(plugin, '.codex-plugin', 'plugin.json'), {
    name: 'eventmem', version: '1.1.0', description, mcpServers: './.mcp.json',
    interface: {
      displayName: '记忆后台', shortDescription: description, longDescription: description,
      developerName: 'eventmem', category: 'Productivity',
      logo: './assets/eventmem.svg', composerIcon: './assets/eventmem.svg',
    },
  })
  mkdirSync(join(plugin, 'assets'), { recursive: true })
  copyFileSync(fileURLToPath(new URL('../antigravity/assets/logo.svg', import.meta.url)), join(plugin, 'assets', 'eventmem.svg'))
  write(join(plugin, '.mcp.json'), { mcpServers: { eventmem_console: server } })
  if (!current) cli('marketplace', 'add', source)
  console.log(cli('add', id, '--json'))
  console.log('记忆后台  codex://plugins/' + id + '/app/open_console')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) install()
