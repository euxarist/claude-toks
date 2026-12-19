import { atom, memberOf, read, update } from 'claude-code'
import type { Register } from 'claude-code'
import type { ToksTurn } from '../types'

// The speed the spinner line shows. Held in $.state so a write redraws the line.
const rate = atom({ plugin: 'toks', key: 'rate' } as const, null)
// The average speed of each finished turn, newest last, for the line that closes it.
const turns = atom({ plugin: 'toks', key: 'turns' } as const, [] as readonly ToksTurn[])
// The speed of each subagent's reply, for its row in the agent list: one member per agent id.
const agents = { plugin: 'toks', key: 'agents' } as const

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
// Tool input (JSON) runs denser than text: a tool call without thinking measured 1.4 characters per
// token, so 1 leaves room below that. With the text floor above, the characters seen bound how many
// tokens could have streamed; a reply with more tokens than that had hidden ones (thinking), made
// in the silence before the first piece.
const MIN_INPUT_CHARS_PER_TOKEN = 1
// The provider's generation timer ends slightly after the last streamed chunk.
const TAIL_MS = 100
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
  // Each loop learns its own ratio: a subagent's replies (mostly tool calls) say little about the
  // main loop's. Keyed by agent id, '' for the main loop.
  const charsPerToken = new Map<string, number>()
  // The turn now running on the main loop: the tokens of its finished requests and the time
  // those requests took. Tool runs between requests are not in the time.
  let turnId = ''
  let turnTokens = 0
  let turnMs = 0

  // The last turn's speed says nothing about the request a new turn is waiting on.
  on('turn.start', ($, e, next) => {
    if (e.agentId !== undefined) {
      void update($, memberOf(agents, { requestId: e.agentId }), () => null).catch(() => undefined)
    } else {
      turnId = typeof e.turnId === 'string' ? e.turnId : ''
      turnTokens = 0
      turnMs = 0
      void update($, rate, () => null).catch(() => undefined)
    }

    return next(e)
  })

  // One model request of the main loop or a subagent's: every piece passes through unchanged.
  on('turn.step', async function* ($, e, next) {
    const agentId = e.agentId
    const loop = agentId ?? ''
    // Where this loop's speed is shown: the spinner line, or the agent's row.
    const write = (speed: number): Promise<unknown> =>
      agentId === undefined ? update($, rate, () => speed) : update($, memberOf(agents, { requestId: agentId }), () => speed)

    let shownAt = 0
    let chars = 0
    // The characters of tool input, counted again on their own: they bound more tokens than text.
    let inputChars = 0
    // When the first streamed piece arrived; 0 until one does.
    let firstAt = 0

    // The clock runs from the first streamed piece to the end, so the wait for the first token
    // does not count as generation time. A reply whose tokens mostly never streamed as
    // characters (hidden thinking) has no clock for them but the whole request, so that is used
    // instead; the wait for the first piece included.
    const requestAt = performance.now()
    const stream = next(e)
    for await (const chunk of stream) {
      // The measuring is the mod's own business: whatever goes wrong in it, the reply still
      // streams. The chunk is yielded outside this block, untouched.
      try {
        const now = performance.now()
        const elapsed = now - requestAt

        const added =
          chunk.kind === 'text' || chunk.kind === 'thinking'
            ? size(chunk.text)
            : chunk.kind === 'input'
              ? size(chunk.json)
              : 0
        if (added > 0) {
          if (firstAt === 0) firstAt = now
          chars += added
          if (chunk.kind === 'input') inputChars += added
        }
        const streamSpan = firstAt > 0 ? now - firstAt : 0

        if (chunk.kind === 'stop') {
          const tokens = chunk.usage?.output_tokens
          if (typeof tokens === 'number' && Number.isFinite(tokens) && tokens > 0 && elapsed >= SETTLE_MS) {
            // Hidden tokens were written before the first piece, outside the streaming clock, so only
            // a reply whose characters can hold every token is timed from its first piece.
            const streamable = (chars - inputChars) / MIN_CHARS_PER_TOKEN + inputChars / MIN_INPUT_CHARS_PER_TOKEN
            const streamed = tokens <= streamable && streamSpan >= SETTLE_MS
            const span = streamed ? streamSpan + TAIL_MS : elapsed
            const exact = shown((tokens * 1000) / span)
            // A count the clock cannot explain is not learned from either.
            if (exact !== null) {
              if (agentId === undefined && e.turnId === turnId) {
                turnTokens += tokens
                turnMs += span
              }
              const ratio = chars / tokens
              if (chars >= 200 && ratio >= MIN_CHARS_PER_TOKEN && ratio <= MAX_CHARS_PER_TOKEN) charsPerToken.set(loop, ratio)
              void write(exact).catch(() => undefined)
            }
          }
        } else if (streamSpan >= SETTLE_MS && now - shownAt >= REFRESH_MS) {
          shownAt = now
          // Hidden thinking streams no characters: keep the last real speed instead of showing 0.
          const live = shown(((chars / (charsPerToken.get(loop) ?? 4)) * 1000) / (streamSpan + TAIL_MS))
          if (live !== null) void write(live).catch(() => undefined)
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
      // A subagent that ended its turn is writing nothing: its row goes back to the engine's own.
      if (e.agentId !== undefined) {
        charsPerToken.delete(e.agentId)
        void update($, memberOf(agents, { requestId: e.agentId }), () => null).catch(() => undefined)
      }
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

  // `98 tok/s · Fetching the PR head`: a running subagent's speed before what it is doing.
  on('ui.render', { component: 'AgentRow' }, async ($, e, next) => {
    let speed: number | null = null
    try {
      if (e.props.status === 'running') speed = shown(await read($, memberOf(agents, { requestId: e.props.id })))
    } catch {
      // The row is the engine's own when the state cannot be read.
    }
    if (speed === null || typeof e.props.label !== 'string') return next(e)

    return next({ ...e, props: { ...e.props, label: `${speed} tok/s · ${e.props.label}` } })
  })
}
