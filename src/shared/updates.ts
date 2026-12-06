export interface UpdateState {
  status: 'disabled' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error'
  version: string | null
  percent: number
  message: string | null
}
