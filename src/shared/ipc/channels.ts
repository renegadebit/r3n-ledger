/**
 * The complete list of IPC channels. Kept free of runtime dependencies so the
 * sandboxed preload script can import it to enforce an allowlist.
 */
export const IPC_CHANNELS = [
  'app:getInfo',
  'app:openDataFolder',
  'app:openLogFolder',
  'app:logError',
  'updates:state',
  'updates:check',
  'updates:download',
  'updates:install',
  'settings:get',
  'settings:update',
  'overview:summary',
  'businesses:list',
  'businesses:save',
  'accounts:list',
  'accounts:save',
  'categories:list',
  'categories:usage',
  'categories:save',
  'categories:delete',
  'importProfiles:list',
  'importProfiles:save',
  'imports:chooseFile',
  'imports:preview',
  'imports:commit',
  'imports:list',
  'imports:rollback',
  'transactions:list',
  'transactions:ids',
  'transactions:groups',
  'transactions:update',
  'transactions:createManual',
  'transactions:delete',
  'transactions:detail',
  'transactions:setSplit',
  'transactions:refundCandidates',
  'transactions:linkRefund',
  'adjustments:list',
  'adjustments:save',
  'adjustments:grossUpFees',
  'adjustments:delete',
  'reports:profit',
  'reports:lines',
  'exports:workbook',
  'exports:csv',
  'exports:revealLast',
  'backup:create',
  'backup:chooseRestore',
  'backup:restore',
  'rules:list',
  'rules:save',
  'rules:delete',
  'rules:setEnabled',
  'rules:reorder',
  'rules:preview',
  'rules:apply',
  'review:groups',
  'review:applyGroup',
  'merchants:list',
  'merchants:rename'
] as const

export type IpcChannel = (typeof IPC_CHANNELS)[number]

export interface IpcErrorPayload {
  code: 'VALIDATION' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' | 'INTERNAL'
  message: string
  details?: unknown
}

/** Every handler response is wrapped so errors cross the IPC boundary intact. */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcErrorPayload }

/** Name of the API object the preload script exposes on `window`. */
export const BRIDGE_KEY = 'r3n'

export interface BridgeApi {
  invoke(channel: IpcChannel, input?: unknown): Promise<IpcResult<unknown>>
}
