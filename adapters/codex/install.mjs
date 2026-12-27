// Install an isolated snapshot. Use Codex's own TOML editor for MCP. Never
// grant hook trust, change approval policies, or overwrite another server.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { digest } from './runtime.mjs'

const src = dirname(fileURLToPath(import.meta.url))
const home = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'))
const state = join(home, 'eventmem')
const runtime = join(state, 'runtime')
const script = name => join(runtime, 'codex', name + '.mjs')
const skill = join(home, 'skills', 'eventmem')
const hooksPath = join(home, 'hooks.json')
const manifest = join(state, 'install.json')
const read = file => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
function write(file, data) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const tmp = file + '.' + process.pid
  writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' })
  renameSync(tmp, file)
}
const json = data => JSON.stringify(data, null, 2) + '\n'
const cli = (...args) => execFileSync('codex', ['mcp', ...args], { encoding: 'utf8', windowsHide: true })
const quote = path => process.platform === 'win32'
  ? '"' + path.replaceAll('\\', '/') + '"' : "'" + path.replaceAll("'", "'\\''") + "'"

export function install(remove = false) {
  const old = read(manifest)
  const hooks = read(hooksPath)
  hooks.hooks ??= {}
  const server = JSON.parse(cli('list', '--json')).find(s => s.name === 'eventmem')
  if (server && server.transport?.args?.[0] !== script('mcp')) throw new Error('MCP name eventmem already in use')
  if (remove && !old.files) throw new Error('No eventmem installation manifest')
  const files = new Map()
  for (const mod of ['runtime', 'hooks', 'extract', 'manage', 'mcp']) {
    files.set(script(mod), readFileSync(join(src, mod + '.mjs')))
  }
  for (const mod of ['config', 'console', 'extract', 'middleware', 'net', 'redact', 'state', 'text', 'tools']) {
    const name = join('antigravity', 'lib', mod + '.mjs')
    files.set(join(runtime, name), readFileSync(join(src, '..', name)))
  }
  for (const file of ['console-client.js', 'react.production.min.js', 'react-dom.production.min.js']) {
    const name = join('antigravity', 'vendor', file)
    files.set(join(runtime, name), readFileSync(join(src, '..', name)))
  }
  for (const file of ['SKILL.md', 'agents/openai.yaml']) {
    files.set(join(skill, file), readFileSync(join(src, 'skill', file)))
  }
  const icon = readFileSync(join(src, 'assets', 'memory.svg'))
  files.set(join(runtime, 'codex', 'assets', 'memory.svg'), icon)
  files.set(join(skill, 'assets', 'eventmem.svg'), icon)
  const hashes = {}
  for (const [file, data] of files) {
    hashes[file] = digest(data)
    if (!existsSync(file)) continue
    const current = digest(readFileSync(file))
    if (current !== old.files?.[file] && current !== hashes[file]) throw new Error('Preserving modified file: ' + file)
  }

  // A changed runtime gets a different command and goes back through /hooks.
  const command = quote(process.execPath) + ' ' + quote(script('hooks')) + ' ' + digest(JSON.stringify(hashes)).slice(0, 16)
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'PostCompact', 'Interrupt', 'Stop']) {
    const groups = hooks.hooks[event] || []
    const list = groups.filter(g => !(old.command && g.hooks?.length === 1 && g.hooks[0].command === old.command))
    if (!remove) {
      const hook = { type: 'command', command, timeout: event === 'Interrupt' ? 3 : 7 }
      if (event === 'SessionStart' || event === 'UserPromptSubmit') hook.additionalContextLimit = 10000
      const group = { hooks: [hook] }
      if (event === 'PostToolUse') group.matcher = '^(Bash|apply_patch|exec_command|write_file|edit_file)$'
      list.push(group)
    }
    if (list.length) hooks.hooks[event] = list
    else delete hooks.hooks[event]
  }
  if (remove) {
    if (server) cli('remove', 'eventmem')
    write(hooksPath, json(hooks))
    for (const file of files.keys()) if (old.files[file] && existsSync(file)) unlinkSync(file)
    unlinkSync(manifest)
    console.log('Removed eventmem. Kept local settings, session state and logs.')
    return
  }
  for (const [file, data] of files) write(file, data)
  if (!server || server.transport.command !== process.execPath) {
    cli('add', 'eventmem', '--env', 'EVENTMEM_CODEX_STATE_DIR=' + state, '--', process.execPath, script('mcp'))
  }
  write(hooksPath, json(hooks))
  write(manifest, json({ command, files: hashes }))
  console.log('Installed eventmem in ' + home + '. Review its six commands in /hooks and start a new thread.')
  console.log('Stop uses a separate low-effort Codex model call for unrecorded turns. Disable with "extract": false in ' + join(state, 'config.json'))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) install(process.argv.includes('--uninstall'))
