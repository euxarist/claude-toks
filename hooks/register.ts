import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'
import type { ToksTurn } from '../types'

// The speed the spinner line shows. Held in $.state so a write redraws the line.
const rate = atom({ plugin: 'toks', key: 'rate' } as const, null)
// The average speed of each finished turn, newest last, for the line that closes it.
const turns = atom({ plugin: 'toks', key: 'turns' } as const, [] as readonly ToksTurn[])

// How many finished turns are remembered.
const MAX_TURNS = 500
// The closing line and the turn's end report the same length; this allows for rounding between them.
const SAME_TURN_MS = 1500

// How often the live number is refreshed while a reply streams.
const REFRESH_MS = 500
// A request shorter than this is too short a sample to show a speed for.
const SETTLE_MS = 500
// Text runs at about 3 to 6 characters per token. A reply outside that range had tokens that
// never streamed as characters (hidden thinking), so its ratio says nothing about text.
const MIN_CHARS_PER_TOKEN = 3
const MAX_CHARS_PER_TOKEN = 6
// No model writes this fast. A figure above it comes from a bad token count or a broken clock.
const MAX_RATE = 100_000

// A speed fit to show: a whole number from 1 to MAX_RATE. Anything else (NaN, Infinity, a
// negative, a value of another type) is never written to the state or drawn.
function shown(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const whole = Math.round(value)

  return whole >= 1 && whole <= MAX_RATE ? whole : null
}

// The length of a chunk's text, 0 when the field is missing or not text.
function size(value: unknown): number {
  return typeof value === 'string' ? value.length : 0
}

// The average of the turn whose closing line shows this length, or null when none is close enough
// or that turn has no average.
function averageFor(list: unknown, durationMs: unknown): number | null {
  if (!Array.isArray(list) || typeof durationMs !== 'number' || !Number.isFinite(durationMs)) return null
  let best: number | null = null
  let bestGap = SAME_TURN_MS
  // Newest first, so of two turns equally close the later one wins.
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const turn: unknown = list[i]
    if (typeof turn !== 'object' || turn === null) continue
    const { durationMs: length, rate: speed } = turn as { durationMs?: unknown; rate?: unknown }
    if (typeof length !== 'number') continue
    const gap = Math.abs(length - durationMs)
    // The closest turn wins even when it has no average: its line must not borrow a neighbour's.
    if (gap < bestGap) {
      best = shown(speed)
      bestGap = gap
    }
  }

  return best
}

export const register: Register = on => {
  // The API reports a reply's token count only when it ends. While it streams the
  // count is estimated from the characters seen, at the ratio the last replies had.
  let charsPerToken = 4
  // The turn now running on the main loop: the tokens of its finished requests and the time
  // those requests took. Tool runs between requests are not in the time.
  let turnId = ''
  let turnTokens = 0
  let turnMs = 0

  // The last turn's speed says nothing about the request a new turn is waiting on.
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) {
      turnId = typeof e.turnId === 'string' ? e.turnId : ''
      turnTokens = 0
      turnMs = 0
      void update($, rate, () => null).catch(() => undefined)
    }

    return next(e)
  })

  // One model request of the main loop: every piece passes through unchanged.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) {
      return yield* next(e)
    }

    let shownAt = 0
    let chars = 0

    // The clock runs over the whole request, the wait for the first piece included. A reply's
    // token count covers thinking and tool input the API generates without streaming them, so
    // only the whole request is known to contain all the time those tokens took. Timing from the
    // first piece divided them by a fraction of it and read far too fast.
    const requestAt = performance.now()
    const stream = next(e)
    for await (const chunk of stream) {
      // The measuring is the mod's own business: whatever goes wrong in it, the reply still
      // streams. The chunk is yielded outside this block, untouched.
      try {
        const now = performance.now()
        const elapsed = now - requestAt

        if (chunk.kind === 'text' || chunk.kind === 'thinking') chars += size(chunk.text)
        else if (chunk.kind === 'input') chars += size(chunk.json)

        if (chunk.kind === 'stop') {
          const tokens = chunk.usage?.output_tokens
          if (typeof tokens === 'number' && Number.isFinite(tokens) && tokens > 0 && elapsed >= SETTLE_MS) {
            const exact = shown((tokens * 1000) / elapsed)
            // A count the clock cannot explain is not learned from either.
            if (exact !== null) {
              if (e.turnId === turnId) {
                turnTokens += tokens
                turnMs += elapsed
              }
              const ratio = chars / tokens
              if (chars >= 200 && ratio >= MIN_CHARS_PER_TOKEN && ratio <= MAX_CHARS_PER_TOKEN) charsPerToken = ratio
              void update($, rate, () => exact).catch(() => undefined)
            }
          }
        } else if (elapsed >= SETTLE_MS && now - shownAt >= REFRESH_MS) {
          shownAt = now
          // Hidden thinking streams no characters: keep the last real speed instead of showing 0.
          const live = shown(((chars / charsPerToken) * 1000) / elapsed)
          if (live !== null) void update($, rate, () => live).catch(() => undefined)
        }
      } catch {
        // Skip this sample.
      }

      yield chunk
    }

    return await stream.result
  })

  // `Sauteing… 87 tok/s (12s · ↓ 300 tokens)`: the engine draws the time and the tokens after it.
  on('ui.render', { component: 'Spinner' }, async ($, e, next) => {
    let speed: number | null = null
    try {
      speed = shown(await read($, rate))
    } catch {
      // The line is the engine's own when the state cannot be read.
    }
    if (speed === null || typeof e.props.suffix !== 'string') return next(e)

    return next({ ...e, props: { ...e.props, suffix: `${e.props.suffix} ${speed} tok/s` } })
  })

  // A turn's average: all its output tokens over the time its requests took.
  on('turn.complete', ($, e, next) => {
    try {
      if (e.agentId === undefined && e.turnId === turnId && typeof e.durationMs === 'number') {
        const average = shown((turnTokens * 1000) / turnMs)
        const durationMs = e.durationMs
        // A turn without an average is stored too, so its closing line is matched to it and stays bare.
        if (Number.isFinite(durationMs)) {
          void update($, turns, list => [...(Array.isArray(list) ? list : []).slice(1 - MAX_TURNS), { durationMs, rate: average }]).catch(
            () => undefined,
          )
        }
      }
    } catch {
      // The turn ends the same without its average.
    }

    return next(e)
  })

  // `Sautéed at 87 tok/s for 16s`: the engine draws the time after the word.
  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    let speed: number | null = null
    try {
      // While the line only says what it is waiting on, it shows no word.
      if (e.props.waitingFor === undefined) speed = averageFor(await read($, turns), e.props.durationMs)
    } catch {
      // The line is the engine's own when the state cannot be read.
    }
    if (speed === null || typeof e.props.word !== 'string') return next(e)

    return next({ ...e, props: { ...e.props, word: `${e.props.word} at ${speed} tok/s` } })
  })
}
