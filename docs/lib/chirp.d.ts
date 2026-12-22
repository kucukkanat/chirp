export type Role = 'host' | 'guest'
export type Status = 'idle' | 'starting' | 'ready' | 'connected' | 'closed'
export type Stats = {
  bandHz: BandHz
  replyBandHz: BandHz
  profile: 0 | 1 | 2
  rttMs: number | null
  received: number
  timeouts: number | null
}
export type LinkQuality = Setting & {
  state:
    | 'listening'
    | 'searching'
    | 'connected'
    | 'weak'
    | 'reconnecting'
    | 'adapting'
    | 'held'
    | 'verifying'
    | 'interrupted'
  ageMs: number | null
  delivery: number | null
  history: boolean[]
  received: number
  rttMs: number | null
  gapMs: number | null
  scanning: boolean
  noiseChangeDb: number
}
export interface Options {
  onQuality?: (quality: LinkQuality) => void
  onGuard?: (paused: boolean) => void
  role: Role
  mode?: 'messages' | 'state' | 'diagnostics'
  bandHz?: BandHz
  replyBandHz?: BandHz
  profile?: Stats['profile']
  onDiagnostic?: (event: DiagnosticEvent) => void
  workletUrl?: string | URL
  onStatus?: (status: Status, reason?: string) => void
  onMessage?: (text: string) => void
  onState?: (bytes: Uint8Array, stats: Stats) => void
  onStats?: (stats: Stats) => void
  onListening?: (seconds: number) => void
  onSearch?: (bandHz: BandHz, replyBandHz: BandHz) => void
}
export interface Link {
  readonly status: Status
  start(): Promise<void>
  resumeAfterCheck(): void
  send(text: string): Promise<void>
  setState(bytes: Uint8Array): void
  close(): void
}
export declare function createChirp(options: Options): Link
export declare function isSupported(): boolean
export declare const MAX_TEXT_BYTES: 160
export declare const CAPACITY: 10
export type BandHz = 20300 | 20400 | 20600
export declare const PRESETS: readonly Readonly<Setting>[]
export type Setting = { bandHz: BandHz; replyBandHz: BandHz; profile: Stats['profile'] }
export type ScanResult = Setting & {
  attempts: number
  replies: number
  loss: number
  kbps: number
  rttMs: number | null
  hostDb: number | null
  guestDb: number | null
  qualified: boolean
}
export type DiagnosticEvent =
  | { kind: 'probe'; result: ScanResult }
  | { kind: 'complete'; best: ScanResult | null }
  | ({ kind: 'peer'; guestDb: number | null } & Setting)
  | ({ kind: 'setting' } & Setting)
