import type { UpdateState } from '@shared/updates'
import { AppError } from '../errors'

export interface UpdateDriver {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: 'checking-for-update', listener: () => void): unknown
  on(event: 'update-available' | 'update-not-available' | 'update-downloaded', listener: (info: { version: string }) => void): unknown
  on(event: 'download-progress', listener: (info: { percent: number }) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void
}

export function createUpdateService(deps: {
  driver: UpdateDriver
  enabled: boolean
  backup(): Promise<void>
  canInstall(): boolean
  logError(error: unknown): void
}) {
  const { driver } = deps
  let state: UpdateState = { status: deps.enabled ? 'idle' : 'disabled', version: null, percent: 0, message: null }
  let downloadedVersion: string | null = null
  let preparing = false
  driver.autoDownload = false
  // Closing the app must never unexpectedly install an update.
  driver.autoInstallOnAppQuit = false
  const patch = (next: Partial<UpdateState>) => { state = { ...state, ...next } }
  const fail = (error: unknown) => {
    deps.logError(error)
    patch({ status: 'error', message: 'Could not complete the update. Check your connection and try again.' })
  }
  driver.on('checking-for-update', () => patch({ status: 'checking', message: null }))
  driver.on('update-available', (info) => patch({ status: 'available', version: info.version, percent: 0, message: null }))
  driver.on('update-not-available', () => patch({ status: 'current', version: null, message: null }))
  driver.on('download-progress', (info) => patch({ status: 'downloading', percent: Math.min(100, Math.max(0, info.percent)) }))
  driver.on('update-downloaded', (info) => {
    downloadedVersion = info.version
    patch({ status: 'downloaded', version: info.version, percent: 100, message: null })
  })
  driver.on('error', fail)

  const getState = (): UpdateState => ({ ...state })
  const requireEnabled = () => {
    if (!deps.enabled) throw new AppError('FORBIDDEN', 'Updates are available in the installed Windows app.')
  }
  return {
    getState,
    isPreparing: () => preparing,
    async check(): Promise<UpdateState> {
      requireEnabled()
      if (['checking', 'downloading', 'downloaded', 'installing'].includes(state.status)) return getState()
      patch({ status: 'checking', message: null, percent: 0 })
      try { await driver.checkForUpdates() } catch (error) { fail(error) }
      return getState()
    },
    download(): UpdateState {
      requireEnabled()
      if (state.status !== 'available') throw new AppError('CONFLICT', 'Check for an available update first.')
      patch({ status: 'downloading', percent: 0, message: null })
      // Return immediately so the renderer can display progress while downloading.
      void driver.downloadUpdate().catch(fail)
      return getState()
    },
    async install(): Promise<UpdateState> {
      requireEnabled()
      if (state.status !== 'downloaded' || !downloadedVersion) throw new AppError('CONFLICT', 'Download the update before installing it.')
      if (!deps.canInstall()) throw new AppError('CONFLICT', 'Wait for the current operation to finish before restarting.')
      patch({ status: 'installing', message: null })
      preparing = true
      try {
        await deps.backup()
      } catch (error) {
        preparing = false
        deps.logError(error)
        patch({ status: 'downloaded', message: 'Could not create the safety backup. Free up disk space and try again.' })
        return getState()
      }
      preparing = false
      // Let the IPC reply reach the renderer before beginning the normal quit path,
      // which closes SQLite. The NSIS updater replaces the app and starts it again.
      setImmediate(() => {
        try { driver.quitAndInstall(true, true) } catch (error) {
          deps.logError(error)
          patch({ status: 'downloaded', message: 'Could not start the installer. Please try again.' })
        }
      })
      return getState()
    }
  }
}

export type UpdateService = ReturnType<typeof createUpdateService>
