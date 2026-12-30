import { atom, read, update } from 'claude-code'
import type { Register, TurnUsage } from 'claude-code'

import type { Counts, Snapshot, Totals } from '../types'

const usage = atom({ plugin: 'token-monitor', key: 'usage' } as const, null)
const totals = atom({ plugin: 'token-monitor', key: 'totals' } as const, null)
const isHidden = atom({ plugin: 'token-monitor', key: 'isHidden' } as const, false)

const GREEN = '#39ff14'
const CYAN = '#00e5ff'
const YELLOW = '#ffd60a'
const PINK = '#ff2bd6'
const RED = '#ff3b3b'
const GREY = '#7a8a7a'
const BG = '#050a05'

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
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}K` : `${n}`

// Colour by how much is used up: calm, then warning, then danger.
const heat = (percent: number): string => (percent >= 85 ? RED : percent >= 60 ? YELLOW : GREEN)

const bar = (percent: number, width: number): [string, string] => {
  const filled = Math.min(width, Math.max(0, Math.round((percent / 100) * width)))

  return ['█'.repeat(filled), '░'.repeat(width - filled)]
}

const LIMIT_NAMES: Record<string, string> = {
  five_hour: 'حد 5 ساعات',
  seven_day: 'حد الأسبوع',
  spend_limit: 'حد الإنفاق',
}

const until = (resetsAt: string | undefined, now: number): string => {
  if (!resetsAt) return ''
  const minutes = Math.max(0, Math.round((Date.parse(resetsAt) - now) / 60000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)

  return days > 0 ? ` · ↻ ${days}d ${hours}h` : ` · ↻ ${hours}h ${minutes % 60}m`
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
          <Text mono color={GREEN}>{`▶ TOKEN//MONITOR ${percent}%`}</Text>
          <Button key="show" label="إظهار" onPress={() => update($, isHidden, () => false)} />
        </Box>
      )
    }

    const now = await $.clock.now()
    const width = Math.max(10, Math.min(28, e.props.bodyColumns - 46))
    const used = context?.tokens ?? 0
    const size = context?.window ?? 0

    const meter = (label: string, pct: number, note: string) => {
      const [full, empty] = bar(pct, width)

      return (
        <Box gap={1} flexWrap="wrap">
          <Box width={12}>
            <Text color={CYAN}>{label}</Text>
          </Box>
          <Box>
            <Text mono color={heat(pct)}>{full}</Text>
            <Text mono color={GREY}>{empty}</Text>
          </Box>
          <Text mono bold color={heat(pct)}>{`${Math.round(pct)}%`}</Text>
          <Text color={GREY}>{note}</Text>
        </Box>
      )
    }

    const row = (label: string, c: Counts) => (
      <Box gap={1} flexWrap="wrap">
        <Box width={12}>
          <Text color={CYAN}>{label}</Text>
        </Box>
        <Text mono color={GREEN}>{`IN ${fmt(c.input)}`}</Text>
        <Text mono color={PINK}>{`OUT ${fmt(c.output)}`}</Text>
        <Text mono color={CYAN}>{`CACHE-READ ${fmt(c.cacheRead)}`}</Text>
        <Text mono color={YELLOW}>{`CACHE-WRITE ${fmt(c.cacheWrite)}`}</Text>
      </Box>
    )

    return (
      <Box flexDirection="column" borderStyle="round" borderColor={GREEN} backgroundColor={BG} paddingX={1}>
        <Box justifyContent="space-between">
          <Box gap={1}>
            <Text mono bold color={GREEN}>▌TOKEN//MONITOR</Text>
            <Text mono color={e.props.isWorking ? PINK : GREEN}>{e.props.isWorking ? '● RUNNING' : '● IDLE'}</Text>
            <Text mono color={GREY}>{stats?.model ?? ''}</Text>
          </Box>
          <Button key="hide" label="إخفاء" onPress={() => update($, isHidden, () => true)} />
        </Box>
        {context?.tokens === undefined ? (
          <Text color={GREY}>المحادثة: بانتظار أول رد…</Text>
        ) : (
          meter('المحادثة', percent, `${fmt(used)}/${fmt(size)} · باقي ${fmt(Math.max(0, size - used))}`)
        )}
        {(snap?.rateLimits ?? []).map(limit =>
          meter(
            LIMIT_NAMES[limit.kind] ?? limit.kind,
            limit.percentUsed,
            `باقي ${Math.max(0, Math.round(100 - limit.percentUsed))}%${until(limit.resetsAt, now)}`,
          ),
        )}
        {stats ? row('آخر رد', stats.last) : null}
        {stats ? row('الإجمالي', stats.sum) : null}
        <Box gap={2}>
          <Text mono color={GREY}>{`TURNS ${stats?.turns ?? 0}`}</Text>
          {snap?.cost ? <Text mono color={YELLOW}>{`COST≈ $${snap.cost.usd.toFixed(3)}`}</Text> : null}
        </Box>
      </Box>
    )
  })
}
