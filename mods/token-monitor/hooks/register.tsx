import { atom, read, update } from 'claude-code'
import type { Register, TurnUsage } from 'claude-code'

import type { Counts, Snapshot, Totals } from '../types'

const usage = atom({ plugin: 'token-monitor', key: 'usage' } as const, null)
const totals = atom({ plugin: 'token-monitor', key: 'totals' } as const, null)
const isHidden = atom({ plugin: 'token-monitor', key: 'isHidden' } as const, false)

const VIOLET = '#a78bfa'
const SKY = '#38bdf8'
const MINT = '#34d399'
const AMBER = '#fbbf24'
const ROSE = '#fb7185'
const MUTED = '#94a3b8'

const ZERO: Counts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

const toCounts = (u: TurnUsage): Counts => ({
  input: u.input_tokens,
  output: u.output_tokens,
  cacheRead: u.cache_read_input_tokens,
  cacheWrite: u.cache_creation_input_tokens,
})

const add = (a: Counts, b: Counts): Counts => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
})

const fmt = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}K` : `${n}`

// Each meter keeps its own colour until it runs low.
const heat = (percent: number, calm: string): string => (percent >= 85 ? ROSE : percent >= 60 ? AMBER : calm)

const LIMITS: Record<string, [string, string]> = {
  five_hour: ['5س', SKY],
  seven_day: ['أسبوع', MINT],
  spend_limit: ['الإنفاق', AMBER],
}

const until = (resetsAt: string | undefined, now: number): string => {
  if (!resetsAt) return ''
  const minutes = Math.max(0, Math.round((Date.parse(resetsAt) - now) / 60000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.round((minutes % 1440) / 60)

  return days > 0 ? `↻${days}d` : `↻${hours}h`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const snap: Snapshot = await $.session.usage()
    await update($, usage, () => snap)

    return result
  })

  on('session.measure', async ($, e, next) => {
    const snap: Snapshot = await $.session.usage()
    await update($, usage, () => snap)

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const u = e.usage

    if (u) {
      const { startedAt } = await $.session.usage()
      await update($, totals, old => {
        // A new startedAt means /clear: count from zero again.
        const base: Totals =
          old && old.startedAt === startedAt ? old : { startedAt, turns: 0, last: ZERO, sum: ZERO, model: '' }
        const counts = toCounts(u)
        const isMain = e.agentId === undefined

        return {
          startedAt,
          turns: base.turns + (isMain ? 1 : 0),
          last: isMain ? counts : base.last,
          sum: add(base.sum, counts),
          model: isMain ? u.model : base.model,
        }
      })
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const { Box, Text, Button } = $.ui.resolve(e)
    const snap = await read($, usage)
    const stats = await read($, totals)
    const context = snap?.context
    const percent = context?.percent ?? 0

    if (await read($, isHidden)) {
      return (
        <Box gap={1}>
          <Text color={VIOLET}>{`◔ ${percent}%`}</Text>
          <Button key="show" label="إظهار" onPress={() => update($, isHidden, () => false)} />
        </Box>
      )
    }

    const now = await $.clock.now()

    // The terminal cannot draw a fraction of a row.
    const isTerminal = e.surface === 'terminal'
    const thickness = isTerminal ? 1 : 0.3

    // A label and its percentage, with a thin line filling underneath.
    const meter = (label: string, pct: number, color: string, note: string) => (
      <Box flexDirection="column" width={18}>
        <Box justifyContent="space-between" gap={1}>
          <Box gap={1}>
            <Text color={MUTED}>{label}</Text>
            <Text color={MUTED} dimColor>{note}</Text>
          </Box>
          <Text bold color={heat(pct, color)}>{`${Math.round(pct)}%`}</Text>
        </Box>
        <Box height={thickness} backgroundColor={isTerminal ? 'userMessageBackground' : 'promptBorder'}>
          <Box
            height={thickness}
            width={`${Math.min(100, Math.max(0, Math.round(pct)))}%`}
            backgroundColor={heat(pct, color)}
          />
        </Box>
      </Box>
    )

    const total = stats ? stats.sum.input + stats.sum.cacheRead + stats.sum.cacheWrite + stats.sum.output : 0

    return (
      <Box justifyContent="space-between" alignItems="center" gap={2} paddingX={1}>
        <Box columnGap={3} alignItems="center" flexWrap="wrap">
          {meter('السياق', percent, VIOLET, '')}
          {(snap?.rateLimits ?? []).map(limit => {
            const [label, color] = LIMITS[limit.kind] ?? [limit.kind, SKY]

            return meter(label, limit.percentUsed, color, until(limit.resetsAt, now))
          })}
          {context?.tokens === undefined ? null : (
            <Box gap={1}>
              <Text color={MUTED}>باقي</Text>
              <Text color={VIOLET}>{fmt(Math.max(0, context.window - context.tokens))}</Text>
            </Box>
          )}
          {stats ? (
            <Box gap={1}>
              <Text color={SKY}>{`↑ ${fmt(stats.last.input + stats.last.cacheRead + stats.last.cacheWrite)}`}</Text>
              <Text color={VIOLET}>{`↓ ${fmt(stats.last.output)}`}</Text>
            </Box>
          ) : null}
          {stats ? <Text color={MUTED}>{`Σ ${fmt(total)}`}</Text> : null}
          {snap?.cost ? <Text color={AMBER}>{`$${snap.cost.usd.toFixed(2)}`}</Text> : null}
        </Box>
        <Button key="hide" label="✕" onPress={() => update($, isHidden, () => true)} />
      </Box>
    )
  })
}
