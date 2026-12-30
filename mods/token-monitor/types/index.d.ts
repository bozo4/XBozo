export type Snapshot = {
  context: { tokens?: number; window: number; percent?: number }
  rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[]
  cost?: { usd: number }
}
export type Counts = { input: number; output: number; cacheRead: number; cacheWrite: number }
export type Totals = { startedAt: number; turns: number; last: Counts; sum: Counts; model: string }

declare module 'claude-code' {
  interface PluginState {
    'token-monitor': { usage: Snapshot | null; totals: Totals | null; isHidden: boolean }
  }
}
