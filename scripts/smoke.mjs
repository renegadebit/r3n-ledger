// Launches the built app in smoke-test mode against a throwaway database. The main
// process verifies the renderer mounted, IPC round-trips, validation rejects bad input,
// and no Node globals leak into the renderer; it exits 0 on success.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const electron = require('electron')
const dir = mkdtempSync(join(tmpdir(), 'r3n-smoke-'))

const env = { ...process.env, R3N_SMOKE_TEST: '1', R3N_DB_PATH: join(dir, 'smoke.sqlite') }
// Even an empty ELECTRON_RUN_AS_NODE makes Electron behave as plain Node.
delete env.ELECTRON_RUN_AS_NODE

const packaged = process.argv.includes('--packaged')
const executable = packaged ? join(process.cwd(), 'release', 'win-unpacked', 'R3N Ledger.exe') : electron
const args = [...(packaged ? [] : ['.']), `--user-data-dir=${join(dir, 'user-data')}`]
const child = spawn(executable, args, { stdio: 'inherit', env })
child.on('error', (error) => {
  clearTimeout(killer)
  console.error(`[smoke] FAIL: ${error.message}`)
  rmSync(dir, { recursive: true, force: true })
  process.exit(1)
})
const killer = setTimeout(() => {
  console.error('[smoke] FAIL: process timeout')
  child.kill()
}, 60_000)
child.on('exit', (code) => {
  clearTimeout(killer)
  rmSync(dir, { recursive: true, force: true })
  process.exit(code ?? 1)
})
