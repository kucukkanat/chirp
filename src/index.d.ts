export type Role = 'host' | 'guest'
export type Status = 'idle' | 'starting' | 'ready' | 'connected' | 'closed'
export type Stats = {
  profile: 0 | 1 | 2
  rttMs: number | null
  received: number
  timeouts: number | null
}
export interface Options {
  role: Role
  mode?: 'messages' | 'state'
  workletUrl?: string | URL
  onStatus?: (status: Status, reason?: string) => void
  onMessage?: (text: string) => void
  onState?: (bytes: Uint8Array, stats: Stats) => void
  onStats?: (stats: Stats) => void
}
export interface Link {
  readonly status: Status
  start(): Promise<void>
  send(text: string): Promise<void>
  setState(bytes: Uint8Array): void
  close(): void
}
export declare function createChirp(options: Options): Link
export declare function isSupported(): boolean
export declare const MAX_TEXT_BYTES: 160
export declare const CAPACITY: 10
