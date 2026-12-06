import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { createUpdateService } from '../src/main/services/updateService'

class Driver extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = true
  checkForUpdates = vi.fn(async () => { this.emit('update-available', { version: '0.2.0' }) })
  downloadUpdate = vi.fn(async () => {})
  quitAndInstall = vi.fn()
}

function setup(enabled = true) {
  const driver = new Driver()
  const backup = vi.fn(async () => {})
  const canInstall = vi.fn(() => true)
  const service = createUpdateService({ driver, enabled, backup, canInstall, logError: vi.fn() })
  return { driver, backup, canInstall, service }
}
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve))

describe('app updates', () => {
  it('disables network checks in development and smoke tests', async () => {
    const { service, driver } = setup(false)
    expect(service.getState().status).toBe('disabled')
    await expect(service.check()).rejects.toThrow('installed Windows app')
    expect(driver.checkForUpdates).not.toHaveBeenCalled()
  })

  it('offers an update without automatically downloading or installing on quit', async () => {
    const { service, driver } = setup()
    expect(await service.check()).toMatchObject({ status: 'available', version: '0.2.0' })
    expect(driver.autoDownload).toBe(false)
    expect(driver.autoInstallOnAppQuit).toBe(false)
    expect(driver.downloadUpdate).not.toHaveBeenCalled()
    expect(driver.quitAndInstall).not.toHaveBeenCalled()
  })

  it('reports download progress and requires a completed download before installing', async () => {
    const { service, driver, backup } = setup()
    await expect(service.install()).rejects.toThrow('Download the update')
    await service.check()
    expect(service.download().status).toBe('downloading')
    expect(() => service.download()).toThrow('Check for an available update')
    driver.emit('download-progress', { percent: 42.5 })
    expect(service.getState()).toMatchObject({ status: 'downloading', percent: 42.5 })
    await expect(service.install()).rejects.toThrow('Download the update')
    expect(backup).not.toHaveBeenCalled()
    driver.emit('update-downloaded', { version: '0.2.0' })
    expect((await service.check()).status).toBe('downloaded')
    expect(driver.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('waits for a safety backup before running the installer and refuses concurrent restarts', async () => {
    const { service, driver, backup } = setup()
    let finish!: () => void
    backup.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    driver.emit('update-downloaded', { version: '0.2.0' })
    const installing = service.install()
    expect(service.getState().status).toBe('installing')
    expect(service.isPreparing()).toBe(true)
    expect(driver.quitAndInstall).not.toHaveBeenCalled()
    await expect(service.install()).rejects.toThrow('Download the update')
    finish()
    await installing
    expect(service.isPreparing()).toBe(false)
    await nextTurn()
    expect(driver.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true)
  })

  it('keeps the app open if work is in progress or the safety backup fails', async () => {
    const { service, driver, canInstall, backup } = setup()
    driver.emit('update-downloaded', { version: '0.2.0' })
    canInstall.mockReturnValue(false)
    await expect(service.install()).rejects.toThrow('current operation')
    expect(backup).not.toHaveBeenCalled()
    canInstall.mockReturnValue(true)
    backup.mockRejectedValueOnce(new Error('Disk full'))
    expect(await service.install()).toMatchObject({ status: 'downloaded', message: expect.stringContaining('safety backup') })
    await nextTurn()
    expect(driver.quitAndInstall).not.toHaveBeenCalled()
    await service.install()
    await nextTurn()
    expect(driver.quitAndInstall).toHaveBeenCalledOnce()
  })

  it('recovers from offline checks and failed downloads', async () => {
    const { service, driver } = setup()
    driver.checkForUpdates.mockRejectedValueOnce(new Error('Offline'))
    expect((await service.check()).status).toBe('error')
    expect((await service.check()).status).toBe('available')
    driver.downloadUpdate.mockRejectedValueOnce(new Error('Broken download'))
    service.download()
    await nextTurn()
    expect(service.getState().status).toBe('error')
    expect((await service.check()).status).toBe('available')
  })
})
