import { contextBridge, ipcRenderer } from 'electron'
import { BRIDGE_KEY, IPC_CHANNELS, type BridgeApi, type IpcChannel, type IpcResult } from '@shared/ipc/channels'

const allowed = new Set<string>(IPC_CHANNELS)

/**
 * The only surface the renderer can reach: a single invoke() restricted to the
 * channel allowlist. Input validation happens in the main process.
 */
const api: BridgeApi = {
  invoke(channel: IpcChannel, input?: unknown): Promise<IpcResult<unknown>> {
    if (!allowed.has(channel)) {
      return Promise.resolve({ ok: false, error: { code: 'FORBIDDEN', message: `Unknown channel ${String(channel)}` } })
    }
    return ipcRenderer.invoke(channel, input) as Promise<IpcResult<unknown>>
  }
}

contextBridge.exposeInMainWorld(BRIDGE_KEY, api)
