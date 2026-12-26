import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { DEFAULT_URL, runtime } from './runtime.mjs'

const run = promisify(execFile)
const UNIT = 'eventmem-worker.service'
export const ACTIONS = ['health', 'status', 'start', 'stop', 'restart']

async function systemctl(action) {
  const env = { ...process.env }
  // Codex filters the environment of a stdio server.
  env.XDG_RUNTIME_DIR ||= '/run/user/' + process.getuid()
  const args = action === 'status'
    ? ['show', '--property=ActiveState,SubState,UnitFileState,MainPID,LoadState', UNIT]
    : [action, UNIT]
  const { stdout } = await run('/usr/bin/systemctl', ['--user', ...args], { env, timeout: 15000 })
  return Object.fromEntries(stdout.trim().split('\n').filter(Boolean).map(line => line.split('=')))
}

async function health(net) {
  const data = await net.health({ timeoutMs: 1200 })
  if (!data) return { online: false, error: net.lastHealthError }
  const { api, schema, auth, capabilities, paused, pid, db_id } = data
  return { online: true, api, schema, auth, capabilities, paused, pid, db_id }
}

export async function manage({ cfg, net }, action, ctl = systemctl) {
  if (!ACTIONS.includes(action)) throw new Error('Unknown daemon action')
  if (action === 'health') return health(net)
  const local = process.platform === 'linux' && net.baseUrl === DEFAULT_URL &&
    cfg.manageLocal !== false && process.env.EVENTMEM_NO_LOCAL_LAUNCH !== '1'
  if (!local && action !== 'status') throw new Error('Service control requires the local Mint systemd user service')
  if (action !== 'status') {
    const before = await health(net)
    if (!before.online && (net.lastHealthKind === 'identity' || net.lastHealthKind === 'http')) {
      throw new Error(before.error)
    }
    const unit = await ctl('status')
    if (unit.LoadState !== 'loaded' || (before.online && Number(unit.MainPID) !== before.pid)) {
      throw new Error('Cannot verify the local eventmem-worker.service for this endpoint')
    }
    await ctl(action)
    net.lastHealth = null
    if (action !== 'stop') {
      for (let i = 0; i < 24 && !(await health(net)).online; ++i) await delay(350)
    }
  }
  let service = null
  if (local) {
    try { service = await ctl('status') }
    catch (err) { service = { error: err.message } }
  }
  const result = await health(net)
  const ok = action === 'stop' ? !result.online && service?.ActiveState === 'inactive' : result.online
  if (ok && action === 'stop') delete result.error
  return { ok, ...result, service }
}

export async function consoleLink(rt, launch = false) {
  const { net } = rt
  const url = new URL(net.baseUrl + '/').href
  const result = { ...await health(net), url, opened: false }
  if (!result.online || !launch) return result
  const [command, args] = process.platform === 'win32'
    ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  try {
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      // The user's graphical session may have a display even when the stdio
      // process does not. Launch the URL in that session without a shell.
      const env = { ...process.env, XDG_RUNTIME_DIR: '/run/user/' + process.getuid() }
      await run('/usr/bin/systemd-run', ['--user', '--collect', '--quiet', '--wait', '/usr/bin/xdg-open', url],
        { env, timeout: 6000 })
    } else {
      await run(command, args, { windowsHide: true, timeout: 5000 })
    }
    result.opened = true
  } catch {
    result.note = 'No desktop browser available here. Open the link on the machine with the loopback endpoint.'
  }
  return result
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const action = process.argv[2] || 'status'
    const result = action === 'open' ? await consoleLink(runtime(), true) : await manage(runtime(), action)
    console.log(JSON.stringify(result, null, 2))
    if (!(result.ok ?? result.online)) process.exitCode = 1
  } catch (err) { console.error(err.message); process.exitCode = 1 }
}
